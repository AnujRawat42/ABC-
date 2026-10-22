import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { withTenant } from "@/db";
import { campaigns, clients, emailThreads, inventorySites, placements, siteContacts, siteThreads } from "@/db/schema";
import { importThread, isGmailQuotaError } from "@/gmail/sync";
import { discoverSiteThreads } from "@/inventory/discover";
import type { AskJev } from "@/jev";
import { fakeGmail, msg } from "./fake-gmail";
import { fakeJev } from "./fake-jev";
import { seedTenant } from "./seed";

async function setup(deliver: (f: ReturnType<typeof fakeGmail>, inbox: string) => void) {
  const tenant = await seedTenant();
  const fake = fakeGmail();
  deliver(fake, tenant.inboxEmail);
  const [site] = await withTenant(tenant.tenantId, (tx) =>
    tx
      .insert(inventorySites)
      .values({ tenantId: tenant.tenantId, domain: "alpha.com", dr: 50, traffic: 1, region: "US", rawIndustry: "SaaS" })
      .returning(),
  );
  return { tenant, fake, siteId: site!.id };
}

const result = (tenant: Awaited<ReturnType<typeof seedTenant>>, siteId: string) =>
  withTenant(tenant.tenantId, async (tx) => ({
    site: (
      await tx
        .select({ discoveryState: inventorySites.discoveryState, threadNeedsReview: inventorySites.threadNeedsReview })
        .from(inventorySites)
        .where(eq(inventorySites.id, siteId))
    )[0],
    threads: (
      await tx
        .select({ gmailThreadId: emailThreads.gmailThreadId, isPrimary: siteThreads.isPrimary })
        .from(siteThreads)
        .innerJoin(emailThreads, eq(emailThreads.id, siteThreads.threadId))
        .where(eq(siteThreads.siteId, siteId))
        .orderBy(emailThreads.gmailThreadId)
    ),
    contacts: (await tx.select({ email: siteContacts.email }).from(siteContacts).where(eq(siteContacts.siteId, siteId)).orderBy(siteContacts.email)).map((c) => c.email),
  }));

const pickSubject = (word: string, confidence: number) =>
  fakeJev((_, state) => {
    const threads = (state as { threads: { id: string; subject: string }[] }).threads;
    return { choice: threads.find((t) => t.subject.includes(word))!.id, confidence };
  });

const noJev = (() => {
  throw new Error("Jev should not be called");
}) as unknown as AskJev;

