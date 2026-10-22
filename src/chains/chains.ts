import { and, eq, inArray, like, ne, notInArray, sql } from "drizzle-orm";
import { applyPlacementUpdate, favorBalanceOf } from "@/campaigns/campaigns";
import type { TenantId, TenantTx } from "@/db";
import { chainEvents, chainNodes, chainOptions, favorEntries, inventorySites, placements, siteThreads, tasks } from "@/db/schema";
import { raiseTask, type TaskType } from "@/tasks/tasks";
import { classifyLinkCheck, type LinkCheckResult } from "@/monitoring/link-check";
import { fetchPageOverHttp, type FetchPage } from "@/monitoring/monitor";
import type { NodeKind } from "./chain";

// Who made a chain decision: a person, or one of the agents (§20.4).
export type Actor = { userId: string } | { agent: "Router" | "Negotiator" | "Verifier" | "Treasurer" | "Supervisor" };

async function log(tx: TenantTx, tenantId: TenantId, placementId: string, nodeId: string | null, actor: Actor, text: string) {
  await tx.insert(chainEvents).values({
    tenantId,
    placementId,
    nodeId,
    text,
    ...("userId" in actor ? { byUserId: actor.userId } : { agent: actor.agent }),
  });
}

async function nodeOf(tx: TenantTx, nodeId: string) {
  const [node] = await tx
    .select({ node: chainNodes, domain: inventorySites.domain })
    .from(chainNodes)
    .innerJoin(inventorySites, eq(inventorySites.id, chainNodes.siteId))
    .where(eq(chainNodes.id, nodeId));
  if (!node) throw new Error("Chain step not found");
  return { ...node.node, domain: node.domain };
}

const moved = (status: (typeof chainNodes.$inferSelect)["status"]) => ({ status, statusChangedAt: new Date(), followUps: 0 });

// Chain tasks are keyed `TYPE:nodeId`, so a step's tasks close with it.
const nodeTask = (type: TaskType, nodeId: string) => `${type}:${nodeId}`;
async function closeNodeTasks(tx: TenantTx, nodeId: string, status: "RESOLVED" | "DISMISSED", types?: TaskType[]) {
  await tx
    .update(tasks)
    .set({ status, resolvedAt: new Date() })
    .where(and(like(tasks.dedupeKey, `%:${nodeId}`), inArray(tasks.status, ["OPEN", "CLAIMED"]), types ? inArray(tasks.type, types) : undefined));
}

async function addNode(
  tx: TenantTx,
  tenantId: TenantId,
  placementId: string,
  parentId: string | null,
  siteId: string,
  kind: NodeKind,
): Promise<string> {
  const [site] = await tx
    .select({ domain: inventorySites.domain, policy: inventorySites.insertionPolicy, fee: inventorySites.insertionFee, threadId: siteThreads.threadId })
    .from(inventorySites)
    .leftJoin(siteThreads, and(eq(siteThreads.siteId, inventorySites.id), eq(siteThreads.isPrimary, true)))
    .where(eq(inventorySites.id, siteId));
  if (!site) throw new Error("Site not found");
  const seller = kind === "SELLER";
  const [node] = await tx
    .insert(chainNodes)
    .values({
      tenantId,
      placementId,
      parentId,
      siteId,
      threadId: site.threadId,
      kind,
      status: seller ? "INVOICE" : kind === "FAVOUR" ? "PLACING" : "ASKING",
      fee: seller ? site.fee : null,
    })
    .returning({ id: chainNodes.id });
  const ref = { placementId, siteId, threadId: site.threadId };
  if (seller) {
    // Paying is always a human step (§20.3); so is a hybrid partner's guidelines and an unknown fee.
    await raiseTask(tx, tenantId, { type: "CHAIN_PAYMENT", dedupeKey: nodeTask("CHAIN_PAYMENT", node!.id), ...ref, payload: { nodeId: node!.id, domain: site.domain, fee: site.fee } });
    if (site.policy === "HYBRID") {
      await raiseTask(tx, tenantId, { type: "CHAIN_GUIDELINES", dedupeKey: nodeTask("CHAIN_GUIDELINES", node!.id), ...ref, payload: { nodeId: node!.id, domain: site.domain } });
    }
    if (site.fee === null) {
      await raiseTask(tx, tenantId, { type: "CHAIN_FEE", dedupeKey: nodeTask("CHAIN_FEE", node!.id), ...ref, payload: { nodeId: node!.id, domain: site.domain, fee: null } });
    }
  }
  return node!.id;
}

