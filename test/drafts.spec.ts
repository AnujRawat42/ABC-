import { desc, eq, sql } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { InsufficientCreditsError } from "@/billing/credits";
import { systemDb, withTenant, type TenantId } from "@/db";
import { createCampaign } from "@/campaigns/campaigns";
import { creditEntries, drafts, emailMessages, emailThreads, favorEntries, inventorySites, placements, siteThreads, tenants } from "@/db/schema";
import { generateDraft, sendReply, type Complete } from "@/drafts/draft";
import { importThread } from "@/gmail/sync";
import { fakeGmail, msg } from "./fake-gmail";
import { seedTenant } from "./seed";

async function setup({ credits }: { credits?: number } = {}) {
  const tenant = await seedTenant();
  const fake = fakeGmail();
  fake.mailbox.deliver(
    msg("m1", "t", 1_000, { from: tenant.inboxEmail, to: "owner@alpha.com", subject: "Link exchange", body: "Can we place a link?", labels: ["SENT"] }),
  );
  fake.mailbox.deliver(
    msg("m2", "t", 2_000, {
      from: "Jane <owner@alpha.com>",
      to: tenant.inboxEmail,
      subject: "Re: Link exchange",
      body: "Our fee is $80.\n\nOn Mon Ann wrote:\n> secret quoted text",
    }),
  );
  const threadId = await withTenant(tenant.tenantId, async (tx) => {
    const id = await importThread(tx, fake.gmail, { id: tenant.inboxId, tenantId: tenant.tenantId }, "t");
    const [site] = await tx
      .insert(inventorySites)
      .values({ tenantId: tenant.tenantId, domain: "alpha.com", dr: 50, traffic: 1, region: "US", rawIndustry: "SaaS", niches: ["SaaS/Software"] })
      .returning();
    await tx.insert(siteThreads).values({ tenantId: tenant.tenantId, siteId: site!.id, threadId: id, isPrimary: true });
    await tx.insert(favorEntries).values({ tenantId: tenant.tenantId, siteId: site!.id, delta: 2, source: "IMPORT" });
    await tx.update(emailThreads).set({ needsReply: true, jevIntent: "price_negotiation" }).where(eq(emailThreads.id, id));
    return id;
  });
  if (credits !== undefined) {
    await systemDb.update(tenants).set({ billingMode: "CREDITS" }).where(eq(tenants.id, tenant.tenantId));
    await withTenant(tenant.tenantId, (tx) => tx.insert(creditEntries).values({ tenantId: tenant.tenantId, delta: credits, reason: "PLAN_GRANT" }));
  }
  return { tenant, fake, threadId };
}

const recorder = (reply = "Hi Jane, $80 works for us.") => {
  const calls: { system: string; user: string }[] = [];
  const complete: Complete = async (system, user) => (calls.push({ system, user }), reply);
  return { calls, complete };
};

const creditBalance = (tenantId: TenantId) =>
  withTenant(tenantId, async (tx) => (await tx.select({ b: sql<number>`coalesce(sum(delta),0)::int` }).from(creditEntries))[0]!.b);

describe("generateDraft", () => {
  test("gives Haiku the partner context and the new text only, stores the draft, charges credits", async () => {
    const { tenant, threadId } = await setup({ credits: 10 });
    const { calls, complete } = recorder();

    const draftId = await generateDraft(tenant.tenantId, threadId, { userId: tenant.userId, instructions: "Accept the price." }, complete);

    const [draft] = await withTenant(tenant.tenantId, (tx) => tx.select().from(drafts).where(eq(drafts.id, draftId)));
    const prompt = calls[0]!.user;
    expect({
      draft: { body: draft!.body, model: draft!.model, sentAt: draft!.sentAt },
      mentions: ["alpha.com", "SaaS/Software", "they owe us 2", "price_negotiation", "Can we place a link?", "Our fee is $80.", "Accept the price."].filter(
        (s) => !prompt.includes(s),
      ),
      leaksQuoted: prompt.includes("secret quoted text"),
      credits: await creditBalance(tenant.tenantId),
    }).toEqual({
      draft: { body: "Hi Jane, $80 works for us.", model: "claude-haiku-4-5", sentAt: null },
      mentions: [],
      leaksQuoted: false,
      credits: 5,
    });
  });

  test("refuses without enough credits and creates nothing", async () => {
    const { tenant, threadId } = await setup({ credits: 3 });
    const { calls, complete } = recorder();

    await expect(generateDraft(tenant.tenantId, threadId, { userId: tenant.userId }, complete)).rejects.toBeInstanceOf(InsufficientCreditsError);

    expect({ calls: calls.length, credits: await creditBalance(tenant.tenantId) }).toEqual({ calls: 0, credits: 3 });
  });

  test("a failed AI call rolls back the charge", async () => {
    const { tenant, threadId } = await setup({ credits: 10 });
    const failing: Complete = async () => {
      throw new Error("overloaded");
    };

    await expect(generateDraft(tenant.tenantId, threadId, { userId: tenant.userId }, failing)).rejects.toThrow("overloaded");

    expect(await creditBalance(tenant.tenantId)).toBe(10);
  });
});

describe("campaign requests", () => {
  test("sending on a B's thread moves its placement to REQUESTED", async () => {
    const ctx = await setup();
    await createCampaign(ctx.tenant.tenantId, {
      clientName: "Pollo AI",
      clientWebsite: "https://pollo.ai",
      name: "Pollo Oct",
      partners: ["alpha.com"],
    });

    await sendReply(ctx.tenant.tenantId, ctx.threadId, ctx.tenant.userId, "Hi, could you place our link?", ctx.fake.factory);

    const [p] = await withTenant(ctx.tenant.tenantId, (tx) => tx.select({ stage: placements.stage, requestedAt: placements.requestedAt }).from(placements));
    expect({ stage: p!.stage, requested: p!.requestedAt !== null }).toEqual({ stage: "REQUESTED", requested: true });
  });
});

describe("sendReply", () => {
  test("replies in-thread to the partner, records who sent it, and clears needs-reply", async () => {
    const { tenant, fake, threadId } = await setup();
    await generateDraft(tenant.tenantId, threadId, { userId: tenant.userId }, recorder().complete);

    await sendReply(tenant.tenantId, threadId, tenant.userId, "Hi Jane, $80 works.", fake.factory);

    const state = await withTenant(tenant.tenantId, async (tx) => ({
      thread: (await tx.select({ needsReply: emailThreads.needsReply }).from(emailThreads).where(eq(emailThreads.id, threadId)))[0],
      last: (
        await tx
          .select({ direction: emailMessages.direction, sentByUserId: emailMessages.sentByUserId, bodyText: emailMessages.bodyText })
          .from(emailMessages)
          .where(eq(emailMessages.threadId, threadId))
          .orderBy(desc(emailMessages.sentAt))
          .limit(1)
      )[0],
      draftSent: (await tx.select({ sentAt: drafts.sentAt }).from(drafts))[0]!.sentAt !== null,
    }));
    const headers = fake.mailbox.sent[0]!.split("\r\n\r\n")[0]!.split("\r\n");
    expect({
      state,
      to: headers.find((h) => h.startsWith("To:")),
      inReplyTo: headers.find((h) => h.startsWith("In-Reply-To:")),
    }).toEqual({
      state: {
        thread: { needsReply: false },
        last: { direction: "OUTBOUND", sentByUserId: tenant.userId, bodyText: "Hi Jane, $80 works." },
        draftSent: true,
      },
      to: "To: owner@alpha.com",
      inReplyTo: "In-Reply-To: <m2@mail.test>",
    });
  });
});
