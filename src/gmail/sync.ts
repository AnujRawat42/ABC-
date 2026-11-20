import { gmail, type gmail_v1 } from "@googleapis/gmail";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { OAuth2Client } from "google-auth-library";
import { systemDb, withTenant, type TenantId, type TenantTx } from "@/db";
import { emailMessages, emailThreads, inboxes, siteContacts, siteThreads, tenants } from "@/db/schema";
import { decryptSecret } from "@/lib/crypto";
import { raiseTask } from "@/tasks/tasks";
import { parseGmailMessage, type ParsedMessage } from "./parse";

export type GmailFactory = (refreshTokenEnc: Buffer) => gmail_v1.Gmail;
type InboxRef = { id: string; tenantId: string };

export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.modify";

// Subjects the inbox scan looks for (SCAN_QUERY in scan.ts); sync applies the same test to brand-new threads.
// ponytail: prefix match, so "backlinks" counts here though Gmail's whole-word search skips it in the scan.
export const SCAN_WORDS = ["potential", "opportunity", "link exchange", "collaboration", "backlink", "placement"];
const SCAN_SUBJECT = new RegExp(`\\b(${SCAN_WORDS.join("|")})`, "i");
const isScanSubject = (subject: string) => SCAN_SUBJECT.test(subject) && !/warmup/i.test(subject);

export function googleOAuthClient(): OAuth2Client {
  return new OAuth2Client({
    clientId: process.env.AUTH_GOOGLE_ID,
    clientSecret: process.env.AUTH_GOOGLE_SECRET,
    redirectUri: `${process.env.AUTH_URL}/api/gmail/callback`,
  });
}

export function gmailForInbox(refreshTokenEnc: Buffer): gmail_v1.Gmail {
  const auth = googleOAuthClient();
  auth.setCredentials({ refresh_token: decryptSecret(refreshTokenEnc) });
  return gmail({ version: "v1", auth });
}

// No-op without a topic (local dev): the safety poll still syncs.
export async function watchInbox(client: gmail_v1.Gmail): Promise<Date | null> {
  if (!process.env.GMAIL_PUBSUB_TOPIC) return null;
  const { data } = await client.users.watch({ userId: "me", requestBody: { topicName: process.env.GMAIL_PUBSUB_TOPIC } });
  return new Date(Number(data.expiration));
}

export async function storeMessages(
  tx: TenantTx,
  tenantId: string,
  threadId: string,
  messages: (ParsedMessage & { sentByUserId?: string })[],
) {
  if (messages.length === 0) return;
  // Gmail marks only this inbox's own mail as SENT; a teammate's mail landing here is still us, not the partner.
  const ownDomains = new Set(
    [
      ...(await tx.select({ d: tenants.googleDomain }).from(tenants)).map((r) => r.d),
      ...(await tx.select({ d: inboxes.emailAddress }).from(inboxes)).map((r) => r.d.split("@")[1]!),
    ].map((d) => d.toLowerCase()),
  );
  const inserted = await tx
    .insert(emailMessages)
    .values(
      messages.map(({ gmailThreadId: _, ...m }) => ({
        ...m,
        direction: ownDomains.has(m.fromEmail.split("@")[1]?.toLowerCase() ?? "") ? ("OUTBOUND" as const) : m.direction,
        tenantId,
        threadId,
      })),
    )
    .onConflictDoNothing()
    .returning({ id: emailMessages.id });
  if (inserted.length === 0) return;

  const latest = new Date(Math.max(...messages.map((m) => m.sentAt.getTime())));
  const [last] = await tx
    .select({ direction: emailMessages.direction })
    .from(emailMessages)
    .where(eq(emailMessages.threadId, threadId))
    .orderBy(desc(emailMessages.sentAt))
    .limit(1);
  await tx
    .update(emailThreads)
    .set({
      lastMessageAt: sql`greatest(${emailThreads.lastMessageAt}, ${latest.toISOString()}::timestamptz)`,
      // Partner wrote last: Jev re-evaluates. We wrote last: nothing is waiting on us, but a thread the partner
      // wrote in that Jev never read still needs its category.
      ...(last?.direction === "INBOUND"
        ? { triagePending: true }
        : {
            triagePending: sql`${emailThreads.jevEvaluatedAt} is null and exists (select 1 from email_messages m where m.thread_id = ${emailThreads.id} and m.direction = 'INBOUND')`,
            needsReply: false,
          }),
    })
    .where(eq(emailThreads.id, threadId));
}

