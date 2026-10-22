import { randomUUID } from "node:crypto";
import { describe, expect, test } from "vitest";
import { createCampaign } from "@/campaigns/campaigns";
import { systemDb, withTenant, type TenantId } from "@/db";
import { emailMessages, emailThreads, favorEntries, inventorySites, memberships, partnerRequests, placements, siteThreads, tasks, users } from "@/db/schema";
import { acceptFavourSuggestion, claimTask, closeTask, raiseReminders, raiseTask, setPartnerRequestStage } from "@/tasks/tasks";
import { seedTenant } from "./seed";

const DAY = 86_400_000;

async function setup() {
  const tenant = await seedTenant();
  const campaignId = await createCampaign(tenant.tenantId, { clientName: "A", clientWebsite: `https://${randomUUID()}.com`, name: "A", partners: [] });
  const site = (domain: string, favours = 0, status: "PARTNER" | "PROSPECT" = "PARTNER") =>
    withTenant(tenant.tenantId, async (tx) => {
      const [s] = await tx.insert(inventorySites).values({ tenantId: tenant.tenantId, domain, dr: 1, traffic: 1, region: "US", rawIndustry: "", niches: ["AI"], status }).returning();
      if (favours) await tx.insert(favorEntries).values({ tenantId: tenant.tenantId, siteId: s!.id, delta: favours, source: "IMPORT" });
      return s!.id;
    });
  const placement = (siteId: string, stage: "REQUESTED" | "AGREED" | "PENDING_OUR_PLACEMENT" = "REQUESTED", daysInStage = 0) =>
    withTenant(tenant.tenantId, async (tx) => {
      const [p] = await tx
        .insert(placements)
        .values({ tenantId: tenant.tenantId, campaignId, siteId, outreachType: "SWAP_OFFER", stage, stageChangedAt: new Date(Date.now() - daysInStage * DAY), anchorText: "a", backlinkUrl: "b" })
        .returning();
      return p!.id;
    });
  return { ...tenant, site, placement };
}

const taskRows = (tenantId: TenantId) =>
  withTenant(tenantId, (tx) => tx.select({ type: tasks.type, status: tasks.status, placementId: tasks.placementId, siteId: tasks.siteId, payload: tasks.payload }).from(tasks));

describe("claiming", () => {
  test("only the first person claims an open task; only the claimer closes it", async () => {
    const t = await setup();
    const [other] = await systemDb.insert(users).values({ email: `other-${randomUUID()}@x.test`, name: "Other" }).returning();
    await systemDb.insert(memberships).values({ tenantId: t.tenantId, userId: other!.id });
    await withTenant(t.tenantId, (tx) => raiseTask(tx, t.tenantId, { type: "LINK_LOST", dedupeKey: "k" }));
    const [task] = await withTenant(t.tenantId, (tx) => tx.select().from(tasks));

    const results = [
      await claimTask(t.tenantId, task!.id, t.userId),
      await claimTask(t.tenantId, task!.id, other!.id),
      await closeTask(t.tenantId, task!.id, other!.id, "RESOLVED"),
      await closeTask(t.tenantId, task!.id, t.userId, "RESOLVED"),
    ];

    const [after] = await withTenant(t.tenantId, (tx) => tx.select().from(tasks));
    expect({ results, status: after!.status, claimedBy: after!.claimedById, resolvedBy: after!.resolvedById }).toEqual({
      results: [true, false, false, true],
      status: "RESOLVED",
      claimedBy: t.userId,
      resolvedBy: t.userId,
    });
  });

  test("raising the same task twice keeps one", async () => {
    const t = await setup();
    await withTenant(t.tenantId, async (tx) => {
      await raiseTask(tx, t.tenantId, { type: "LINK_LOST", dedupeKey: "same" });
      await raiseTask(tx, t.tenantId, { type: "LINK_LOST", dedupeKey: "same" });
    });
    expect((await taskRows(t.tenantId)).length).toBe(1);
  });
});