// The root is B: either we ask what B needs (swap), or B sells and we pay B directly (short path).
export async function startChain(tx: TenantTx, tenantId: TenantId, placementId: string, actor: Actor, mode: "ask" | "pay_direct"): Promise<string> {
  const [placement] = await tx.select({ siteId: placements.siteId }).from(placements).where(eq(placements.id, placementId));
  if (!placement) throw new Error("Placement not found");
  // Rebuilding from B retires the old chain and its open tasks.
  const old = await tx
    .update(chainNodes)
    .set({ status: "BROKEN", statusChangedAt: new Date() })
    .where(and(eq(chainNodes.placementId, placementId), ne(chainNodes.status, "BROKEN")))
    .returning({ id: chainNodes.id });
  for (const { id } of old) await closeNodeTasks(tx, id, "DISMISSED");
  const root = await addNode(tx, tenantId, placementId, null, placement.siteId, mode === "pay_direct" ? "SELLER" : "SWAP");
  await log(tx, tenantId, placementId, root, actor, mode === "pay_direct" ? "Started: paying B directly" : "Started: asking B what they need");
  return root;
}

export async function recordOffers(tx: TenantTx, tenantId: TenantId, nodeId: string, siteIds: string[], actor: Actor): Promise<void> {
  const node = await nodeOf(tx, nodeId);
  if (siteIds.length) await tx.insert(chainOptions).values(siteIds.map((siteId) => ({ tenantId, nodeId, siteId }))).onConflictDoNothing();
  await tx.update(chainNodes).set(moved("OFFERED")).where(eq(chainNodes.id, nodeId));
  await log(tx, tenantId, node.placementId, nodeId, actor, `Offered ${siteIds.length} sites to ${node.domain}`);
}

// What the node chose (it may pick a site we did not offer), and the link it wants placed there.
export async function recordPicks(
  tx: TenantTx,
  tenantId: TenantId,
  nodeId: string,
  siteIds: string[],
  actor: Actor,
  request?: { url: string | null; anchor: string | null },
): Promise<void> {
  const node = await nodeOf(tx, nodeId);
  if (siteIds.length) {
    await tx
      .insert(chainOptions)
      .values(siteIds.map((siteId) => ({ tenantId, nodeId, siteId, picked: true })))
      .onConflictDoUpdate({ target: [chainOptions.nodeId, chainOptions.siteId], set: { picked: true } });
  }
  await tx
    .update(chainNodes)
    .set({ ...moved("PICKED"), ...(request && { requestUrl: request.url, requestAnchor: request.anchor }) })
    .where(eq(chainNodes.id, nodeId));
  await log(tx, tenantId, node.placementId, nodeId, actor, `${node.domain} picked ${siteIds.length} site${siteIds.length === 1 ? "" : "s"}`);
}

// Pursue one pick: it becomes the next node. A site that sells (policy + fee) ends the chain unless told otherwise.
export async function pursuePick(tx: TenantTx, tenantId: TenantId, nodeId: string, siteId: string, actor: Actor, kind?: NodeKind): Promise<string> {
  const node = await nodeOf(tx, nodeId);
  const [site] = await tx.select({ domain: inventorySites.domain, policy: inventorySites.insertionPolicy, fee: inventorySites.insertionFee }).from(inventorySites).where(eq(inventorySites.id, siteId));
  if (!site) throw new Error("Site not found");
  const sells = (site.policy === "SELLS_ONLY" || site.policy === "HYBRID") && site.fee !== null;
  const chosen = kind ?? (sells ? "SELLER" : "SWAP");
  await tx.insert(chainOptions).values({ tenantId, nodeId, siteId, picked: true }).onConflictDoUpdate({ target: [chainOptions.nodeId, chainOptions.siteId], set: { picked: true } });
  const child = await addNode(tx, tenantId, node.placementId, nodeId, siteId, chosen);
  const how = chosen === "SELLER" ? `seller, $${site.fee}` : chosen === "FAVOUR" ? "favour they owe us" : "asking what they need";
  await log(tx, tenantId, node.placementId, child, actor, `Pursuing ${site.domain} for ${node.domain} (${how})`);
  return child;
}

export async function markPaid(tx: TenantTx, tenantId: TenantId, nodeId: string, actor: Actor): Promise<void> {
  const node = await nodeOf(tx, nodeId);
  if (node.status !== "INVOICE") throw new Error("Only an invoiced seller can be marked paid");
  await tx.update(chainNodes).set(moved("PAID")).where(eq(chainNodes.id, nodeId));
  await closeNodeTasks(tx, nodeId, "RESOLVED", ["CHAIN_PAYMENT"]);
  await log(tx, tenantId, node.placementId, nodeId, actor, `Paid ${node.domain} $${node.fee ?? "?"}`);
}

