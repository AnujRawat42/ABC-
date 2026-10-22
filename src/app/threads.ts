import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { TenantTx } from "@/db";
import { emailMessages, emailThreads, inboxes, placements } from "@/db/schema";
import { dayRange } from "./day";

export const THREAD_PAGE = 50;

export type ThreadCursor = { at: string; id: string };

export type ThreadRow = {
  id: string;
  subject: string;
  inbox: string;
  when: string;
  intent: string | null;
  needsReply: boolean;
  draft: "ready" | "drafting" | null;
  cursor: ThreadCursor;
};

const sentOnDay = (day: string | undefined) => {
  const range = dayRange(day, new Date());
  return range
    ? sql`exists (select 1 from email_messages m where m.thread_id = ${emailThreads.id} and m.sent_at >= ${range.from.toISOString()} and m.sent_at < ${range.to.toISOString()})`
    : undefined;
};

export type InboxFilters = { needsReplyOnly: boolean; q?: string; day?: string };

export const inboxWhere = (tx: TenantTx, f: InboxFilters) =>
  and(
    eq(emailThreads.tracked, true),
    f.needsReplyOnly ? eq(emailThreads.needsReply, true) : undefined,
    sentOnDay(f.day),
    f.q
      ? inArray(emailThreads.id, tx.select({ id: emailMessages.threadId }).from(emailMessages).where(sql`${emailMessages.search} @@ websearch_to_tsquery('simple', ${f.q})`))
      : undefined,
  );

const partner = sql`(${emailThreads.partnerConfirmedAt} is not null or ${emailThreads.jevIntent} = 'confirmed_partner') and ${emailThreads.jevIntent} is distinct from 'declined'`;
// Gmail sometimes starts a new thread for a reply; a real reply there (not an auto-reply or bounce) means they did answer.
const repliedElsewhere = sql`(select array_agg(distinct lower(r.from_email)) from email_messages r join email_threads rt on rt.id = r.thread_id where r.direction = 'INBOUND' and rt.jev_intent not in ('out_of_office', 'bounced', 'not_link_related'))`;
const quietFor2Months = sql`${emailThreads.lastMessageAt} < now() - interval '2 months'`;

export const inBox = (key: string) =>
  key === "unread"
    ? sql`not exists (select 1 from email_messages m where m.thread_id = ${emailThreads.id} and m.direction = 'INBOUND') and not exists (select 1 from email_messages o where o.thread_id = ${emailThreads.id} and o.to_emails && ${repliedElsewhere})`
    : key === "partner"
      ? partner
      : key === "active_partner"
      ? sql`${partner} and not (${quietFor2Months})`
      : key === "cold_partner"
        ? sql`${partner} and ${quietFor2Months}`
        : eq(emailThreads.jevIntent, key);

export type DeskFilters = { campaignId?: string; day?: string };

export const deskShown = (tx: TenantTx, f: DeskFilters) =>
  and(
    eq(emailThreads.tracked, true),
    sentOnDay(f.day),
    f.campaignId ? inArray(emailThreads.id, tx.select({ id: sql<string>`${placements.threadId}` }).from(placements).where(eq(placements.campaignId, f.campaignId))) : undefined,
  );

const hasDraft =sql<boolean>`exists (select 1 from drafts d where d.thread_id = ${emailThreads.id} and d.sent_at is null)`;

// Keyset paging on (last_message_at, id); the cursor keeps Postgres' own timestamp text so microseconds survive the round trip.
export async function threadPage(tx: TenantTx, where: SQL | undefined, after?: ThreadCursor): Promise<ThreadRow[]> {
  const rows = await tx
    .select({
      id: emailThreads.id,
      subject: emailThreads.subject,
      inbox: inboxes.emailAddress,
      at: emailThreads.lastMessageAt,
      atText: sql<string>`${emailThreads.lastMessageAt}::text`,
      intent: emailThreads.jevIntent,
      needsReply: emailThreads.needsReply,
      draftRequested: emailThreads.draftRequested,
      hasDraft,
    })
    .from(emailThreads)
    .innerJoin(inboxes, eq(inboxes.id, emailThreads.inboxId))
    .where(and(where, after ? sql`(${emailThreads.lastMessageAt}, ${emailThreads.id}) < (${after.at}::timestamptz, ${after.id}::uuid)` : undefined))
    .orderBy(desc(emailThreads.lastMessageAt), desc(emailThreads.id))
    .limit(THREAD_PAGE);
  return rows.map((r) => ({
    id: r.id,
    subject: r.subject,
    inbox: r.inbox,
    when: r.at.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }),
    intent: r.intent,
    needsReply: r.needsReply,
    draft: r.hasDraft ? "ready" : r.draftRequested ? "drafting" : null,
    cursor: { at: r.atText, id: r.id },
  }));
}
