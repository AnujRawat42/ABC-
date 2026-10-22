import { and, eq, isNull, sql } from "drizzle-orm";
import { withTenant, type TenantId } from "@/db";
import { emailThreads, inboxes } from "@/db/schema";
import { gmailForInbox, importThread, spendGmail, type GmailBudget, type GmailFactory } from "./sync";

// Only these subjects are worth Jev's time when analysing a whole inbox. Warmup mail (deliverability tools) is noise everywhere.
export const NO_WARMUP = " -subject:warmup";
export const SCAN_QUERY = `subject:(potential OR opportunity OR "link exchange" OR collaboration OR backlink OR placement)${NO_WARMUP}`;

// One Gmail page per call (returns true when the scan is finished); the page token lets the next run resume. Each thread commits on its own,
// so a quota error halfway keeps what was fetched, and a rerun of the page skips those threads.
export async function scanInboxPage(
  tenantId: TenantId,
  inboxId: string,
  makeGmail: GmailFactory = gmailForInbox,
  pageSize = 50,
  budget: GmailBudget = new Map(),
): Promise<boolean> {
  const [inbox] = await withTenant(tenantId, (tx) => tx.select().from(inboxes).where(eq(inboxes.id, inboxId)));
  if (!inbox || inbox.scanState !== "PENDING") return true;
  const client = makeGmail(inbox.refreshTokenEnc);
  spendGmail(budget, inbox.id);
  const { data } = await client.users.threads.list({
    userId: "me",
    q: SCAN_QUERY,
    maxResults: pageSize,
    pageToken: inbox.scanPageToken ?? undefined,
  });

  for (const { id } of data.threads ?? []) {
    await withTenant(tenantId, async (tx) => {
      const [known] = await tx
        .select({ id: emailThreads.id })
        .from(emailThreads)
        .where(and(eq(emailThreads.inboxId, inbox.id), eq(emailThreads.gmailThreadId, id!)));
      if (!known) spendGmail(budget, inbox.id);
      const threadId = known?.id ?? (await importThread(tx, client, inbox, id!));
      // Jev reads every thread the partner wrote in, even when we wrote last: their reply decides whether they're a partner.
      await tx
        .update(emailThreads)
        .set({ triagePending: sql`exists (select 1 from email_messages m where m.thread_id = ${emailThreads.id} and m.direction = 'INBOUND')` })
        .where(and(eq(emailThreads.id, threadId), isNull(emailThreads.jevEvaluatedAt)));
    });
  }

  await withTenant(tenantId, (tx) =>
    tx
      .update(inboxes)
      .set({ scanPageToken: data.nextPageToken ?? null, scanState: data.nextPageToken ? "PENDING" : "DONE" })
      .where(eq(inboxes.id, inboxId)),
  );
  return !data.nextPageToken;
}
