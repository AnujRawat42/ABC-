import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { systemDb, withTenant } from "@/db";
import { emailThreads, inboxes, inventorySites, partnerRequests, siteContacts, siteThreads, tasks } from "@/db/schema";
import { importThread, syncInbox } from "@/gmail/sync";
import { triagePendingThreads } from "@/triage/triage";
import { fakeGmail, msg } from "./fake-gmail";
import { fakeJev } from "./fake-jev";
import { seedTenant } from "./seed";

async function setup(deliver: (f: ReturnType<typeof fakeGmail>, inbox: string) => void) {
  const tenant = await seedTenant();
  const fake = fakeGmail();
  deliver(fake, tenant.inboxEmail);
  await systemDb.update(inboxes).set({ historyId: fake.mailbox.historyId }).where(eq(inboxes.id, tenant.inboxId));
  const threadId = await withTenant(tenant.tenantId, (tx) =>
    importThread(tx, fake.gmail, { id: tenant.inboxId, tenantId: tenant.tenantId }, "t"),
  );
  return { tenant, fake, threadId };
}

const threadState = (tenantId: Awaited<ReturnType<typeof seedTenant>>["tenantId"], id: string) =>
  withTenant(tenantId, async (tx) => {
    const [t] = await tx
      .select({
        triagePending: emailThreads.triagePending,
        needsReply: emailThreads.needsReply,
        jevIntent: emailThreads.jevIntent,
        jevAnswers: emailThreads.jevAnswers,
      })
      .from(emailThreads)
      .where(eq(emailThreads.id, id));
    return t!;
  });

