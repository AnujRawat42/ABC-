import { sql } from "drizzle-orm";
import { requireMember } from "@/auth";
import { CREDIT_COST } from "@/billing/credits";
import { withTenant } from "@/db";
import { emailThreads, tenants } from "@/db/schema";
import { awaitingDraft, DRAFT_PROMPT_DISMISSED } from "@/drafts/draft";
import { Search, Sparkles } from "lucide-react";
import { cookies } from "next/headers";
import { ThreadList } from "../ThreadList";
import { inboxWhere, THREAD_PAGE, threadPage } from "../threads";
import { Empty, Module, PageHead } from "../ui";
import { dayKey, dayRange } from "../day";
import { dismissDraftPrompt, moreInboxThreads, requestDraftsForAll } from "./actions";

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ q?: string; view?: string; day?: string }> }) {
  const member = await requireMember();
  const { q: rawQ, view = "needs-reply", day } = await searchParams;
  const q = rawQ?.trim();
  const now = new Date();
  const range = dayRange(day, now);
  const href = (change: { view?: string; q?: string; day?: string }) => {
    const p = new URLSearchParams(Object.entries({ view, q, day, ...change }).filter((e): e is [string, string] => !!e[1]));
    return `/inbox?${p}`;
  };
  const needsReplyView = view === "needs-reply" && !q;

  const filters = { needsReplyOnly: needsReplyView, q, day: range ? day : undefined };
  const { threads, awaiting, billingMode } = await withTenant(member.tenantId, async (tx) => ({
    threads: await threadPage(tx, inboxWhere(tx, filters)),
    awaiting: (await tx.select({ n: sql<number>`count(*)::int` }).from(emailThreads).where(awaitingDraft()))[0]!.n,
    billingMode: (await tx.select({ mode: tenants.billingMode }).from(tenants))[0]?.mode,
  }));

  const list = href({});
  const dismissedAt = Number((await cookies()).get(DRAFT_PROMPT_DISMISSED)?.value) || 0;

  return (
    <>
      <PageHead title="Inbox" sub="Tracked partner threads from every connected Gmail inbox." />
      <div className="mosaic">
        {awaiting > dismissedAt && (
          <form action={requestDraftsForAll} className="notice span-12" role="status">
            <Sparkles aria-hidden />
            <span className="grow">
              <strong>{awaiting} thread{awaiting === 1 ? "" : "s"} need a reply and have no draft.</strong> Create drafts for review? Nothing is sent until you approve it.
            </span>
            <button type="submit" className="btn-primary">
              Draft {awaiting}
              {billingMode === "CREDITS" && ` · ${awaiting * CREDIT_COST.DRAFT} credits`}
            </button>
            <input type="hidden" name="awaiting" value={awaiting} />
            <button type="submit" className="btn" formAction={dismissDraftPrompt}>Not now</button>
          </form>
        )}

        <Module
          title={q ? "Search results" : needsReplyView ? "Needs reply" : "All threads"}
          flush
          meta={
            <span className="inline">
              <a href={href({ view: "needs-reply", q: undefined })} aria-current={needsReplyView ? "page" : undefined}>Needs reply</a>
              <a href={href({ view: "all" })} aria-current={!needsReplyView ? "page" : undefined}>All threads</a>
            </span>
          }
        >
          <form className="toolbar" style={{ padding: 12, borderBottom: "1px solid var(--line)" }}>
            <input type="hidden" name="view" value="all" />
            {day && <input type="hidden" name="day" value={day} />}
            <input type="search" name="q" defaultValue={q} placeholder="Search messages, senders, domains" aria-label="Search" />
            <button type="submit"><Search aria-hidden /> Search</button>
          </form>
          <form className="toolbar day-filter" action="/inbox" aria-label="Filter by day" style={{ padding: "0 12px", marginTop: 12 }}>
            <span className="inline">
              <a href={href({ day: undefined })} aria-current={!range ? "page" : undefined}>All time</a>
              <a href={href({ day: "today" })} aria-current={day === "today" ? "page" : undefined}>Today</a>
              <a href={href({ day: "yesterday" })} aria-current={day === "yesterday" ? "page" : undefined}>Yesterday</a>
            </span>
            <input type="hidden" name="view" value={view} />
            {q && <input type="hidden" name="q" value={q} />}
            <label className="inline">
              <span className="muted small">Date</span>
              <input type="date" name="day" max={dayKey(now)} defaultValue={range && !["today", "yesterday"].includes(day!) ? range.day : ""} required />
            </label>
            <button type="submit" className="btn">Show</button>
          </form>
          {threads.length === 0 ? (
            <Empty title={q ? "No threads match" : needsReplyView ? "Nothing needs a reply" : "No tracked threads yet"}>
              {!q && !needsReplyView && <>Import your inventory and Tren finds the partner threads in your inboxes.</>}
            </Empty>
          ) : (
            <ThreadList key={list} initial={threads} pageSize={THREAD_PAGE} more={moreInboxThreads.bind(null, filters)} base={list} />
          )}
        </Module>
      </div>
    </>
  );
}
