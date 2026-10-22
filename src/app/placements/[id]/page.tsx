import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { notFound } from "next/navigation";
import { requireMember } from "@/auth";
import { CREDIT_COST } from "@/billing/credits";
import { canvasGraph } from "@/chains/canvas";
import { goalView, rankChainOffers, sells } from "@/chains/chain";
import { chainSiteIds, routeSites } from "@/chains/chains";
import { withTenant } from "@/db";
import { campaigns, chainEvents, chainNodes, chainOptions, clients, emailMessages, emailThreads, inventorySites, placements, siteThreads, tasks, tenants, users } from "@/db/schema";
import { chainTaskText, Module, PageHead } from "../../ui";
import { setLinkDetailsAction } from "../actions";
import { ChainCanvas, type CanvasThread } from "./ChainCanvas";

const UUID = /^[0-9a-f-]{36}$/i;
const STATUS_TAG: Record<string, string> = {
  Planning: "tag-gray",
  Asking: "",
  Offered: "",
  Picked: "tag-red-line",
  Invoice: "tag-red",
  Paid: "tag-warn",
  Unwinding: "tag-warn",
  Done: "tag-ok",
  Stalled: "tag-red",
  Dropped: "tag-gray",
};
const WAITING_WORD = { us: "Us", partner: "Partner", seller: "Seller" } as const;

