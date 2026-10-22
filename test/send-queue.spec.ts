import { randomUUID } from "node:crypto";
import { eq, isNotNull } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { systemDb, withTenant } from "@/db";
import { drafts, emailMessages, emailThreads, inboxes } from "@/db/schema";
import { approveDraft, sendQueuedDrafts } from "@/drafts/draft";
import { fakeGmail, msg } from "./fake-gmail";
import { seedTenant } from "./seed";

async function setup() {
  const tenant = await seedTenant();
  const [second] = await systemDb
    .insert(inboxes)
    .values({ tenantId: tenant.tenantId, emailAddress: `second-${randomUUID()}@agency.test`, refreshTokenEnc: Buffer.from("x") })
    .returning();
  const fake = fakeGmail();
  const draftOn = async (inboxId: string, gmailThreadId: string) =>
    withTenant(tenant.tenantId, async (tx) => {
      const [t] = await tx
        .insert(emailThreads)
        .values({ tenantId: tenant.tenantId, inboxId, gmailThreadId, subject: gmailThreadId, lastMessageAt: new Date() })
        .returning();
      await tx.insert(emailMessages).values({
        tenantId: tenant.tenantId,
        threadId: t!.id,
        gmailMessageId: `in-${gmailThreadId}`,
        direction: "INBOUND",
        fromEmail: `partner@${gmailThreadId}.test`,
        toEmails: [],
        subject: gmailThreadId,
        sentAt: new Date(),
        bodyText: "hi",
      });
      const [d] = await tx.insert(drafts).values({ tenantId: tenant.tenantId, threadId: t!.id, body: "draft", model: "m", createdById: null }).returning();
      return d!.id;
    });
  return { tenant, fake, second: second!.id, draftOn };
}

const sentBodies = (tenantId: Parameters<typeof withTenant>[0]) =>
  withTenant(tenantId, async (tx) =>
    (await tx.select({ body: drafts.body }).from(drafts).where(isNotNull(drafts.sentAt))).map((d) => d.body).sort(),
  );

describe("send queue", () => {
  test("approving stores the edit and queues the draft without sending it", async () => {
    const { tenant, fake, draftOn } = await setup();
    const id = await draftOn(tenant.inboxId, `a-${randomUUID()}`);

    await approveDraft(tenant.tenantId, id, tenant.userId, "edited");

    const [d] = await withTenant(tenant.tenantId, (tx) => tx.select().from(drafts).where(eq(drafts.id, id)));
    expect({ body: d!.body, queued: d!.queuedAt !== null, by: d!.queuedById, sent: d!.sentAt, gmail: fake.mailbox.sent }).toEqual({
      body: "edited",
      queued: true,
      by: tenant.userId,
      sent: null,
      gmail: [],
    });
  });

  test("sends at most one queued draft per inbox per run, oldest first, as the approver", async () => {
    const { tenant, fake, second, draftOn } = await setup();
    const a1 = await draftOn(tenant.inboxId, `a1-${randomUUID()}`);
    const a2 = await draftOn(tenant.inboxId, `a2-${randomUUID()}`);
    const b1 = await draftOn(second, `b1-${randomUUID()}`);
    const notApproved = await draftOn(second, `b2-${randomUUID()}`);
    await approveDraft(tenant.tenantId, a1, tenant.userId, "a1");
    await approveDraft(tenant.tenantId, a2, tenant.userId, "a2");
    await approveDraft(tenant.tenantId, b1, tenant.userId, "b1");

    await sendQueuedDrafts(fake.factory);
    const afterFirst = await sentBodies(tenant.tenantId);
    await sendQueuedDrafts(fake.factory);
    const afterSecond = await sentBodies(tenant.tenantId);

    const senders = await withTenant(tenant.tenantId, async (tx) =>
      [...new Set((await tx.select({ by: emailMessages.sentByUserId }).from(emailMessages).where(eq(emailMessages.direction, "OUTBOUND"))).map((m) => m.by))],
    );
    const [untouched] = await withTenant(tenant.tenantId, (tx) => tx.select({ sentAt: drafts.sentAt }).from(drafts).where(eq(drafts.id, notApproved)));
    expect({ afterFirst, afterSecond, senders, untouched: untouched!.sentAt }).toEqual({
      afterFirst: ["a1", "b1"],
      afterSecond: ["a1", "a2", "b1"],
      senders: [tenant.userId],
      untouched: null,
    });
  });

  test("a failed send goes back to review instead of blocking the inbox", async () => {
    const { tenant, fake, draftOn } = await setup();
    const id = await draftOn(tenant.inboxId, `f-${randomUUID()}`);
    await approveDraft(tenant.tenantId, id, tenant.userId, "f");
    fake.mailbox.revoked = true;

    await sendQueuedDrafts(fake.factory);

    const [d] = await withTenant(tenant.tenantId, (tx) => tx.select({ queuedAt: drafts.queuedAt, sentAt: drafts.sentAt }).from(drafts).where(eq(drafts.id, id)));
    expect(d).toEqual({ queuedAt: null, sentAt: null });
  });
});