describe("triagePendingThreads", () => {
  test("Jev sees only the new text of the partner's message, and picks from regex-found candidates", async () => {
    const { tenant, threadId } = await setup((f, inbox) => {
      f.mailbox.deliver(msg("m1", "t", 1_000, { from: inbox, to: "owner@alpha.com", body: "Can we place a link?", labels: ["SENT"] }));
      f.mailbox.deliver(
        msg("m2", "t", 2_000, {
          from: "owner@alpha.com",
          to: inbox,
          body: "Our fee is $80, see https://alpha.com/rates\n\nOn Mon Ann wrote:\n> Would $50 work? https://old.example",
        }),
      );
    });
    let seenState: unknown;
    const jev = fakeJev((_, state, key) => {
      seenState = state;
      if (key === "intent") return { choice: "price_negotiation", confidence: 0.95 };
      if (key === "price_ask") return { choice: "$80", confidence: 0.97 };
      if (key === "live_url") return { choice: "none", confidence: 0.9 };
      if (key === "needs_reply") return { noul: 0.92 };
      return { noul: key === "wants_cash" ? 0.9 : 0.1 };
    });

    const evaluated = await triagePendingThreads(tenant.tenantId, jev);

    expect({ evaluated, seenState, thread: await threadState(tenant.tenantId, threadId) }).toEqual({
      evaluated: 1,
      seenState: {
        conversation: [
          { from: "us", text: "Can we place a link?" },
          { from: "partner", text: "Our fee is $80, see https://alpha.com/rates" },
        ],
        latest_partner_message: "Our fee is $80, see https://alpha.com/rates",
        price_options: ["$80"],
        url_options: ["https://alpha.com/rates"],
        domain_options: ["alpha.com"],
      },
      thread: {
        triagePending: false,
        needsReply: true,
        jevIntent: "price_negotiation",
        jevAnswers: expect.objectContaining({ price_ask: expect.objectContaining({ choice: "$80" }) }),
      },
    });
  });

  test("out-of-office or unrelated mail never counts as needing a reply", async () => {
    const { tenant, threadId } = await setup((f, inbox) => {
      f.mailbox.deliver(msg("m1", "t", 1_000, { from: "owner@alpha.com", to: inbox, body: "I am away until Monday." }));
    });
    const jev = fakeJev((_, __, key) => (key === "intent" ? { choice: "out_of_office", confidence: 0.9 } : { noul: 0.8 }));

    await triagePendingThreads(tenant.tenantId, jev);

    expect(await threadState(tenant.tenantId, threadId)).toMatchObject({ triagePending: false, needsReply: false });
  });

  test("Jev is asked about several threads at once, and every thread is saved", async () => {
    const { tenant, fake } = await setup((f, inbox) => {
      for (const t of ["t", "t2", "t3"]) f.mailbox.deliver(msg(`m-${t}`, t, 1_000, { from: `owner@${t}.com`, to: inbox, body: "Any update?" }));
    });
    const ids = await withTenant(tenant.tenantId, async (tx) => [
      ...(await tx.select({ id: emailThreads.id }).from(emailThreads)).map((t) => t.id),
      await importThread(tx, fake.gmail, { id: tenant.inboxId, tenantId: tenant.tenantId }, "t2"),
      await importThread(tx, fake.gmail, { id: tenant.inboxId, tenantId: tenant.tenantId }, "t3"),
    ]);
    const answer = fakeJev((_, __, key) => (key === "intent" ? { choice: "other", confidence: 0.9 } : { noul: 0.8 }));
    let inFlight = 0;
    let peak = 0;
    const jev: typeof answer = async (state, questions) => {
      peak = Math.max(peak, ++inFlight);
      await new Promise((r) => setTimeout(r, 20));
      inFlight--;
      return answer(state, questions);
    };

    const evaluated = await triagePendingThreads(tenant.tenantId, jev);

    const saved = await Promise.all(ids.map((id) => threadState(tenant.tenantId, id)));
    expect({ evaluated, peak, saved: saved.map((t) => [t.triagePending, t.jevIntent]) }).toEqual({
      evaluated: 3,
      peak: 3,
      saved: [[false, "other"], [false, "other"], [false, "other"]],
    });
  });

  test("a partner who replied before a later bounce is read by Jev, without the bounce", async () => {
    const { tenant, threadId } = await setup((f, inbox) => {
      f.mailbox.deliver(msg("m1", "t", 1_000, { from: inbox, to: "ed@alpha.com", body: "Link exchange?", labels: ["SENT"] }));
      f.mailbox.deliver(msg("m2", "t", 2_000, { from: "ed@alpha.com", to: inbox, body: "Yes, which sites do you have?" }));
      f.mailbox.deliver(msg("m3", "t", 3_000, { from: inbox, to: "ed@alpha.com", body: "Here they are", labels: ["SENT"] }));
      f.mailbox.deliver(msg("m4", "t", 4_000, { from: "mailer-daemon@googlemail.com", to: inbox, subject: "Delivery Status Notification (Failure)", body: "Address not found" }));
    });
    let seen: unknown;
    const jev = fakeJev((_, state, key) => ((seen = (state as { conversation: unknown }).conversation), key === "intent" ? { choice: "asks_what_we_offer", confidence: 0.95 } : { noul: 0.9 }));

    await triagePendingThreads(tenant.tenantId, jev);

    expect({ seen, thread: await threadState(tenant.tenantId, threadId) }).toMatchObject({
      seen: [
        { from: "us", text: "Link exchange?" },
        { from: "partner", text: "Yes, which sites do you have?" },
        { from: "us", text: "Here they are" },
      ],
      thread: { triagePending: false, needsReply: false, jevIntent: "asks_what_we_offer" },
    });
  });

  test("a bounce is filed as bounced without asking Jev", async () => {
    const { tenant, threadId } = await setup((f, inbox) => {
      f.mailbox.deliver(msg("m1", "t", 1_000, { from: inbox, to: "ed@alpha.com", body: "Link exchange?", labels: ["SENT"] }));
      f.mailbox.deliver(msg("m2", "t", 2_000, { from: "mailer-daemon@googlemail.com", to: inbox, subject: "Delivery Status Notification (Failure)", body: "Address not found" }));
    });
    let asked = false;

    await triagePendingThreads(tenant.tenantId, fakeJev(() => ((asked = true), { noul: 1 })));

    expect({ asked, thread: await threadState(tenant.tenantId, threadId) }).toMatchObject({
      asked: false,
      thread: { triagePending: false, needsReply: false, jevIntent: "bounced" },
    });
  });

  test("a partner who agreed once stays confirmed after later questions", async () => {
    const { tenant, fake, threadId } = await setup((f, inbox) => {
      f.mailbox.deliver(msg("m1", "t", 1_000, { from: "ed@alpha.com", to: inbox, body: "Yes, happy to do an ABC exchange." }));
    });
    const confirmedAt = async () =>
      (await withTenant(tenant.tenantId, (tx) => tx.select({ at: emailThreads.partnerConfirmedAt }).from(emailThreads).where(eq(emailThreads.id, threadId))))[0]!.at;
    await triagePendingThreads(tenant.tenantId, fakeJev((_, __, key) => (key === "intent" ? { choice: "confirmed_partner", confidence: 0.95 } : key === "ever_agreed" ? { noul: 0.95 } : { noul: 0.1 })));
    const first = await confirmedAt();
    fake.mailbox.deliver(msg("m2", "t", 2_000, { from: "ed@alpha.com", to: tenant.inboxEmail, body: "Which sites do you have?" }));
    await syncInbox(tenant.inboxEmail, fake.factory);

    await triagePendingThreads(tenant.tenantId, fakeJev((_, __, key) => (key === "intent" ? { choice: "asks_what_we_offer", confidence: 0.95 } : { noul: 0.1 })));

    expect({ first: first instanceof Date, later: await confirmedAt() }).toEqual({ first: true, later: first });
  });

  test("a thread the partner wrote in is triaged once even when we wrote last", async () => {
    const { tenant, threadId } = await setup((f, inbox) => {
      f.mailbox.deliver(msg("m1", "t", 1_000, { from: "ed@alpha.com", to: inbox, body: "Which sites do you have?" }));
      f.mailbox.deliver(msg("m2", "t", 2_000, { from: inbox, to: "ed@alpha.com", body: "Sending them shortly." }));
    });
    await triagePendingThreads(tenant.tenantId, fakeJev((_, __, key) => (key === "intent" ? { choice: "asks_what_we_offer", confidence: 0.9 } : { noul: 0.9 })));

    expect(await threadState(tenant.tenantId, threadId)).toMatchObject({ triagePending: false, needsReply: false, jevIntent: "asks_what_we_offer" });
  });

  test.each(["price_negotiation", "asks_what_we_offer"])("a %s reply makes a partner even when Jev doubts ever_agreed", async (intent) => {
    const { tenant, threadId } = await setup((f, inbox) => {
      f.mailbox.deliver(msg("m1", "t", 1_000, { from: "ed@alpha.com", to: inbox, body: "Any update? Waiting for your sites." }));
    });
    await triagePendingThreads(tenant.tenantId, fakeJev((_, __, key) => (key === "intent" ? { choice: intent, confidence: 0.8 } : { noul: 0.1 })));

    const [t] = await withTenant(tenant.tenantId, (tx) => tx.select({ at: emailThreads.partnerConfirmedAt }).from(emailThreads).where(eq(emailThreads.id, threadId)));
    expect(t!.at).toBeInstanceOf(Date);
  });

  test("our own reply, even sent from native Gmail, clears needs-reply", async () => {
    const { tenant, fake, threadId } = await setup((f, inbox) => {
      f.mailbox.deliver(msg("m1", "t", 1_000, { from: "owner@alpha.com", to: inbox, body: "Price?" }));
    });
    await triagePendingThreads(tenant.tenantId, fakeJev((_, __, key) => (key === "intent" ? { choice: "other", confidence: 0.9 } : { noul: 0.9 })));
    fake.mailbox.deliver(msg("m2", "t", 2_000, { from: tenant.inboxEmail, to: "owner@alpha.com", labels: ["SENT"] }));

    await syncInbox(tenant.inboxEmail, fake.factory);

    expect(await threadState(tenant.tenantId, threadId)).toMatchObject({ triagePending: false, needsReply: false });
  });

  describe("partner domains found in the inbox", () => {
    // We pitched, the partner replied, we wrote last (as after an inbox scan).
    const pitched = (reply: string) => (f: ReturnType<typeof fakeGmail>, inbox: string) => {
      f.mailbox.deliver(msg("m1", "t", 1_000, { from: inbox, to: "ed@alpha.com", body: "Link exchange?", labels: ["SENT"] }));
      f.mailbox.deliver(msg("m2", "t", 2_000, { from: "ed@alpha.com", to: inbox, body: reply }));
      f.mailbox.deliver(msg("m3", "t", 3_000, { from: inbox, to: "ed@alpha.com", body: "Great", labels: ["SENT"] }));
    };
    const jevSays = (intent: string, confidence: number, domain = "alpha.com") =>
      fakeJev((_, __, key) =>
        key === "intent" ? { choice: intent, confidence } : key === "partner_domain" ? { choice: domain, confidence: 0.95 } : { noul: 0.9 },
      );
    const sitesOf = (tenantId: Awaited<ReturnType<typeof seedTenant>>["tenantId"]) =>
      withTenant(tenantId, (tx) =>
        tx
          .select({ domain: inventorySites.domain, dr: inventorySites.dr, status: inventorySites.status, review: inventorySites.threadNeedsReview, threadId: siteThreads.threadId })
          .from(inventorySites)
          .leftJoin(siteThreads, eq(siteThreads.siteId, inventorySites.id)),
      );
    const queue = (tenantId: Awaited<ReturnType<typeof seedTenant>>["tenantId"], id: string) =>
      withTenant(tenantId, (tx) => tx.update(emailThreads).set({ triagePending: true }).where(eq(emailThreads.id, id)));

    test("an interested reply adds the partner's domain to inventory without metrics; its thread is primary, no Gmail discovery needed", async () => {
      const { tenant, threadId } = await setup(pitched("Sure, send your sites over. Ours is https://www.alpha.com"));
      await queue(tenant.tenantId, threadId);

      await triagePendingThreads(tenant.tenantId, jevSays("asks_what_we_offer", 0.95));

      const site = await withTenant(tenant.tenantId, async (tx) => ({
        discovery: (await tx.select({ s: inventorySites.discoveryState }).from(inventorySites))[0]?.s,
        primary: (await tx.select({ p: siteThreads.isPrimary }).from(siteThreads))[0]?.p,
        contacts: (await tx.select({ email: siteContacts.email, source: siteContacts.source }).from(siteContacts)),
      }));
      expect({ sites: await sitesOf(tenant.tenantId), site, thread: await threadState(tenant.tenantId, threadId) }).toMatchObject({
        sites: [{ domain: "alpha.com", dr: null, status: "PARTNER", review: false, threadId }],
        site: { discovery: "DONE", primary: true, contacts: [{ email: "ed@alpha.com", source: "THREAD" }] },
        thread: { needsReply: false },
      });
    });

    test("a decline adds nothing; an unsure interested reply is flagged for review", async () => {
      const declined = await setup(pitched("No thanks, not interested."));
      await queue(declined.tenant.tenantId, declined.threadId);
      await triagePendingThreads(declined.tenant.tenantId, jevSays("declined", 0.95));

      const unsure = await setup(pitched("Maybe, what do you have?"));
      await queue(unsure.tenant.tenantId, unsure.threadId);
      await triagePendingThreads(unsure.tenant.tenantId, jevSays("asks_what_we_offer", 0.7));

      expect({ declined: await sitesOf(declined.tenant.tenantId), unsure: await sitesOf(unsure.tenant.tenantId) }).toMatchObject({
        declined: [],
        unsure: [{ domain: "alpha.com", review: true }],
      });
    });

    test("on a thread we started, the subject's brand picks the partner's domain; sites we offered are never candidates", async () => {
      const { tenant, threadId } = await setup((f, inbox) => {
        const subject = "Potential Collaboration Request for Alpha!";
        f.mailbox.deliver(msg("m1", "t", 1_000, { from: inbox, to: "ed@alpha.com", subject, body: "We offer meetedgar.com and mailercloud.com", labels: ["SENT"] }));
        f.mailbox.deliver(msg("m2", "t", 2_000, { from: "ed@alpha.com", to: inbox, subject, body: "Sure, https://meetedgar.com works. Which page?" }));
      });
      await withTenant(tenant.tenantId, async (tx) => {
        const [offered] = await tx.insert(inventorySites).values({ tenantId: tenant.tenantId, domain: "meetedgar.com" }).returning();
        await tx.insert(siteThreads).values({ tenantId: tenant.tenantId, siteId: offered!.id, threadId });
      });
      let domainOptions: unknown;
      const jev = fakeJev((_, state, key) => {
        domainOptions = (state as { domain_options: unknown }).domain_options;
        if (key === "partner_domain") throw new Error("the subject already named the partner");
        return key === "intent" ? { choice: "asks_what_we_offer", confidence: 0.95 } : { noul: 0.9 };
      });

      await triagePendingThreads(tenant.tenantId, jev);

      expect({ domainOptions, sites: (await sitesOf(tenant.tenantId)).filter((s) => s.domain === "alpha.com") }).toMatchObject({
        domainOptions: ["alpha.com"],
        sites: [{ domain: "alpha.com", review: false, threadId }],
      });
    });

    test("a partner whose latest reply is 'other' still brings their domain into inventory", async () => {
      const { tenant, threadId } = await setup(pitched("Payment received, thanks! https://alpha.com"));
      await queue(tenant.tenantId, threadId);

      await triagePendingThreads(tenant.tenantId, jevSays("other", 0.95));

      expect(await sitesOf(tenant.tenantId)).toMatchObject([{ domain: "alpha.com", threadId }]);
    });

    test("a partner who started the thread: the subject is theirs, so Jev picks among the candidates", async () => {
      const { tenant } = await setup((f, inbox) => {
        f.mailbox.deliver(msg("m1", "t", 1_000, { from: "ed@alpha.com", to: inbox, subject: "Backlink Opportunity for Beta", body: "We sell links on https://alpha.com" }));
      });
      const asked: string[] = [];
      await triagePendingThreads(
        tenant.tenantId,
        fakeJev((_, __, key) => {
          asked.push(key);
          return key === "intent" ? { choice: "confirmed_partner", confidence: 0.95 } : key === "partner_domain" ? { choice: "alpha.com", confidence: 0.95 } : { noul: 0.9 };
        }),
      );

      expect({ askedDomain: asked.includes("partner_domain"), sites: await sitesOf(tenant.tenantId) }).toMatchObject({ askedDomain: true, sites: [{ domain: "alpha.com" }] });
    });

    test("a domain already in inventory just gets the thread attached", async () => {
      const { tenant, threadId } = await setup(pitched("Happy to swap."));
      await withTenant(tenant.tenantId, (tx) =>
        tx.insert(inventorySites).values({ tenantId: tenant.tenantId, domain: "alpha.com", dr: 50, traffic: 1000, region: "US", rawIndustry: "Tech" }),
      );
      await queue(tenant.tenantId, threadId);

      await triagePendingThreads(tenant.tenantId, jevSays("confirmed_partner", 0.95));

      expect(await sitesOf(tenant.tenantId)).toMatchObject([{ domain: "alpha.com", dr: 50, threadId }]);
    });
  });

  test("their link request opens one In flight request; a favour Jev reads becomes a suggestion for a human", async () => {
    const { tenant, threadId } = await setup((f, inbox) => {
      f.mailbox.deliver(msg("m1", "t", 1_000, { from: "ed@alpha.com", to: inbox, body: "Could you add our link on one of your sites? We'll owe you one." }));
    });
    await withTenant(tenant.tenantId, async (tx) => {
      const [site] = await tx.insert(inventorySites).values({ tenantId: tenant.tenantId, domain: "alpha.com" }).returning();
      await tx.insert(siteThreads).values({ tenantId: tenant.tenantId, siteId: site!.id, threadId, isPrimary: true });
    });
    const jev = fakeJev((_, __, key) =>
      key === "intent" ? { choice: "their_link_request", confidence: 0.95 } : key === "favour_event" ? { choice: "they_owe_us", confidence: 0.8 } : { noul: 0.9 },
    );

    await triagePendingThreads(tenant.tenantId, jev);
    await withTenant(tenant.tenantId, (tx) => tx.update(emailThreads).set({ triagePending: true }).where(eq(emailThreads.id, threadId)));
    await triagePendingThreads(tenant.tenantId, jev);

    const state = await withTenant(tenant.tenantId, async (tx) => ({
      requests: await tx.select({ stage: partnerRequests.stage, threadId: partnerRequests.threadId }).from(partnerRequests),
      tasks: await tx.select({ type: tasks.type, payload: tasks.payload }).from(tasks),
    }));
    expect(state).toEqual({
      requests: [{ stage: "ASKED", threadId }],
      tasks: [{ type: "FAVOR_SUGGESTED", payload: { delta: 1, confidence: 0.8 } }],
    });
  });

  test("triage never asks or sets who sells: the uploaded paid list decides (SPEC §21.2)", async () => {
    const { tenant, threadId } = await setup((f, inbox) => {
      f.mailbox.deliver(msg("m1", "t", 1_000, { from: "ed@alpha.com", to: inbox, body: "We only do paid insertions, $80 per link." }));
    });
    const siteId = await withTenant(tenant.tenantId, async (tx) => {
      const [site] = await tx.insert(inventorySites).values({ tenantId: tenant.tenantId, domain: "alpha.com" }).returning();
      await tx.insert(siteThreads).values({ tenantId: tenant.tenantId, siteId: site!.id, threadId, isPrimary: true });
      return site!.id;
    });
    const asked: string[] = [];
    const jev = fakeJev((_, __, key) => {
      asked.push(key);
      if (key === "intent") return { choice: "price_negotiation", confidence: 0.95 };
      if (key === "price_ask") return { choice: "$80", confidence: 0.97 };
      return { noul: 0.9 };
    });

    await triagePendingThreads(tenant.tenantId, jev);
    const [site] = await withTenant(tenant.tenantId, (tx) =>
      tx.select({ insertionPolicy: inventorySites.insertionPolicy, insertionFee: inventorySites.insertionFee, policySource: inventorySites.policySource }).from(inventorySites).where(eq(inventorySites.id, siteId)),
    );

    expect({ site, askedPolicy: asked.includes("insertion_policy") }).toEqual({
      site: { insertionPolicy: "UNKNOWN", insertionFee: null, policySource: null },
      askedPolicy: false,
    });
  });
});

