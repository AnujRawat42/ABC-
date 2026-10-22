import { choice } from "@typesafe-ai/sdk";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { withTenant, type TenantId } from "@/db";
import { emailMessages, emailThreads, inboxes, inventorySites, placements, siteContacts, siteThreads } from "@/db/schema";
import { NO_WARMUP } from "@/gmail/scan";
import { gmailForInbox, importThread, spendGmail, type GmailBudget, type GmailFactory } from "@/gmail/sync";
import { askJev, JEV_AUTO, type AskJev } from "@/jev";
import { stripQuoted } from "@/triage/text";

const THREADS_PER_INBOX = 25;
const MAX_CANDIDATES = 20;

// The thread is with the domain's owner: someone there is a sender or recipient, or the partner names it in their own
// words. A domain only we mention (in quoted text too) is a site we offered someone else.
export function involvesDomain(messages: { direction: string; fromEmail: string; toEmails: string[]; bodyText: string }[], domain: string): boolean {
  const onDomain = (e: string) => e.toLowerCase().endsWith(`@${domain}`) || e.toLowerCase().endsWith(`.${domain}`);
  return messages.some(
    (m) => [m.fromEmail, ...m.toEmails].some(onDomain) || (m.direction === "INBOUND" && stripQuoted(m.bodyText).toLowerCase().includes(domain)),
  );
}

// Finds every thread mentioning the domain in every connected inbox, links them to the site,
// picks a primary thread (Jev when ambiguous), and records partner contacts from it.
// Threads already imported (e.g. by an inbox scan) are linked without fetching them again, and each
// thread commits on its own, so a Gmail quota pause keeps progress and the next run continues.
export async function discoverSiteThreads(
  tenantId: TenantId,
  siteId: string,
  makeGmail: GmailFactory = gmailForInbox,
  ask: AskJev = askJev,
  budget: GmailBudget = new Map(),
): Promise<void> {
  const { site, ownInboxes } = await withTenant(tenantId, async (tx) => ({
    site: (await tx.select().from(inventorySites).where(eq(inventorySites.id, siteId)))[0],
    ownInboxes: await tx.select().from(inboxes),
  }));
  if (!site) return;

  for (const inbox of ownInboxes.filter((i) => i.syncState === "ACTIVE")) {
    const client = makeGmail(inbox.refreshTokenEnc);
    spendGmail(budget, inbox.id);
    const { data } = await client.users.threads.list({ userId: "me", q: `"${site.domain}"${NO_WARMUP}`, maxResults: THREADS_PER_INBOX });
    for (const { id } of data.threads ?? []) {
      await withTenant(tenantId, async (tx) => {
        const [known] = await tx
          .select({ id: emailThreads.id })
          .from(emailThreads)
          .where(and(eq(emailThreads.inboxId, inbox.id), eq(emailThreads.gmailThreadId, id!)));
        if (!known) spendGmail(budget, inbox.id);
        const threadId = known?.id ?? (await importThread(tx, client, inbox, id!));
        const messages = await tx.select().from(emailMessages).where(eq(emailMessages.threadId, threadId));
        if (involvesDomain(messages, site.domain)) await tx.insert(siteThreads).values({ tenantId, siteId, threadId }).onConflictDoNothing();
      });
    }
  }

  await withTenant(tenantId, async (tx) => {
    const candidates = await tx
      .select({ id: emailThreads.id, subject: emailThreads.subject, isPrimary: siteThreads.isPrimary })
      .from(siteThreads)
      .innerJoin(emailThreads, eq(emailThreads.id, siteThreads.threadId))
      .where(and(eq(siteThreads.siteId, siteId), eq(emailThreads.tracked, true)))
      .orderBy(desc(emailThreads.lastMessageAt))
      .limit(MAX_CANDIDATES);
    const messages = candidates.length
      ? await tx
          .select()
          .from(emailMessages)
          .where(inArray(emailMessages.threadId, candidates.map((c) => c.id)))
          .orderBy(desc(emailMessages.sentAt))
      : [];

    let primary = candidates.find((c) => c.isPrimary);
    let threadNeedsReview = site.threadNeedsReview;
    if (!primary && candidates.length === 1) primary = candidates[0];
    if (!primary && candidates.length > 1) {
      const state = {
        domain: site.domain,
        threads: candidates.map((c, i) => {
          const own = messages.filter((m) => m.threadId === c.id);
          return {
            id: `t${i}`,
            subject: c.subject || "(no subject)",
            recency_rank: i + 1,
            message_count: own.length,
            has_sender_on_domain: own.some((m) => m.fromEmail.endsWith(`@${site.domain}`)),
            latest_message: own[0]?.bodyText.slice(0, 300) ?? "",
          };
        }),
      };
      const { pick } = await ask(state, {
        pick: choice(
          "Which thread in `threads` is the ongoing link-exchange conversation with the owner of `domain`?",
          Object.fromEntries(state.threads.map((t) => [t.id, t.subject])),
        ),
      });
      primary = candidates[Number(pick.choice.slice(1))];
      threadNeedsReview = pick.confidence < JEV_AUTO;
    }

    if (primary && !primary.isPrimary) {
      await tx.update(siteThreads).set({ isPrimary: true }).where(and(eq(siteThreads.siteId, siteId), eq(siteThreads.threadId, primary.id)));
    }
    if (primary) {
      // Placements added from a pasted domain before it had a thread: their request goes on the primary thread.
      await tx
        .update(placements)
        .set({ threadId: primary.id })
        .where(and(eq(placements.siteId, siteId), isNull(placements.threadId), eq(placements.stage, "DRAFTED")));
    }

    const ours = new Set(ownInboxes.map((i) => i.emailAddress));
    const onDomain = (e: string) => e.endsWith(`@${site.domain}`) || e.endsWith(`.${site.domain}`);
    const contacts = new Set(
      messages
        .flatMap((m) => [m.fromEmail, ...m.toEmails].map((email) => ({ email, inPrimary: m.threadId === primary?.id })))
        .filter(({ email, inPrimary }) => email && !ours.has(email) && (inPrimary || onDomain(email)))
        .map(({ email }) => email),
    );
    if (contacts.size) {
      await tx
        .insert(siteContacts)
        .values([...contacts].map((email) => ({ tenantId, siteId, email, source: "THREAD" as const })))
        .onConflictDoNothing();
    }

    await tx.update(inventorySites).set({ discoveryState: "DONE", threadNeedsReview }).where(eq(inventorySites.id, siteId));
  });
}