export async function importThread(tx: TenantTx, client: gmail_v1.Gmail, inbox: InboxRef, gmailThreadId: string) {
  const { data } = await client.users.threads.get({ userId: "me", id: gmailThreadId, format: "full" });
  const messages = (data.messages ?? []).map(parseGmailMessage);
  const [thread] = await tx
    .insert(emailThreads)
    .values({
      tenantId: inbox.tenantId,
      inboxId: inbox.id,
      gmailThreadId,
      subject: messages[0]?.subject ?? "",
      lastMessageAt: new Date(Math.max(0, ...messages.map((m) => m.sentAt.getTime()))),
    })
    .onConflictDoUpdate({ target: [emailThreads.inboxId, emailThreads.gmailThreadId], set: { gmailThreadId } })
    .returning({ id: emailThreads.id });
  await storeMessages(tx, inbox.tenantId, thread!.id, messages);
  return thread!.id;
}

// Works through history record by record and returns the last one finished. On a Gmail quota error it stops there,
// so the caller saves that point and the next run resumes instead of refetching the whole backlog.
async function applyHistory(tx: TenantTx, client: gmail_v1.Gmail, inbox: InboxRef, startHistoryId: string) {
  let done = startHistoryId;
  const handled = new Set<string>(); // new threads imported or ruled out this run
  let pageToken: string | undefined;
  try {
    do {
      const { data } = await client.users.history.list({
        userId: "me",
        startHistoryId,
        historyTypes: ["messageAdded"],
        pageToken,
      });
      for (const record of data.history ?? []) {
        for (const { message } of record.messagesAdded ?? []) {
          if (!message?.id || !message.threadId || handled.has(message.threadId)) continue;
          const [known] = await tx
            .select({ id: emailThreads.id, tracked: emailThreads.tracked })
            .from(emailThreads)
            .where(and(eq(emailThreads.inboxId, inbox.id), eq(emailThreads.gmailThreadId, message.threadId)));
          if (known) {
            if (!known.tracked) continue;
            const parsed = await getMessage(client, message.id, "full");
            if (parsed) await storeMessages(tx, inbox.tenantId, known.id, [parsed]);
            continue;
          }

          // A brand-new thread involving a known partner contact gets imported and attached to that partner's site;
          // one whose subject the inbox scan would have picked is imported for triage.
          const first = await getMessage(client, message.id, "metadata");
          const participants = first ? [first.fromEmail, ...first.toEmails].filter(Boolean) : [];
          const [contact] = participants.length
            ? await tx.select({ siteId: siteContacts.siteId }).from(siteContacts).where(inArray(siteContacts.email, participants)).limit(1)
            : [];
          if (contact) {
            const threadId = await importThread(tx, client, inbox, message.threadId);
            await tx.insert(siteThreads).values({ tenantId: inbox.tenantId, siteId: contact.siteId, threadId }).onConflictDoNothing();
          } else if (first && isScanSubject(first.subject)) {
            await importThread(tx, client, inbox, message.threadId);
          }
          handled.add(message.threadId);
        }
        done = record.id ?? done;
      }
      if (!data.nextPageToken) done = data.historyId ?? done;
      pageToken = data.nextPageToken ?? undefined;
    } while (pageToken);
  } catch (err) {
    if (!isGmailQuotaError(err)) throw err;
  }
  return done;
}

async function getMessage(client: gmail_v1.Gmail, id: string, format: "full" | "metadata") {
  try {
    const { data } = await client.users.messages.get({
      userId: "me",
      id,
      format,
      metadataHeaders: format === "metadata" ? ["From", "To", "Cc", "Subject"] : undefined,
    });
    return parseGmailMessage(data);
  } catch (err) {
    if (httpStatus(err) === 404) return null; // deleted since the notification
    throw err;
  }
}

