import { and, asc, desc, eq, isNull, notInArray, sql } from "drizzle-orm";
import { notFound } from "next/navigation";
import { requireMember } from "@/auth";
import { CREDIT_COST } from "@/billing/credits";
import { withTenant } from "@/db";
import { chainNodes, drafts, emailMessages, emailThreads, inventorySites, siteThreads, tenants } from "@/db/schema";
import { favourText, label, Module, PageHead } from "../../ui";
import { Composer } from "./Composer";
import { MessageBody } from "./MessageBody";

const UUID = /^[0-9a-f-]{36}$/i;

type JevAnswers = Partial<Record<"price_ask" | "live_url", { choice: string }>> &
  Partial<Record<"wants_cash" | "wants_swap", { noul: number }>>;

export default async function ThreadPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string }> }) {
  const { from } = await searchParams;
  // Only a same-site path, so the link can't be pointed at another site.
  const back = from?.startsWith("/") && !from.startsWith("//") ? { href: from, label: from.startsWith("/inbox") ? "Inbox" : "Desk" } : { href: "/inbox", label: "Inbox" };
  const member = await requireMember();
  const { id } = await params;
  if (!UUID.test(id)) notFound();

  const data = await withTenant(member.tenantId, async (tx) => {
    const [thread] = await tx.select().from(emailThreads).where(eq(emailThreads.id, id));
    if (!thread) return null;
    return {
      thread,
      messages: await tx.select().from(emailMessages).where(eq(emailMessages.threadId, id)).orderBy(asc(emailMessages.sentAt)),
      site: (
        await tx
          .select({
            id: inventorySites.id,
            domain: inventorySites.domain,
            dr: inventorySites.dr,
            niches: inventorySites.niches,
            favorBalance: sql<number>`coalesce((select sum(delta) from favor_entries f where f.site_id = ${inventorySites.id}), 0)::int`,
          })
          .from(siteThreads)
          .innerJoin(inventorySites, eq(inventorySites.id, siteThreads.siteId))
          .where(eq(siteThreads.threadId, id))
          .limit(1)
      )[0],
      draft: (
        await tx
          .select({ body: drafts.body })
          .from(drafts)
          .where(and(eq(drafts.threadId, id), isNull(drafts.sentAt)))
          .orderBy(desc(drafts.createdAt))
          .limit(1)
      )[0],
      billingMode: (await tx.select({ mode: tenants.billingMode }).from(tenants))[0]?.mode,
      chainStep: (
        await tx
          .select({ placementId: chainNodes.placementId, status: chainNodes.status })
          .from(chainNodes)
          .where(and(eq(chainNodes.threadId, id), notInArray(chainNodes.status, ["BROKEN", "LIVE"])))
          .orderBy(desc(chainNodes.createdAt))
          .limit(1)
      )[0],
    };
  });
  if (!data) notFound();
  const { thread, messages, site, draft, billingMode, chainStep } = data;
  const answers = (thread.jevAnswers ?? {}) as JevAnswers;
  const price = answers.price_ask?.choice;
  const liveUrl = answers.live_url?.choice;

  return (
    <>
      <PageHead title={thread.subject || "(no subject)"} back={back} />
      <div className="mosaic">
        <div className="span-8" style={{ display: "grid", gap: 12 }}>
          {chainStep && (
            <p className="notice" role="status">
              <span className="grow">This thread is a step in an ABC chain: <strong>{label(chainStep.status)}</strong>. Generate draft writes for that step.</span>
              <a href={`/placements/${chainStep.placementId}`}>Open chain</a>
            </p>
          )}
          <Module title="Conversation" count={messages.length} flush>
            {messages.map((m) => (
              <article key={m.id} className={m.direction === "OUTBOUND" ? "message out" : "message"}>
                <header>
                  <span className={`tag ${m.direction === "OUTBOUND" ? "tag-ink" : ""}`}>{m.direction === "OUTBOUND" ? "Us" : "Partner"}</span>
                  <strong>{m.fromEmail}</strong>
                  <span className="muted">to {m.toEmails.join(", ")}</span>
                  {m.direction === "OUTBOUND" && <span className="muted">{m.sentByUserId ? "sent from Tren" : "sent from Gmail"}</span>}
                  <span className="num muted" style={{ marginLeft: "auto" }}>{m.sentAt.toLocaleString()}</span>
                </header>
                <MessageBody html={m.bodyHtml} text={m.bodyText} />
              </article>
            ))}
          </Module>
          <Composer threadId={thread.id} initialBody={draft?.body ?? ""} draftCost={billingMode === "CREDITS" ? CREDIT_COST.DRAFT : null} />
        </div>

        <div className="span-4" style={{ display: "grid", gap: 12 }}>
          <Module title="Partner">
            {site ? (
              <>
                <p><a href={`/inventory/${site.id}`} style={{ fontWeight: 600 }}>{site.domain}</a></p>
                <dl className="figures" style={{ border: "1px solid var(--line)" }}>
                  <div><dt>DR</dt><dd className="figure">{site.dr ?? "—"}</dd></div>
                  <div><dt>Favours</dt><dd style={{ fontWeight: 600 }}>{favourText(site.favorBalance)}</dd></div>
                </dl>
                <p className="inline">{site.niches.map((n) => <span key={n} className="tag tag-gray">{n}</span>)}</p>
              </>
            ) : (
              <p className="muted">Not linked to an inventory domain.</p>
            )}
          </Module>
          {thread.jevIntent && (
            <Module title="Jev reading">
              <p className="inline">
                <span className="tag tag-red-line">{label(thread.jevIntent)}</span>
                <span className="num muted">{Math.round((thread.jevConfidence ?? 0) * 100)}% sure</span>
                {thread.needsReply && <span className="tag tag-red">Needs reply</span>}
              </p>
              <ul className="rows" style={{ margin: "0 -12px -12px" }}>
                {price && price !== "none" && <li><span className="grow muted">Price asked</span><strong className="num">{price}</strong></li>}
                {liveUrl && liveUrl !== "none" && (
                  <li><span className="grow muted">Live URL</span><a href={liveUrl} rel="noreferrer noopener" target="_blank">{liveUrl}</a></li>
                )}
                {(answers.wants_cash?.noul ?? 0) >= 0.5 && <li><span className="grow">Wants to be paid</span></li>}
                {(answers.wants_swap?.noul ?? 0) >= 0.5 && <li><span className="grow">Wants a link in return</span></li>}
              </ul>
            </Module>
          )}
        </div>
      </div>
    </>
  );
}