describe("reminders", () => {
  test("stage timers raise follow-ups and favour-owed once", async () => {
    const t = await setup();
    const stale = await t.placement(await t.site("stale.com"), "REQUESTED", 6);
    await t.placement(await t.site("fresh.com"), "REQUESTED", 2);
    const agreed = await t.placement(await t.site("agreed.com"), "AGREED", 8);
    const owed = await t.placement(await t.site("owed.com"), "PENDING_OUR_PLACEMENT", 3);

    await raiseReminders(t.tenantId);
    await raiseReminders(t.tenantId);

    const rows = (await taskRows(t.tenantId)).map((r) => `${r.type}:${r.placementId}`).sort();
    expect(rows).toEqual([`FAVOR_OWED:${owed}`, `FOLLOW_UP_OPERATION:${agreed}`, `FOLLOW_UP_OPERATION:${stale}`].sort());
  });

  test("silent prospects get the follow-up step they reached, and go cold after the last one", async () => {
    const t = await setup();
    const prospect = async (domain: string, daysAgo: number, replied = false) => {
      const siteId = await t.site(domain, 0, "PROSPECT");
      await withTenant(t.tenantId, async (tx) => {
        const [thread] = await tx.insert(emailThreads).values({ tenantId: t.tenantId, inboxId: t.inboxId, gmailThreadId: `${domain}-${randomUUID()}`, subject: domain, lastMessageAt: new Date() }).returning();
        await tx.insert(siteThreads).values({ tenantId: t.tenantId, siteId, threadId: thread!.id, isPrimary: true });
        const message = (direction: "INBOUND" | "OUTBOUND", at: number) => ({
          tenantId: t.tenantId, threadId: thread!.id, gmailMessageId: `${direction}-${at}`, direction, fromEmail: "x@x.test", toEmails: [], subject: domain, sentAt: new Date(at), bodyText: "hi",
        });
        await tx.insert(emailMessages).values(message("OUTBOUND", Date.now() - daysAgo * DAY));
        if (replied) await tx.insert(emailMessages).values(message("INBOUND", Date.now() - DAY));
      });
      return siteId;
    };
    const week = await prospect("week.com", 8);
    const gone = await prospect("gone.com", 22);
    await prospect("replied.com", 8, true);
    await prospect("new.com", 1);

    await raiseReminders(t.tenantId);

    const rows = (await taskRows(t.tenantId)).map((r) => ({ siteId: r.siteId, step: r.payload.step }));
    const statuses = await withTenant(t.tenantId, async (tx) =>
      Object.fromEntries((await tx.select({ id: inventorySites.id, status: inventorySites.status }).from(inventorySites)).map((s) => [s.id, s.status])),
    );
    expect({ rows: rows.sort((a, b) => Number(a.step) - Number(b.step)), week: statuses[week], gone: statuses[gone] }).toEqual({
      rows: [
        { siteId: week, step: 7 },
        { siteId: gone, step: 14 },
      ],
      week: "PROSPECT",
      gone: "COLD",
    });
  });
});

describe("favours read from conversations", () => {
  const ledger = (tenantId: TenantId) =>
    withTenant(tenantId, (tx) => tx.select({ delta: favorEntries.delta, source: favorEntries.source }).from(favorEntries).orderBy(favorEntries.createdAt));

  test("accepting Jev's favour suggestion writes it to the ledger once", async () => {
    const t = await setup();
    const siteId = await t.site("alpha.com");
    await withTenant(t.tenantId, (tx) => raiseTask(tx, t.tenantId, { type: "FAVOR_SUGGESTED", dedupeKey: "f", siteId, payload: { delta: -1 } }));
    const [task] = await withTenant(t.tenantId, (tx) => tx.select({ id: tasks.id }).from(tasks));

    await acceptFavourSuggestion(t.tenantId, task!.id, t.userId);
    await expect(acceptFavourSuggestion(t.tenantId, task!.id, t.userId)).rejects.toThrow();

    expect({ ledger: await ledger(t.tenantId), tasks: await taskRows(t.tenantId) }).toMatchObject({
      ledger: [{ delta: -1, source: "CALLED_IN" }],
      tasks: [{ type: "FAVOR_SUGGESTED", status: "RESOLVED" }],
    });
  });

  test("placing a partner's requested link for free gives them a favour once; placing it as a swap gives none", async () => {
    const t = await setup();
    const free = await t.site("free.com");
    const swap = await t.site("swap.com");
    const [a, b] = await withTenant(t.tenantId, (tx) =>
      tx.insert(partnerRequests).values([{ tenantId: t.tenantId, siteId: free }, { tenantId: t.tenantId, siteId: swap }]).returning({ id: partnerRequests.id }),
    );

    await setPartnerRequestStage(t.tenantId, a!.id, t.userId, "AGREED");
    await setPartnerRequestStage(t.tenantId, a!.id, t.userId, "PLACED", true);
    await setPartnerRequestStage(t.tenantId, a!.id, t.userId, "PLACED", true);
    await setPartnerRequestStage(t.tenantId, b!.id, t.userId, "PLACED", false);

    const stages = await withTenant(t.tenantId, (tx) => tx.select({ id: partnerRequests.id, stage: partnerRequests.stage }).from(partnerRequests));
    expect({ ledger: await ledger(t.tenantId), stages: stages.map((r) => r.stage) }).toEqual({
      ledger: [{ delta: 1, source: "GIVEN" }],
      stages: ["PLACED", "PLACED"],
    });
  });
});