export default async function ChainPage({ params }: { params: Promise<{ id: string }> }) {
  const member = await requireMember();
  const { id } = await params;
  if (!UUID.test(id)) notFound();

  const data = await withTenant(member.tenantId, async (tx) => {
    const [goal] = await tx
      .select({ placement: placements, campaign: campaigns, client: clients.name, b: inventorySites })
      .from(placements)
      .innerJoin(campaigns, eq(campaigns.id, placements.campaignId))
      .innerJoin(clients, eq(clients.id, campaigns.clientId))
      .innerJoin(inventorySites, eq(inventorySites.id, placements.siteId))
      .where(eq(placements.id, id));
    if (!goal) return null;
    const nodes = await tx
      .select({ node: chainNodes, domain: inventorySites.domain })
      .from(chainNodes)
      .innerJoin(inventorySites, eq(inventorySites.id, chainNodes.siteId))
      .where(eq(chainNodes.placementId, id))
      .orderBy(asc(chainNodes.createdAt));
    const options = nodes.length
      ? await tx
          .select({ nodeId: chainOptions.nodeId, siteId: chainOptions.siteId, picked: chainOptions.picked, domain: inventorySites.domain, policy: inventorySites.insertionPolicy, fee: inventorySites.insertionFee })
          .from(chainOptions)
          .innerJoin(inventorySites, eq(inventorySites.id, chainOptions.siteId))
          .where(inArray(chainOptions.nodeId, nodes.map((n) => n.node.id)))
      : [];
    const siteIds = [...new Set([goal.b.id, ...nodes.map((n) => n.node.siteId), ...options.map((o) => o.siteId)])];
    const primaries = await tx
      .select({ siteId: siteThreads.siteId, threadId: siteThreads.threadId })
      .from(siteThreads)
      .where(and(eq(siteThreads.isPrimary, true), inArray(siteThreads.siteId, siteIds)));
    const threadIds = [...new Set([goal.placement.threadId, ...nodes.map((n) => n.node.threadId), ...primaries.map((p) => p.threadId)].filter((t): t is string => t !== null))];
    return {
      ...goal,
      nodes,
      options,
      primaries,
      sites: await routeSites(tx),
      exclude: await chainSiteIds(tx, id),
      threads: threadIds.length ? await tx.select({ id: emailThreads.id, subject: emailThreads.subject }).from(emailThreads).where(inArray(emailThreads.id, threadIds)) : [],
      messages: threadIds.length
        ? await tx
            .select({ id: emailMessages.id, threadId: emailMessages.threadId, direction: emailMessages.direction, fromEmail: emailMessages.fromEmail, sentAt: emailMessages.sentAt, bodyHtml: emailMessages.bodyHtml, bodyText: emailMessages.bodyText })
            .from(emailMessages)
            .where(inArray(emailMessages.threadId, threadIds))
            .orderBy(asc(emailMessages.sentAt))
        : [],
      events: await tx
        .select({ id: chainEvents.id, text: chainEvents.text, agent: chainEvents.agent, by: users.name, at: chainEvents.createdAt })
        .from(chainEvents)
        .leftJoin(users, eq(users.id, chainEvents.byUserId))
        .where(eq(chainEvents.placementId, id))
        .orderBy(desc(chainEvents.createdAt))
        .limit(100),
      tasks: await tx
        .select({ id: tasks.id, type: tasks.type, payload: tasks.payload })
        .from(tasks)
        .where(and(eq(tasks.placementId, id), inArray(tasks.status, ["OPEN", "CLAIMED"])))
        .orderBy(asc(tasks.createdAt)),
      billingMode: (await tx.select({ mode: tenants.billingMode }).from(tenants))[0]?.mode,
    };
  });
  if (!data) notFound();
  const { placement, campaign, client, b } = data;

  const threads: Record<string, CanvasThread> = Object.fromEntries(
    data.threads.map((t) => [t.id, { subject: t.subject, messages: data.messages.filter((m) => m.threadId === t.id) }]),
  );
  const newReply = (threadId: string | null) => (threadId ? threads[threadId]?.messages.at(-1)?.direction === "INBOUND" : false);
  const threadOfSite = Object.fromEntries(data.primaries.map((p) => [p.siteId, p.threadId]));
  const siteById = new Map(data.sites.map((s) => [s.id, s]));
  const plainNodes = data.nodes.map(({ node, domain }) => ({ ...node, domain, newReply: newReply(node.threadId) }));
  const view = goalView(placement, plainNodes);
  const graph = canvasGraph({
    client: { name: client, price: placement.pricePerLink },
    b: { siteId: b.id, domain: b.domain, threadId: placement.threadId ?? threadOfSite[b.id] ?? null, sells: sells(b), fee: b.insertionFee, newReply: newReply(placement.threadId) },
    nodes: plainNodes,
    options: data.options.map((o) => ({ ...o, sells: sells({ insertionPolicy: o.policy, insertionFee: o.fee }) })),
  });

  // Sites already in the chain, B and the client never show in the pickers. Best first: cheapest seller, favour owed, niche fit, reply speed, DR.
  const front = graph.nodes.find((n) => n.type === "domain" && n.data.front);
  const frontNiches = (front && siteById.get(front.type === "domain" ? front.data.siteId : "")?.niches) ?? [];
  const pickable = rankChainOffers({ niches: frontNiches }, data.sites, new Set([...data.exclude, b.id]), data.sites.length).map((s) => ({
    id: s.id,
    domain: s.domain,
    fee: s.insertionFee,
    dr: s.dr,
    niches: s.niches,
    favorBalance: s.favorBalance,
    sells: sells(s),
  }));

  return (
    <>
      <PageHead
        title={`${client} on ${b.domain}`}
        back={{ href: `/campaigns/${campaign.id}`, label: campaign.name }}
        sub={
          <>
            {placement.backlinkUrl ? (
              <>Anchor “{placement.anchorText}” → <a href={placement.backlinkUrl} target="_blank" rel="noreferrer noopener">{placement.backlinkUrl}</a></>
            ) : (
              "Client link not set yet"
            )}
            {placement.liveUrl && <> · live at <a href={placement.liveUrl} target="_blank" rel="noreferrer noopener">{placement.liveUrl}</a></>}
          </>
        }
      />
      <div className="mosaic">
        <section className="module span-12" aria-label="Goal">
          <dl className="figures">
            <div><dt>Status</dt><dd className="figure"><span className={`tag ${STATUS_TAG[view.status]}`}>{view.status}</span></dd></div>
            <div><dt>Waiting on</dt><dd className="figure">{view.waitingOn ? WAITING_WORD[view.waitingOn] : "—"}</dd></div>
            <div><dt>Client pays</dt><dd className="figure">{placement.pricePerLink === null ? "—" : `$${placement.pricePerLink}`}</dd></div>
            <div><dt>Profit</dt><dd className={`figure${view.margin !== null && view.margin < 0 ? " red" : ""}`}>{view.margin === null ? "—" : `$${view.margin}`}</dd></div>
            <div><dt>Steps</dt><dd className="figure">{plainNodes.filter((n) => n.status !== "BROKEN").length}</dd></div>
          </dl>
        </section>
        <Module title="Client deal" span={12}>
          <form action={setLinkDetailsAction.bind(null, placement.id)} className="toolbar">
            <div className="field-grid" style={{ flex: "1 1 600px" }}>
              <label className="field">
                <span>Client pays (USD)</span>
                <input name="price" type="number" min={0} step={1} defaultValue={placement.pricePerLink ?? ""} placeholder="180" />
              </label>
              <label className="field">
                <span>Anchor text</span>
                <input name="anchorText" required defaultValue={placement.anchorText ?? ""} />
              </label>
              <label className="field">
                <span>Client URL (backlink)</span>
                <input name="backlinkUrl" type="url" required defaultValue={placement.backlinkUrl ?? ""} placeholder="https://client.com/page" />
              </label>
              <label className="field">
                <span>Blog link (optional)</span>
                <input name="blogUrl" type="url" defaultValue={placement.blogUrl ?? ""} />
              </label>
            </div>
            <button type="submit" className={placement.backlinkUrl ? "" : "btn-primary"}>Save</button>
          </form>
        </Module>
        <ChainCanvas
          placementId={placement.id}
          graph={graph}
          threads={threads}
          threadOfSite={threadOfSite}
          pickable={pickable}
          events={data.events}
          tasks={data.tasks.map((t) => ({ id: t.id, type: t.type, text: chainTaskText(t.type, t.payload) }))}
          draftCost={data.billingMode === "CREDITS" ? CREDIT_COST.DRAFT : null}
          ended={view.status === "Done" || view.status === "Dropped"}
        />
      </div>
    </>
  );
}