// Strict unwind (§20.1): this node's link is live, so its parent is asked to place next. The root live = client link live.
export async function markLive(tx: TenantTx, tenantId: TenantId, nodeId: string, liveUrl: string, actor: Actor): Promise<void> {
  const node = await nodeOf(tx, nodeId);
  await tx.update(chainNodes).set({ ...moved("LIVE"), liveUrl }).where(eq(chainNodes.id, nodeId));
  await closeNodeTasks(tx, nodeId, "RESOLVED");
  if (node.kind === "FAVOUR") {
    await tx.insert(favorEntries).values({ tenantId, siteId: node.siteId, delta: -1, source: "CALLED_IN", note: "Favour spent in a chain" });
  }
  await log(tx, tenantId, node.placementId, nodeId, actor, `${node.domain} link live: ${liveUrl}`);
  if (node.parentId) {
    await tx.update(chainNodes).set(moved("PLACING")).where(eq(chainNodes.id, node.parentId));
    return;
  }
  const [placement] = await tx.select().from(placements).where(eq(placements.id, node.placementId));
  const nodes = await tx.select().from(chainNodes).where(and(eq(chainNodes.placementId, node.placementId), ne(chainNodes.status, "BROKEN")));
  const end = nodes.find((n) => n.kind !== "SWAP");
  const cost = end?.kind === "SELLER" ? (end.fee ?? 0) : 0;
  const direct = end?.id === node.id;
  await applyPlacementUpdate(tx, placement!, {
    stage: "LIVE",
    liveUrl,
    dealType: direct ? "CASH" : end?.kind === "FAVOUR" ? "FAVOR" : "SWAP",
    ...(direct ? { partnerCost: cost } : { swapCost: cost }),
  });
}

export async function recordFollowUp(tx: TenantTx, tenantId: TenantId, nodeId: string, actor: Actor): Promise<void> {
  const node = await nodeOf(tx, nodeId);
  await tx.update(chainNodes).set({ followUps: sql`${chainNodes.followUps} + 1`, statusChangedAt: new Date() }).where(eq(chainNodes.id, nodeId));
  await closeNodeTasks(tx, nodeId, "RESOLVED", ["CHAIN_FOLLOW_UP"]);
  await log(tx, tenantId, node.placementId, nodeId, actor, `Followed up with ${node.domain} (${node.followUps + 1})`);
}

// A node that went silent or declined. Its parent goes back to its picks for the team to choose from (§21.3); with no fallback left, a human rebuilds from B or drops B.
export async function breakNode(tx: TenantTx, tenantId: TenantId, nodeId: string, actor: Actor, reason: string): Promise<void> {
  const node = await nodeOf(tx, nodeId);
  const subtree = await tx.execute<{ id: string }>(sql`
    with recursive t as (select id from chain_nodes where id = ${nodeId} union all select c.id from chain_nodes c join t on c.parent_id = t.id)
    select id from t`);
  const ids = [...subtree].map((r) => r.id);
  await tx.update(chainNodes).set({ status: "BROKEN", statusChangedAt: new Date() }).where(inArray(chainNodes.id, ids));
  for (const id of ids) await closeNodeTasks(tx, id, "DISMISSED");
  await log(tx, tenantId, node.placementId, nodeId, actor, `${node.domain} dropped from the chain: ${reason}`);

  const parentId = node.parentId;
  if (parentId) await tx.update(chainNodes).set(moved("PICKED")).where(eq(chainNodes.id, parentId));
  const fallbacks = parentId
    ? await tx
        .select({ siteId: chainOptions.siteId })
        .from(chainOptions)
        .where(
          and(
            eq(chainOptions.nodeId, parentId),
            eq(chainOptions.picked, true),
            sql`not exists (select 1 from chain_nodes n where n.parent_id = ${parentId} and n.site_id = ${chainOptions.siteId})`,
          ),
        )
    : [];
  if (!fallbacks.length) {
    await raiseTask(tx, tenantId, {
      type: "CHAIN_DROP",
      dedupeKey: nodeTask("CHAIN_DROP", nodeId),
      placementId: node.placementId,
      siteId: node.siteId,
      threadId: node.threadId,
      payload: { nodeId, reason, domain: node.domain },
    });
  }
}

// Median hours between our email and the partner's next reply, across their threads.
// ponytail: each of our follow-ups counts as its own wait; weight by thread if follow-ups skew it.
export const replyHoursOf = sql<number | null>`(
  select percentile_cont(0.5) within group (order by extract(epoch from (r.at - o.sent_at)) / 3600)
  from site_threads st
  join email_messages o on o.thread_id = st.thread_id and o.direction = 'OUTBOUND'
  cross join lateral (select min(i.sent_at) as at from email_messages i where i.thread_id = o.thread_id and i.direction = 'INBOUND' and i.sent_at > o.sent_at) r
  where st.site_id = inventory_sites.id and r.at is not null
)::real`;

