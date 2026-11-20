import { asc, eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { systemDb, withTenant } from "@/db";
import { emailMessages, emailThreads, inboxes, inventorySites, siteContacts, siteThreads, tasks } from "@/db/schema";
import { importThread, syncInbox } from "@/gmail/sync";
import { fakeGmail, msg } from "./fake-gmail";
import { seedTenant } from "./seed";

async function setup() {
  const tenant = await seedTenant();
  const fake = fakeGmail();
  fake.mailbox.deliver(msg("m1", "tracked", 1_000));
  await systemDb.update(inboxes).set({ historyId: fake.mailbox.historyId }).where(eq(inboxes.id, tenant.inboxId));
  await withTenant(tenant.tenantId, (tx) => importThread(tx, fake.gmail, { id: tenant.inboxId, tenantId: tenant.tenantId }, "tracked"));
  return { tenant, fake };
}

const storedMessageIds = (tenant: Awaited<ReturnType<typeof seedTenant>>) =>
  withTenant(tenant.tenantId, async (tx) =>
    (
      await tx
        .select({ id: emailMessages.gmailMessageId })
        .from(emailMessages)
        .innerJoin(emailThreads, eq(emailThreads.id, emailMessages.threadId))
        .orderBy(asc(emailMessages.sentAt))
    ).map((r) => r.id),
  );

const inboxState = async (inboxId: string) =>
  (await systemDb.query.inboxes.findFirst({ where: eq(inboxes.id, inboxId), columns: { historyId: true, syncState: true } }))!;

describe("importThread", () => {
  test("a teammate on our own domain writing in the thread counts as us, not the partner", async () => {
    const tenant = await seedTenant();
    const domain = tenant.inboxEmail.split("@")[1]!;
    const fake = fakeGmail();
    fake.mailbox.deliver(msg("p1", "t", 1_000, { from: "ed@partner.com", to: tenant.inboxEmail, subject: "Link exchange" }));
    fake.mailbox.deliver(msg("p2", "t", 2_000, { from: `Akshay <akshay@${domain.toUpperCase()}>`, to: "ed@partner.com", subject: "Re: Link exchange" }));

    const threadId = await withTenant(tenant.tenantId, (tx) => importThread(tx, fake.gmail, { id: tenant.inboxId, tenantId: tenant.tenantId }, "t"));

    expect(
      await withTenant(tenant.tenantId, async (tx) => ({
        directions: (await tx.select({ d: emailMessages.direction }).from(emailMessages).orderBy(asc(emailMessages.sentAt))).map((r) => r.d),
        thread: (await tx.select({ triagePending: emailThreads.triagePending }).from(emailThreads).where(eq(emailThreads.id, threadId)))[0],
      })),
    ).toEqual({ directions: ["INBOUND", "OUTBOUND"], thread: { triagePending: true } });
  });
});

describe("syncInbox", () => {
  test("stores new messages on tracked threads only, advances historyId, and is idempotent", async () => {
    const { tenant, fake } = await setup();
    fake.mailbox.deliver(msg("m2", "tracked", 2_000));
    fake.mailbox.deliver(msg("x1", "untracked", 3_000));

    await syncInbox(tenant.inboxEmail, fake.factory);
    await syncInbox(tenant.inboxEmail, fake.factory);

    expect({ messages: await storedMessageIds(tenant), inbox: await inboxState(tenant.inboxId) }).toEqual({
      messages: ["m1", "m2"],
      inbox: { historyId: fake.mailbox.historyId, syncState: "ACTIVE" },
    });
  });

  test("a Gmail quota error keeps what was stored and resumes after the last finished history record", async () => {
    const { tenant, fake } = await setup();
    fake.mailbox.deliver(msg("m2", "tracked", 2_000));
    const afterM2 = fake.mailbox.historyId;
    fake.mailbox.deliver(msg("m3", "tracked", 3_000));
    fake.mailbox.quotaLeft = 1;

    await syncInbox(tenant.inboxEmail, fake.factory);
    const paused = { messages: await storedMessageIds(tenant), inbox: await inboxState(tenant.inboxId) };
    fake.mailbox.quotaLeft = Infinity;
    fake.mailbox.threadCalls = 0;
    await syncInbox(tenant.inboxEmail, fake.factory);

    expect({ paused, resumed: await storedMessageIds(tenant), calls: fake.mailbox.threadCalls, inbox: await inboxState(tenant.inboxId) }).toEqual({
      paused: { messages: ["m1", "m2"], inbox: { historyId: afterM2, syncState: "ACTIVE" } },
      resumed: ["m1", "m2", "m3"],
      calls: 1,
      inbox: { historyId: fake.mailbox.historyId, syncState: "ACTIVE" },
    });
  });

  test("a new thread from a known partner contact is imported and attached to that site", async () => {
    const { tenant, fake } = await setup();
    const siteId = await withTenant(tenant.tenantId, async (tx) => {
      const [site] = await tx
        .insert(inventorySites)
        .values({ tenantId: tenant.tenantId, domain: "alpha.com", dr: 1, traffic: 1, region: "US", rawIndustry: "" })
        .returning();
      await tx.insert(siteContacts).values({ tenantId: tenant.tenantId, siteId: site!.id, email: "owner@alpha.com", source: "THREAD" });
      return site!.id;
    });
    fake.mailbox.deliver(msg("n1", "fresh", 2_000, { from: "Owner <Owner@alpha.com>" }));

    await syncInbox(tenant.inboxEmail, fake.factory);

    const linked = await withTenant(tenant.tenantId, (tx) =>
      tx
        .select({ gmailThreadId: emailThreads.gmailThreadId, isPrimary: siteThreads.isPrimary })
        .from(siteThreads)
        .innerJoin(emailThreads, eq(emailThreads.id, siteThreads.threadId))
        .where(eq(siteThreads.siteId, siteId)),
    );
    expect({ messages: await storedMessageIds(tenant), linked }).toEqual({
      messages: ["m1", "n1"],
      linked: [{ gmailThreadId: "fresh", isPrimary: false }],
    });
  });

  test("a new thread whose subject matches the inbox scan is imported and queued for triage; others and warmup mail are not", async () => {
    const { tenant, fake } = await setup();
    fake.mailbox.deliver(msg("k1", "keyword", 2_000, { from: "ed@newsite.com", subject: "Guest post Opportunity" }));
    fake.mailbox.deliver(msg("w1", "warmup", 3_000, { from: "bot@warm.com", subject: "warmup: link exchange" }));
    fake.mailbox.deliver(msg("o1", "other", 4_000, { from: "news@letter.com", subject: "Weekly digest" }));

    await syncInbox(tenant.inboxEmail, fake.factory);

    const queued = await withTenant(tenant.tenantId, (tx) =>
      tx.select({ triagePending: emailThreads.triagePending }).from(emailThreads).where(eq(emailThreads.gmailThreadId, "keyword")),
    );
    expect({ messages: await storedMessageIds(tenant), queued }).toEqual({ messages: ["m1", "k1"], queued: [{ triagePending: true }] });
  });

  test("threads marked not in use stop syncing", async () => {
    const { tenant, fake } = await setup();
    await withTenant(tenant.tenantId, (tx) => tx.update(emailThreads).set({ tracked: false }));
    fake.mailbox.deliver(msg("m2", "tracked", 2_000));

    await syncInbox(tenant.inboxEmail, fake.factory);

    expect(await storedMessageIds(tenant)).toEqual(["m1"]);
  });

  test("expired history re-imports tracked threads and resets historyId", async () => {
    const { tenant, fake } = await setup();
    fake.mailbox.deliver(msg("m2", "tracked", 2_000));
    fake.mailbox.historyExpired = true;

    await syncInbox(tenant.inboxEmail, fake.factory);

    expect({ messages: await storedMessageIds(tenant), inbox: await inboxState(tenant.inboxId) }).toEqual({
      messages: ["m1", "m2"],
      inbox: { historyId: fake.mailbox.historyId, syncState: "ACTIVE" },
    });
  });

  test("revoked Google access marks the inbox AUTH_REVOKED instead of failing", async () => {
    const { tenant, fake } = await setup();
    fake.mailbox.revoked = true;

    await syncInbox(tenant.inboxEmail, fake.factory);

    const raised = await withTenant(tenant.tenantId, (tx) => tx.select({ type: tasks.type, inboxId: tasks.inboxId }).from(tasks));
    expect({ state: (await inboxState(tenant.inboxId)).syncState, raised }).toEqual({
      state: "AUTH_REVOKED",
      raised: [{ type: "INBOX_DISCONNECTED", inboxId: tenant.inboxId }],
    });
  });

  test("unknown inbox address is ignored", async () => {
    await expect(syncInbox("nobody@nowhere.test", fakeGmail().factory)).resolves.toBeNull();
  });
});
