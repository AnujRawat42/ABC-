import { asc, eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { goalView } from "@/chains/chain";
import { breakNode, chainReplyPlacementIds, dropGoal, markLive, markPaid, pursuePick, recordFollowUp, recordOffers, recordPicks, startChain } from "@/chains/chains";
import { withTenant, type TenantId } from "@/db";
import { campaigns, chainEvents, chainNodes, clients, emailMessages, emailThreads, favorEntries, inventorySites, placements, siteThreads, tasks } from "@/db/schema";
import { raiseReminders } from "@/tasks/tasks";
import { generateDraft, type Complete } from "@/drafts/draft";
import { triagePendingThreads } from "@/triage/triage";
import { fakeJev } from "./fake-jev";
import { seedTenant } from "./seed";

const me = { agent: "Router" } as const;

let msgNo = 0;
const partnerWrites = (tenantId: TenantId, threadId: string, bodyText: string) =>
  withTenant(tenantId, async (tx) => {
    await tx.insert(emailMessages).values({ tenantId, threadId, gmailMessageId: `g${++msgNo}`, direction: "INBOUND", fromEmail: "ed@partner.com", toEmails: ["us@x.test"], subject: "s", sentAt: new Date(), bodyText });
    await tx.update(emailThreads).set({ triagePending: true }).where(eq(emailThreads.id, threadId));
  });
const jevSays = (answers: Record<string, { choice: string; confidence: number }>) =>
  fakeJev((_, __, key) => answers[key] ?? (key.match(/needs_reply|ever_agreed|wants_/) ? { noul: 0.1 } : { choice: "none", confidence: 0.95 }));

export async function seedChainGoal(tenantId: TenantId, inboxId: string) {
  return withTenant(tenantId, async (tx) => {
    const site = async (domain: string, over: Partial<typeof inventorySites.$inferInsert> = {}) => {
      const [s] = await tx.insert(inventorySites).values({ tenantId, domain, niches: ["Tech"], ...over }).returning();
      const [t] = await tx.insert(emailThreads).values({ tenantId, inboxId, gmailThreadId: domain, subject: domain, lastMessageAt: new Date() }).returning();
      await tx.insert(siteThreads).values({ tenantId, siteId: s!.id, threadId: t!.id, isPrimary: true });
      return { id: s!.id, threadId: t!.id };
    };
    const [client] = await tx.insert(clients).values({ tenantId, name: "Pollo", website: "https://pollo.ai", niche: "AI" }).returning();
    const [campaign] = await tx
      .insert(campaigns)
      .values({ tenantId, clientId: client!.id, name: "Pollo", anchorText: "ai video", backlinkUrl: "https://pollo.ai/v" })
      .returning();
    const b = await site("b.com");
    const x = await site("x.com");
    const c = await site("c.com", { insertionPolicy: "SELLS_ONLY", insertionFee: 60 });
    const h = await site("h.com", { insertionPolicy: "HYBRID", insertionFee: 120 });
    const [placement] = await tx
      .insert(placements)
      .values({ tenantId, campaignId: campaign!.id, siteId: b.id, threadId: b.threadId, pricePerLink: 150, stage: "REQUESTED", anchorText: "ai video", backlinkUrl: "https://pollo.ai/v" })
      .returning();
    return { placementId: placement!.id, b, x, c, h };
  });
}

const chainState = (tenantId: TenantId, placementId: string) =>
  withTenant(tenantId, async (tx) => {
    const nodes = await tx.select().from(chainNodes).where(eq(chainNodes.placementId, placementId)).orderBy(asc(chainNodes.createdAt));
    const [p] = await tx.select().from(placements).where(eq(placements.id, placementId));
    return {
      nodes,
      placement: p!,
      view: goalView(p!, nodes),
      tasks: (await tx.select({ type: tasks.type, status: tasks.status }).from(tasks).orderBy(asc(tasks.createdAt))).map((t) => `${t.type}:${t.status}`),
      events: (await tx.select({ text: chainEvents.text }).from(chainEvents).orderBy(asc(chainEvents.createdAt))).length,
    };
  });

describe("ABC chain", () => {
  test("B picks a swap-only site, it picks a seller; we pay, then each link goes live up to B", async () => {
    const { tenantId, inboxId, userId } = await seedTenant();
    const { placementId, b, x, c } = await seedChainGoal(tenantId, inboxId);
    const human = { userId };

    const cNode = await withTenant(tenantId, async (tx) => {
      const root = await startChain(tx, tenantId, placementId, me, "ask");
      await recordOffers(tx, tenantId, root, [x.id, c.id], me);
      await recordPicks(tx, tenantId, root, [x.id], { agent: "Negotiator" }, { url: "https://b.com/page", anchor: "b anchor" });
      const xNode = await pursuePick(tx, tenantId, root, x.id, me);
      await recordOffers(tx, tenantId, xNode, [c.id], me);
      await recordPicks(tx, tenantId, xNode, [c.id], { agent: "Negotiator" });
      return pursuePick(tx, tenantId, xNode, c.id, me);
    });
    const atInvoice = await chainState(tenantId, placementId);

    await withTenant(tenantId, async (tx) => {
      await markPaid(tx, tenantId, cNode, human);
      await markLive(tx, tenantId, cNode, "https://c.com/post", human);
    });
    const unwinding = await chainState(tenantId, placementId);
    await withTenant(tenantId, async (tx) => {
      const [xNode] = await tx.select().from(chainNodes).where(eq(chainNodes.siteId, x.id));
      await markLive(tx, tenantId, xNode!.id, "https://x.com/post", human);
      const [root] = await tx.select().from(chainNodes).where(eq(chainNodes.siteId, b.id));
      await markLive(tx, tenantId, root!.id, "https://b.com/client-post", human);
    });
    const done = await chainState(tenantId, placementId);

    expect({
      invoice: { view: atInvoice.view.status, margin: atInvoice.view.margin, seller: atInvoice.nodes.map((n) => [n.kind, n.status, n.fee, n.threadId !== null]), tasks: atInvoice.tasks, rootRequest: atInvoice.nodes[0]!.requestUrl },
      unwinding: { view: unwinding.view.status, statuses: unwinding.nodes.map((n) => n.status), tasks: unwinding.tasks },
      done: { view: done.view.status, stage: done.placement.stage, liveUrl: done.placement.liveUrl, dealType: done.placement.dealType, swapCost: done.placement.swapCost, events: done.events },
    }).toEqual({
      invoice: {
        view: "Invoice",
        margin: 90,
        seller: [["SWAP", "PICKED", null, true], ["SWAP", "PICKED", null, true], ["SELLER", "INVOICE", 60, true]],
        tasks: ["CHAIN_PAYMENT:OPEN"],
        rootRequest: "https://b.com/page",
      },
      unwinding: { view: "Unwinding", statuses: ["PICKED", "PLACING", "LIVE"], tasks: ["CHAIN_PAYMENT:RESOLVED"] },
      done: { view: "Done", stage: "LIVE", liveUrl: "https://b.com/client-post", dealType: "SWAP", swapCost: 60, events: 11 },
    });
  });

  test("paying B directly makes B the seller; a hybrid seller needs its guidelines checked; margin is B's price minus the fee", async () => {
    const { tenantId, inboxId } = await seedTenant();
    const { placementId, h } = await seedChainGoal(tenantId, inboxId);
    await withTenant(tenantId, (tx) => tx.update(placements).set({ siteId: h.id }).where(eq(placements.id, placementId)));

    await withTenant(tenantId, (tx) => startChain(tx, tenantId, placementId, me, "pay_direct"));
    const s = await chainState(tenantId, placementId);

    expect({ nodes: s.nodes.map((n) => [n.kind, n.status, n.fee]), margin: s.view.margin, tasks: s.tasks.sort() }).toEqual({
      nodes: [["SELLER", "INVOICE", 120]],
      margin: 30,
      tasks: ["CHAIN_GUIDELINES:OPEN", "CHAIN_PAYMENT:OPEN"],
    });
  });

  test("a silent node is broken: its parent's other pick waits for the team to move on with; with none left, a human decides rebuild or drop", async () => {
    const { tenantId, inboxId, userId } = await seedTenant();
    const { placementId, x, c } = await seedChainGoal(tenantId, inboxId);

    const { xNode } = await withTenant(tenantId, async (tx) => {
      const root = await startChain(tx, tenantId, placementId, me, "ask");
      await recordOffers(tx, tenantId, root, [x.id, c.id], me);
      await recordPicks(tx, tenantId, root, [x.id, c.id], me);
      const xNode = await pursuePick(tx, tenantId, root, x.id, me);
      await recordFollowUp(tx, tenantId, xNode, { userId });
      return { xNode };
    });
    const followedUp = await chainState(tenantId, placementId);
    await withTenant(tenantId, (tx) => breakNode(tx, tenantId, xNode, { agent: "Supervisor" }, "No reply after 2 follow-ups"));
    const fallback = await chainState(tenantId, placementId);
    const cNode = await withTenant(tenantId, (tx) => pursuePick(tx, tenantId, fallback.nodes[0]!.id, c.id, { userId }));
    await withTenant(tenantId, (tx) => breakNode(tx, tenantId, cNode, { agent: "Supervisor" }, "Declined"));
    const noFallback = await chainState(tenantId, placementId);
    await withTenant(tenantId, (tx) => dropGoal(tx, tenantId, placementId, { userId }));
    const dropped = await chainState(tenantId, placementId);

    expect({
      followedUp: [followedUp.view.status, followedUp.view.stall, followedUp.nodes[1]!.followUps],
      fallback: [fallback.view.status, fallback.nodes.map((n) => n.status), fallback.tasks.filter((t) => t.startsWith("CHAIN_DROP"))],
      noFallback: [noFallback.view.status, noFallback.tasks.filter((t) => t.startsWith("CHAIN_DROP"))],
      dropped: [dropped.view.status, dropped.placement.stage, dropped.nodes.map((n) => n.status), dropped.tasks.filter((t) => t.startsWith("CHAIN_DROP"))],
    }).toEqual({
      followedUp: ["Stalled", "amber", 1],
      fallback: ["Picked", ["PICKED", "BROKEN"], []],
      noFallback: ["Picked", ["CHAIN_DROP:OPEN"]],
      dropped: ["Dropped", "DECLINED", ["BROKEN", "BROKEN", "BROKEN"], ["CHAIN_DROP:RESOLVED"]],
    });
  });

  test("a favour ending spends the favour when its link goes live", async () => {
    const { tenantId, inboxId, userId } = await seedTenant();
    const { placementId, x } = await seedChainGoal(tenantId, inboxId);
    await withTenant(tenantId, async (tx) => {
      await tx.insert(favorEntries).values({ tenantId, siteId: x.id, delta: 1, source: "IMPORT" });
      const root = await startChain(tx, tenantId, placementId, me, "ask");
      await recordPicks(tx, tenantId, root, [x.id], me);
      const f = await pursuePick(tx, tenantId, root, x.id, me, "FAVOUR");
      await markLive(tx, tenantId, f, "https://x.com/b-link", { userId });
    });
    const s = await chainState(tenantId, placementId);
    const favours = await withTenant(tenantId, (tx) => tx.select({ delta: favorEntries.delta, source: favorEntries.source }).from(favorEntries).where(eq(favorEntries.siteId, x.id)).orderBy(asc(favorEntries.createdAt)));

    expect({ nodes: s.nodes.map((n) => [n.kind, n.status]), margin: s.view.margin, favours }).toEqual({
      nodes: [["SWAP", "PLACING"], ["FAVOUR", "LIVE"]],
      margin: 150,
      favours: [{ delta: 1, source: "IMPORT" }, { delta: -1, source: "CALLED_IN" }],
    });
  });

  test("Supervisor: a step silent for 4 days gets a follow-up task, and once follow-ups are used up, a stall task", async () => {
    const { tenantId, inboxId, userId } = await seedTenant();
    const { placementId } = await seedChainGoal(tenantId, inboxId);
    const root = await withTenant(tenantId, (tx) => startChain(tx, tenantId, placementId, me, "ask"));
    const days = (n: number) => new Date(Date.now() + n * 86_400_000);
    const open = async () =>
      (await withTenant(tenantId, (tx) => tx.select({ type: tasks.type, status: tasks.status }).from(tasks).orderBy(asc(tasks.createdAt)))).map((t) => `${t.type}:${t.status}`);

    await raiseReminders(tenantId, days(3));
    const early = await open();
    await raiseReminders(tenantId, days(5));
    const first = await open();
    await withTenant(tenantId, (tx) => recordFollowUp(tx, tenantId, root, { userId }));
    await withTenant(tenantId, (tx) => recordFollowUp(tx, tenantId, root, { userId }));
    await raiseReminders(tenantId, days(10));

    expect({ early, first, last: await open() }).toEqual({
      early: [],
      first: ["CHAIN_FOLLOW_UP:OPEN"],
      last: ["CHAIN_FOLLOW_UP:RESOLVED", "CHAIN_STALLED:OPEN"],
    });
  });

  test("a partner reply on an active step's thread is a chain reply until we write back", async () => {
    const { tenantId, inboxId } = await seedTenant();
    const { placementId, b, x } = await seedChainGoal(tenantId, inboxId);
    await withTenant(tenantId, async (tx) => {
      const root = await startChain(tx, tenantId, placementId, me, "ask");
      await recordOffers(tx, tenantId, root, [x.id], me);
    });
    const replies = () => withTenant(tenantId, (tx) => chainReplyPlacementIds(tx));

    const before = await replies();
    await partnerWrites(tenantId, b.threadId, "We'll take x.com");
    const replied = await replies();
    await withTenant(tenantId, (tx) =>
      tx.insert(emailMessages).values({ tenantId, threadId: b.threadId, gmailMessageId: "ours", direction: "OUTBOUND", fromEmail: "us@x.test", toEmails: ["ed@partner.com"], subject: "s", sentAt: new Date(Date.now() + 1000), bodyText: "Great" }),
    );

    expect({ before, replied, answered: await replies() }).toEqual({ before: [], replied: [placementId], answered: [] });
  });

  test("triage never moves a chain: a person clicks every step (§21)", async () => {
    const { tenantId, inboxId } = await seedTenant();
    const { placementId, b, x, c } = await seedChainGoal(tenantId, inboxId);
    await withTenant(tenantId, async (tx) => {
      const root = await startChain(tx, tenantId, placementId, me, "ask");
      await recordOffers(tx, tenantId, root, [x.id, c.id], me);
    });
    await partnerWrites(tenantId, b.threadId, "We'll take c.com. Please link https://b.com/page");

    await triagePendingThreads(tenantId, jevSays({ intent: { choice: "chose_domain", confidence: 0.95 } }));
    const s = await chainState(tenantId, placementId);

    expect({ nodes: s.nodes.map((n) => [n.siteId, n.status]), stage: s.placement.stage, tasks: s.tasks }).toEqual({
      nodes: [[b.id, "OFFERED"]],
      stage: "REQUESTED",
      tasks: [],
    });
  });

  test("AI draft on a chain step says what this step needs, with the team's own past emails as voice examples", async () => {
    const { tenantId, inboxId, userId } = await seedTenant();
    const { placementId, x, c } = await seedChainGoal(tenantId, inboxId);
    await withTenant(tenantId, async (tx) => {
      const root = await startChain(tx, tenantId, placementId, me, "ask");
      await recordPicks(tx, tenantId, root, [c.id], me, { url: "https://b.com/page", anchor: "b anchor" });
      await pursuePick(tx, tenantId, root, c.id, me);
      await tx.insert(emailMessages).values({ tenantId, threadId: x.threadId, gmailMessageId: "voice", direction: "OUTBOUND", fromEmail: "us@x.test", toEmails: ["p@x.com"], subject: "s", sentAt: new Date(), bodyText: "Hey mate, cheers for this! Anuj" });
    });
    let prompt = "";
    const complete: Complete = async (_, user) => ((prompt = user), "draft");

    await generateDraft(tenantId, c.threadId, { userId }, complete);

    expect({
      step: ["<chain_step>", "status: INVOICE", "fee: 60", "link_to: https://b.com/page", "anchor_text: b anchor", "invoice or payment details"].filter((t) => !prompt.includes(t)),
      voice: /<voice_examples>[\s\S]*Hey mate, cheers for this![\s\S]*<\/voice_examples>/.test(prompt),
      leaksClientPrice: /\b150\b/.test(prompt),
    }).toEqual({ step: [], voice: true, leaksClientPrice: false });
  });
});