describe("discoverSiteThreads", () => {
  test("links every matching thread, lets Jev pick the primary, and collects partner contacts", async () => {
    const { tenant, fake, siteId } = await setup((f, inbox) => {
      f.mailbox.deliver(msg("m1", "deal", 1_000, { from: "owner@alpha.com", to: inbox, subject: "Link exchange alpha.com" }));
      f.mailbox.deliver(msg("m2", "deal", 2_000, { from: inbox, to: "owner@alpha.com, editor@gmail.com", subject: "Re: Link exchange alpha.com" }));
      f.mailbox.deliver(msg("m3", "news", 3_000, { from: "digest@news.test", to: inbox, subject: "Weekly digest", body: "alpha.com was featured" }));
      f.mailbox.deliver(msg("m4", "other", 4_000, { from: "x@beta.io", to: inbox, subject: "unrelated" }));
    });

    await discoverSiteThreads(tenant.tenantId, siteId, fake.factory, pickSubject("Link exchange", 0.95));

    expect(await result(tenant, siteId)).toEqual({
      site: { discoveryState: "DONE", threadNeedsReview: false },
      threads: [
        { gmailThreadId: "deal", isPrimary: true },
        { gmailThreadId: "news", isPrimary: false },
      ],
      contacts: ["editor@gmail.com", "owner@alpha.com"],
    });
  });

  test("a thread where only we mention the domain (we offered it) is not linked", async () => {
    const { tenant, fake, siteId } = await setup((f, inbox) => {
      f.mailbox.deliver(msg("m1", "offer", 1_000, { from: inbox, to: "ed@beta.io", subject: "Request for Beta", body: "We can offer alpha.com", labels: ["SENT"] }));
      f.mailbox.deliver(msg("m2", "offer", 2_000, { from: "ed@beta.io", to: inbox, subject: "Re: Request for Beta", body: "Sounds good.\n\nOn Mon we wrote:\n> We can offer alpha.com" }));
      f.mailbox.deliver(msg("m3", "deal", 3_000, { from: "owner@alpha.com", to: inbox, subject: "alpha.com swap" }));
    });

    await discoverSiteThreads(tenant.tenantId, siteId, fake.factory, noJev);

    expect((await result(tenant, siteId)).threads).toEqual([{ gmailThreadId: "deal", isPrimary: true }]);
  });

  test("a single matching thread becomes primary without asking Jev", async () => {
    const { tenant, fake, siteId } = await setup((f, inbox) => {
      f.mailbox.deliver(msg("m1", "deal", 1_000, { from: "owner@alpha.com", to: inbox, subject: "alpha.com swap" }));
    });

    await discoverSiteThreads(tenant.tenantId, siteId, fake.factory, noJev);

    expect(await result(tenant, siteId)).toEqual({
      site: { discoveryState: "DONE", threadNeedsReview: false },
      threads: [{ gmailThreadId: "deal", isPrimary: true }],
      contacts: ["owner@alpha.com"],
    });
  });

  test("an unsure Jev pick is kept but flagged for review", async () => {
    const { tenant, fake, siteId } = await setup((f, inbox) => {
      f.mailbox.deliver(msg("m1", "a", 1_000, { from: "owner@alpha.com", to: inbox, subject: "alpha.com first" }));
      f.mailbox.deliver(msg("m2", "b", 2_000, { from: "owner@alpha.com", to: inbox, subject: "alpha.com second" }));
    });

    await discoverSiteThreads(tenant.tenantId, siteId, fake.factory, pickSubject("second", 0.6));

    expect(await result(tenant, siteId)).toMatchObject({
      site: { discoveryState: "DONE", threadNeedsReview: true },
      threads: [
        { gmailThreadId: "a", isPrimary: false },
        { gmailThreadId: "b", isPrimary: true },
      ],
    });
  });

  test("no matching threads: done, nothing linked", async () => {
    const { tenant, fake, siteId } = await setup(() => {});

    await discoverSiteThreads(tenant.tenantId, siteId, fake.factory, noJev);

    expect(await result(tenant, siteId)).toEqual({
      site: { discoveryState: "DONE", threadNeedsReview: false },
      threads: [],
      contacts: [],
    });
  });

  test("threads already imported (by an inbox scan) are linked without fetching them again; a quota error keeps progress", async () => {
    const { tenant, fake, siteId } = await setup((f, inbox) => {
      f.mailbox.deliver(msg("m1", "scanned", 1_000, { from: "owner@alpha.com", to: inbox, subject: "Backlink alpha.com" }));
      f.mailbox.deliver(msg("m2", "second", 2_000, { from: "ed@alpha.com", to: inbox, subject: "alpha.com again" }));
      f.mailbox.deliver(msg("m3", "third", 3_000, { from: "ed@alpha.com", to: inbox, subject: "alpha.com third" }));
    });
    await withTenant(tenant.tenantId, (tx) => importThread(tx, fake.gmail, { id: tenant.inboxId, tenantId: tenant.tenantId }, "scanned"));
    fake.mailbox.threadCalls = 0;
    fake.mailbox.quotaLeft = 2; // the search and one new thread

    const error = await discoverSiteThreads(tenant.tenantId, siteId, fake.factory, noJev).catch((e: unknown) => e);
    const paused = await result(tenant, siteId);
    fake.mailbox.quotaLeft = Infinity;
    fake.mailbox.threadCalls = 0;
    await discoverSiteThreads(tenant.tenantId, siteId, fake.factory, pickSubject("third", 0.95));

    expect({
      quotaError: isGmailQuotaError(error),
      paused: { state: paused.site!.discoveryState, threads: paused.threads.map((t) => t.gmailThreadId) },
      done: (await result(tenant, siteId)).site!.discoveryState,
      resumedCalls: fake.mailbox.threadCalls,
    }).toEqual({
      quotaError: true,
      paused: { state: "PENDING", threads: ["scanned", "second"] },
      done: "DONE",
      resumedCalls: 2, // the search and the one thread not fetched yet
    });
  });

  test("a campaign placement added before the domain had a thread gets the primary thread once discovery finds it", async () => {
    const { tenant, fake, siteId } = await setup((f, inbox) => {
      f.mailbox.deliver(msg("m1", "deal", 1_000, { from: "owner@alpha.com", to: inbox, subject: "Link exchange alpha.com" }));
    });
    const placementId = await withTenant(tenant.tenantId, async (tx) => {
      const [client] = await tx.insert(clients).values({ tenantId: tenant.tenantId, name: "C", website: "https://c.test", niche: "AI" }).returning();
      const [campaign] = await tx
        .insert(campaigns)
        .values({ tenantId: tenant.tenantId, clientId: client!.id, name: "C", anchorText: "a", backlinkUrl: "https://c.test" })
        .returning();
      const [p] = await tx
        .insert(placements)
        .values({ tenantId: tenant.tenantId, campaignId: campaign!.id, siteId, outreachType: "SWAP_OFFER", anchorText: "a", backlinkUrl: "https://c.test" })
        .returning();
      return p!.id;
    });

    await discoverSiteThreads(tenant.tenantId, siteId, fake.factory, noJev);

    const threadOf = await withTenant(tenant.tenantId, async (tx) => {
      const [p] = await tx.select({ threadId: placements.threadId }).from(placements).where(eq(placements.id, placementId));
      const [t] = await tx.select({ g: emailThreads.gmailThreadId }).from(emailThreads).where(eq(emailThreads.id, p!.threadId!));
      return t?.g;
    });
    expect(threadOf).toBe("deal");
  });
});