export const routeSites = (tx: TenantTx) =>
  tx
    .select({
      id: inventorySites.id,
      domain: inventorySites.domain,
      insertionPolicy: inventorySites.insertionPolicy,
      insertionFee: inventorySites.insertionFee,
      favorBalance: favorBalanceOf,
      niches: inventorySites.niches,
      dr: inventorySites.dr,
      replyHours: replyHoursOf,
    })
    .from(inventorySites);

// Sites already in this goal's chain (and the client's B) are never offered or pursued again.
export async function chainSiteIds(tx: TenantTx, placementId: string): Promise<Set<string>> {
  const rows = await tx.select({ siteId: chainNodes.siteId }).from(chainNodes).where(and(eq(chainNodes.placementId, placementId), ne(chainNodes.status, "BROKEN")));
  return new Set(rows.map((r) => r.siteId));
}

// Verifier: a live claim releases the next unwind step only if the page really links to what the parent asked for.
// No known target (the parent's request URL was never recorded) is accepted unverified; a blocked page is accepted too.
export async function verifyAndMarkLive(
  tx: TenantTx,
  tenantId: TenantId,
  nodeId: string,
  liveUrl: string,
  actor: Actor,
  fetchPage: FetchPage = fetchPageOverHttp,
): Promise<LinkCheckResult | "UNVERIFIED"> {
  const node = await nodeOf(tx, nodeId);
  const [target] = node.parentId
    ? await tx.select({ url: chainNodes.requestUrl }).from(chainNodes).where(eq(chainNodes.id, node.parentId))
    : await tx.select({ url: placements.backlinkUrl }).from(placements).where(eq(placements.id, node.placementId));
  // ponytail: fetches inside the transaction; fine for one page, move out if triage batches get slow.
  const result = target?.url ? classifyLinkCheck(await fetchPage(liveUrl), target.url).result : "UNVERIFIED";
  if (result === "OK" || result === "BLOCKED" || result === "UNVERIFIED") {
    await markLive(tx, tenantId, nodeId, liveUrl, actor);
    if (result !== "OK") await log(tx, tenantId, node.placementId, nodeId, { agent: "Verifier" }, result === "BLOCKED" ? "Page blocks checks; accepted unverified" : "No target URL recorded; accepted unverified");
  } else {
    await log(tx, tenantId, node.placementId, nodeId, { agent: "Verifier" }, `${node.domain} says live, but the check found ${result} at ${liveUrl}`);
  }
  return result;
}

// Human-approved only (§20.3).
export async function dropGoal(tx: TenantTx, tenantId: TenantId, placementId: string, actor: Actor): Promise<void> {
  await tx.update(chainNodes).set({ status: "BROKEN", statusChangedAt: new Date() }).where(and(eq(chainNodes.placementId, placementId), ne(chainNodes.status, "BROKEN")));
  await tx.update(placements).set({ stage: "DECLINED", stageChangedAt: new Date() }).where(eq(placements.id, placementId));
  await tx
    .update(tasks)
    .set({ status: "RESOLVED", resolvedAt: new Date(), ..."userId" in actor && { resolvedById: actor.userId } })
    .where(and(eq(tasks.placementId, placementId), sql`${tasks.type}::text like 'CHAIN_%'`, inArray(tasks.status, ["OPEN", "CLAIMED"])));
  await log(tx, tenantId, placementId, null, actor, "B dropped");
}

// A human verified (or negotiated) the seller's fee (§20.3).
export async function setFee(tx: TenantTx, tenantId: TenantId, nodeId: string, fee: number, actor: Actor): Promise<void> {
  const node = await nodeOf(tx, nodeId);
  await tx.update(chainNodes).set({ fee }).where(eq(chainNodes.id, nodeId));
  await closeNodeTasks(tx, nodeId, "RESOLVED", ["CHAIN_FEE"]);
  await log(tx, tenantId, node.placementId, nodeId, actor, `Fee for ${node.domain} set to $${fee}`);
}

// Goals where a partner wrote last on an active step's thread (§21.4): the canvas badge and the Desk count.
export async function chainReplyPlacementIds(tx: TenantTx): Promise<string[]> {
  const rows = await tx
    .selectDistinct({ id: chainNodes.placementId })
    .from(chainNodes)
    .where(
      and(
        notInArray(chainNodes.status, ["BROKEN", "LIVE"]),
        sql`(select m.direction from email_messages m where m.thread_id = ${chainNodes.threadId} order by m.sent_at desc limit 1) = 'INBOUND'`,
      ),
    );
  return rows.map((r) => r.id);
}