async function resync(tx: TenantTx, client: gmail_v1.Gmail, inbox: InboxRef) {
  // Take the new starting point first: anything arriving during the re-import is replayed by history next time.
  const { data } = await client.users.getProfile({ userId: "me" });
  const tracked = await tx
    .select({ gmailThreadId: emailThreads.gmailThreadId })
    .from(emailThreads)
    .where(and(eq(emailThreads.inboxId, inbox.id), eq(emailThreads.tracked, true)));
  for (const { gmailThreadId } of tracked) await importThread(tx, client, inbox, gmailThreadId);
  return data.historyId!;
}

const httpStatus = (err: unknown) => (err as { status?: number }).status;
const isInvalidGrant = (err: unknown) =>
  (err as { response?: { data?: { error?: string } } }).response?.data?.error === "invalid_grant";

// Returns the inbox's tenant so callers can run triage afterwards, or null when nothing was synced.
export async function syncInbox(emailAddress: string, makeGmail: GmailFactory = gmailForInbox): Promise<TenantId | null> {
  const inbox = await systemDb.query.inboxes.findFirst({ where: eq(inboxes.emailAddress, emailAddress.toLowerCase()) });
  if (!inbox || inbox.syncState === "AUTH_REVOKED" || inbox.syncState === "PAUSED") return null;
  const client = makeGmail(inbox.refreshTokenEnc);
  const tenantId = inbox.tenantId as TenantId;

  // ponytail: Gmail calls run inside the DB transaction to keep the per-inbox lock and the historyId write atomic.
  // Fine for a few messages per notification; move fetching outside the transaction if syncs get slow.
  await withTenant(tenantId, async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${inbox.id}))`);
    const [current] = await tx.select({ historyId: inboxes.historyId }).from(inboxes).where(eq(inboxes.id, inbox.id));

    let historyId: string;
    try {
      historyId = current?.historyId
        ? await applyHistory(tx, client, inbox, current.historyId).catch((err) => {
            if (httpStatus(err) === 404) return resync(tx, client, inbox);
            throw err;
          })
        : await resync(tx, client, inbox);
    } catch (err) {
      if (!isInvalidGrant(err)) throw err;
      await tx.update(inboxes).set({ syncState: "AUTH_REVOKED" }).where(eq(inboxes.id, inbox.id));
      await raiseTask(tx, tenantId, {
        type: "INBOX_DISCONNECTED",
        dedupeKey: `INBOX_DISCONNECTED:${inbox.id}:${Date.now()}`,
        inboxId: inbox.id,
        payload: { email: inbox.emailAddress },
      });
      return;
    }

    await tx
      .update(inboxes)
      .set({ historyId, lastSyncedAt: new Date(), syncState: "ACTIVE" })
      .where(eq(inboxes.id, inbox.id));
  });
  return tenantId;
}

// Gmail calls left per inbox in one cron run, shared by the inbox scan and discovery.
export type GmailBudget = Map<string, number>;
export const GMAIL_CALLS_PER_RUN = 600;

export class GmailQuotaPause extends Error {}

// ponytail: budget lives in one cron run's memory; good enough while one process runs the crons.
export function spendGmail(budget: GmailBudget, inboxId: string): void {
  const left = budget.get(inboxId) ?? GMAIL_CALLS_PER_RUN;
  if (left <= 0) throw new GmailQuotaPause(`Gmail budget for inbox ${inboxId} used up this run`);
  budget.set(inboxId, left - 1);
}

// Our own budget, or Gmail's per-user rate limit (429, or 403 "rate limit"/"quota"): wait for the next run.
export const isGmailQuotaError = (err: unknown): boolean => {
  if (err instanceof GmailQuotaPause) return true;
  const { status, message = "" } = err as { status?: number; message?: string };
  return status === 429 || (status === 403 && /rate limit|quota/i.test(message));
};
