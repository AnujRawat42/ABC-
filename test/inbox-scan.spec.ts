import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { systemDb, withTenant } from "@/db";
import { emailThreads, inboxes } from "@/db/schema";
import { scanInboxPage } from "@/gmail/scan";
import { GmailQuotaPause, isGmailQuotaError } from "@/gmail/sync";
import { fakeGmail, msg } from "./fake-gmail";
import { seedTenant } from "./seed";

describe("scanInboxPage", () => {
  test("imports only threads whose subject looks like link work (never warmups), page by page, and queues those the partner wrote in", async () => {
    const tenant = await seedTenant();
    await systemDb.update(inboxes).set({ scanState: "PENDING" }).where(eq(inboxes.id, tenant.inboxId));
    const fake = fakeGmail();
    const inbox = tenant.inboxEmail;
    fake.mailbox.deliver(msg("a1", "a", 1_000, { from: inbox, to: "ed@alpha.com", subject: "Link Exchange opportunity", labels: ["SENT"] }));
    fake.mailbox.deliver(msg("a2", "a", 2_000, { from: "ed@alpha.com", to: inbox, subject: "Re: Link Exchange opportunity" }));
    fake.mailbox.deliver(msg("a3", "a", 3_000, { from: inbox, to: "ed@alpha.com", subject: "Re: Link Exchange opportunity", labels: ["SENT"] }));
    fake.mailbox.deliver(msg("b1", "b", 1_000, { from: inbox, to: "x@beta.com", subject: "Guest post placement", labels: ["SENT"] }));
    fake.mailbox.deliver(msg("c1", "c", 1_000, { from: "news@shop.com", to: inbox, subject: "Your weekly deals" }));
    fake.mailbox.deliver(msg("d1", "d", 1_000, { from: "y@delta.com", to: inbox, subject: "Backlink collaboration" }));
    fake.mailbox.deliver(msg("e1", "e", 1_000, { from: "w@warm.com", to: inbox, subject: "New opportunity | blue-police warmup" }));

    const state = () =>
      withTenant(tenant.tenantId, async (tx) => ({
        inbox: (await tx.select({ scanState: inboxes.scanState }).from(inboxes))[0],
        threads: (
          await tx.select({ gmailThreadId: emailThreads.gmailThreadId, triagePending: emailThreads.triagePending }).from(emailThreads)
        ).sort((x, y) => x.gmailThreadId.localeCompare(y.gmailThreadId)),
      }));

    await scanInboxPage(tenant.tenantId, tenant.inboxId, fake.factory, 2);
    const afterFirstPage = await state();
    await scanInboxPage(tenant.tenantId, tenant.inboxId, fake.factory, 2);

    expect({ afterFirstPage, done: await state() }).toEqual({
      afterFirstPage: {
        inbox: { scanState: "PENDING" },
        threads: [
          { gmailThreadId: "a", triagePending: true },
          { gmailThreadId: "b", triagePending: false },
        ],
      },
      done: {
        inbox: { scanState: "DONE" },
        threads: [
          { gmailThreadId: "a", triagePending: true },
          { gmailThreadId: "b", triagePending: false },
          { gmailThreadId: "d", triagePending: true },
        ],
      },
    });
  });

  async function threeLinkThreads() {
    const tenant = await seedTenant();
    await systemDb.update(inboxes).set({ scanState: "PENDING" }).where(eq(inboxes.id, tenant.inboxId));
    const fake = fakeGmail();
    for (const t of ["a", "b", "c"]) fake.mailbox.deliver(msg(`${t}1`, t, 1_000, { from: `ed@${t}.com`, to: tenant.inboxEmail, subject: "Backlink" }));
    const imported = () =>
      withTenant(tenant.tenantId, async (tx) => ({
        scanState: (await tx.select({ s: inboxes.scanState }).from(inboxes))[0]!.s,
        threads: (await tx.select({ g: emailThreads.gmailThreadId }).from(emailThreads)).map((t) => t.g).sort(),
      }));
    return { tenant, fake, imported };
  }

  test("Gmail's quota error mid-page keeps the threads already fetched, and the next run doesn't fetch them again", async () => {
    const { tenant, fake, imported } = await threeLinkThreads();
    fake.mailbox.quotaLeft = 2; // the list call and one thread

    const error = await scanInboxPage(tenant.tenantId, tenant.inboxId, fake.factory).catch((e: unknown) => e);
    const paused = await imported();
    fake.mailbox.quotaLeft = Infinity;
    fake.mailbox.threadCalls = 0;
    await scanInboxPage(tenant.tenantId, tenant.inboxId, fake.factory);

    expect({ quotaError: isGmailQuotaError(error), paused, done: await imported(), resumedCalls: fake.mailbox.threadCalls }).toEqual({
      quotaError: true,
      paused: { scanState: "PENDING", threads: ["a"] },
      done: { scanState: "DONE", threads: ["a", "b", "c"] },
      resumedCalls: 3, // one list, two new threads
    });
  });

  test("the per-run budget pauses the scan before Gmail's limit", async () => {
    const { tenant, fake, imported } = await threeLinkThreads();

    const error = await scanInboxPage(tenant.tenantId, tenant.inboxId, fake.factory, 50, new Map([[tenant.inboxId, 2]])).catch((e: unknown) => e);

    expect({ pause: error instanceof GmailQuotaPause, quotaError: isGmailQuotaError(error), state: await imported(), calls: fake.mailbox.threadCalls }).toEqual({
      pause: true,
      quotaError: true,
      state: { scanState: "PENDING", threads: ["a"] },
      calls: 2,
    });
  });
});
