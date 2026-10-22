import { desc, eq, inArray, sql } from "drizzle-orm";
import { requireMember } from "@/auth";
import { withTenant } from "@/db";
import { campaigns, emailThreads, inventorySites, partnerRequests, placements } from "@/db/schema";
import { MessageSquareText, Plus, Star, TriangleAlert } from "lucide-react";
import { importBacklinksAction } from "../inventory/actions";
import { ImportForm } from "../inventory/ImportForm";
import { AddLiveLinkForm } from "../live-links/AddLiveLinkForm";
import { Empty, label, Module, PageHead, StageTag } from "../ui";
import { chainReplyPlacementIds } from "@/chains/chains";
import { setPartnerRequestStageAction } from "./actions";

const IN_FLIGHT = ["REQUESTED", "NEGOTIATING", "AGREED", "PENDING_PARTNER_PLACEMENT", "PENDING_OUR_PLACEMENT"] as const;
const LOST = ["MISSING", "NOFOLLOW"];
const CHECK_TAG: Record<string, string> = { OK: "tag-ok", MISSING: "tag-red", NOFOLLOW: "tag-red", PAGE_DOWN: "tag-warn", BLOCKED: "tag-gray" };
const CHECK_TEXT: Record<string, string> = { OK: "Live", MISSING: "Link missing", NOFOLLOW: "Nofollow", PAGE_DOWN: "Page down", BLOCKED: "Blocked (not checked)" };

const lastCheck = sql<string | null>`(select lc.result from link_checks lc where lc.placement_id = ${placements.id} order by lc.checked_at desc limit 1)`;
const lastCheckedAt = sql<Date | null>`(select max(lc.checked_at) from link_checks lc where lc.placement_id = ${placements.id})`;

export default async function PlacementsPage({ searchParams }: { searchParams: Promise<{ view?: string; add?: string }> }) {
  const member = await requireMember();
  const params = await searchParams;
  const live = params.view === "live";
  const replies = params.view === "replies";

  const { rows, requests } = await withTenant(member.tenantId, async (tx) => {
    const replied = replies ? await chainReplyPlacementIds(tx) : [];
    return {
      rows: await tx
        .select({
          id: placements.id,
          domain: inventorySites.domain,
          siteId: inventorySites.id,
          campaignId: campaigns.id,
          campaign: campaigns.name,
          stage: placements.stage,
          since: placements.stageChangedAt,
          liveUrl: placements.liveUrl,
          anchor: placements.anchorText,
          target: placements.backlinkUrl,
          changedFrom: placements.changedFromUrl,
          liveAt: placements.liveAt,
          threadId: placements.threadId,
          subject: emailThreads.subject,
          check: lastCheck,
          checkedAt: lastCheckedAt,
        })
        .from(placements)
        .innerJoin(inventorySites, eq(inventorySites.id, placements.siteId))
        .leftJoin(campaigns, eq(campaigns.id, placements.campaignId))
        .leftJoin(emailThreads, eq(emailThreads.id, placements.threadId))
        .where(live ? eq(placements.stage, "LIVE") : replies ? inArray(placements.id, replied) : inArray(placements.stage, [...IN_FLIGHT]))
        .orderBy(desc(placements.stageChangedAt))
        .limit(500),
      requests: live || replies
        ? []
        : await tx
            .select({ id: partnerRequests.id, stage: partnerRequests.stage, since: partnerRequests.stageChangedAt, threadId: partnerRequests.threadId, domain: inventorySites.domain, siteId: inventorySites.id })
            .from(partnerRequests)
            .innerJoin(inventorySites, eq(inventorySites.id, partnerRequests.siteId))
            .where(inArray(partnerRequests.stage, ["ASKED", "AGREED"]))
            .orderBy(desc(partnerRequests.stageChangedAt)),
    };
  });
  // Lost links first: they need someone today.
  if (live) rows.sort((a, b) => Number(LOST.includes(b.check ?? "")) - Number(LOST.includes(a.check ?? "")));
  const lost = rows.filter((r) => LOST.includes(r.check ?? "")).length;

  const thread = (r: { threadId: string | null; subject?: string | null }) =>
    r.threadId ? (
      <a className="inline" href={`/inbox/${r.threadId}`} title={r.subject ?? undefined}><MessageSquareText size={14} aria-hidden /> Show thread</a>
    ) : (
      <span className="muted">—</span>
    );

  return (
    <>
      <PageHead
        title="Placements"
        sub={live ? "Every live link, checked every hour. A lost link raises a task and shows here in red." : replies ? "Chains where a partner wrote last on the step we are working. Open the chain to answer." : "Our requests to partners, and partners' requests to us, until they go live or close."}
      >
        {live && (
          <a className="btn btn-primary" href="/live-links?add=1"><Plus aria-hidden /> Add live link</a>
        )}
      </PageHead>
      <div className="mosaic">
        {live && params.add && (
          <Module title="Add live link" span={12}>
            <AddLiveLinkForm />
          </Module>
        )}
        {live && lost > 0 && (
          <p className="notice span-12" role="alert">
            <TriangleAlert aria-hidden />
            <span className="grow">
              <strong>{lost} link{lost === 1 ? " is" : "s are"} no longer live.</strong> Ask the partner to restore {lost === 1 ? "it" : "them"}; the task is in{" "}
              <a href="/tasks?type=LINK_LOST">Tasks</a>.
            </span>
          </p>
        )}
        <Module
          title={live ? "Live links" : replies ? "Chain replies" : "Our requests"}
          count={rows.length}
          span={live ? 9 : 12}
          flush
          meta={
            <span className="inline">
              <a href="/placements" aria-current={!live && !replies ? "page" : undefined}>In flight</a>
              <a href="/placements?view=replies" aria-current={replies ? "page" : undefined}>Chain replies</a>
              <a href="/placements?view=live" aria-current={live ? "page" : undefined}>Live links</a>
            </span>
          }
        >
          {rows.length === 0 ? (
            <Empty title={live ? "No live links yet" : replies ? "No partner is waiting on us" : "Nothing in flight"}>
              {live ? "Links appear here once a partner publishes one, or when you import your backlinks sheet." : replies ? "When a partner answers on a chain step, the chain shows here." : "Sent campaign requests show here until they go live or close."}
            </Empty>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  {live ? (
                    <tr><th>Domain</th><th>Live URL</th><th>Anchor</th><th>Backlink (target URL)</th><th>Campaign</th><th>Status</th><th>Last checked</th><th>Live since</th><th>Thread</th></tr>
                  ) : (
                    <tr><th>Domain</th><th>Campaign</th><th>Stage</th><th>Since</th><th>Chain</th><th>Thread</th></tr>
                  )}
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td><a href={`/inventory/${r.siteId}`} style={{ fontWeight: 600 }}>{r.domain}</a></td>
                      {live && <td>{r.liveUrl ? <a href={r.liveUrl} target="_blank" rel="noreferrer">{r.liveUrl.replace(/^https?:\/\//, "")}</a> : <span className="muted">—</span>}</td>}
                      {live && <td>{r.anchor || <span className="muted">—</span>}</td>}
                      {live && <td>{r.target ? <a href={r.target} target="_blank" rel="noreferrer">{r.target.replace(/^https?:\/\/(www\.)?/, "")}</a> : <span className="muted">—</span>}
                        {r.changedFrom && <span title={`Link changed to a new target ${r.target} (sheet said ${r.changedFrom})`} style={{ marginLeft: 4 }}><Star size={12} aria-label="Link changed" /></span>}</td>}
                      <td>{r.campaignId ? <a href={`/campaigns/${r.campaignId}`}>{r.campaign}</a> : <span className="tag tag-gray">From sheet</span>}</td>
                      {live ? (
                        <>
                          <td>{r.check ? <span className={`tag ${CHECK_TAG[r.check] ?? ""}`}>{CHECK_TEXT[r.check] ?? label(r.check)}</span> : <span className="muted">Not checked yet</span>}</td>
                          <td className="num" style={{ textAlign: "left" }}>{r.checkedAt ? new Date(r.checkedAt).toLocaleString() : "—"}</td>
                          <td className="num" style={{ textAlign: "left" }}>{r.liveAt?.toLocaleDateString() ?? "—"}</td>
                        </>
                      ) : (
                        <>
                          <td><StageTag stage={r.stage} /></td>
                          <td className="num" style={{ textAlign: "left" }}>{r.since.toLocaleDateString()}</td>
                          <td>{r.campaignId ? <a href={`/placements/${r.id}`}>Open chain</a> : <span className="muted">—</span>}</td>
                        </>
                      )}
                      <td>{thread(r)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Module>

        {live ? (
          <Module title="Import backlinks" span={3}>
            <ImportForm
              action={importBacklinksAction}
              help="Your existing backlinks sheet. Columns: Partnered Domain, Blog (the page with the link), Anchored Text, Target URL, Status. Every row with a valid blog and target URL is added whatever its status; Tren checks each link hourly and flags the ones that aren't live."
              placeholder={"Partnered Domain\tBlog\tAnchored Text\tTarget URL\tStatus"}
            />
          </Module>
        ) : (
          <Module title="Their requests" count={requests.length} flush meta={<span>Partners asking for their link on our sites</span>}>
            {requests.length === 0 ? (
              <Empty title="No open requests">When a partner asks us to place their link, Jev opens it here.</Empty>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr><th>Domain</th><th>Stage</th><th>Since</th><th>Thread</th><th>Move on</th></tr>
                  </thead>
                  <tbody>
                    {requests.map((r) => (
                      <tr key={r.id}>
                        <td><a href={`/inventory/${r.siteId}`} style={{ fontWeight: 600 }}>{r.domain}</a></td>
                        <td><span className={`tag ${r.stage === "AGREED" ? "tag-ink" : ""}`}>{r.stage === "ASKED" ? "They asked" : "We agreed"}</span></td>
                        <td className="num" style={{ textAlign: "left" }}>{r.since.toLocaleDateString()}</td>
                        <td>{thread(r)}</td>
                        <td>
                          <span className="inline">
                            {r.stage === "ASKED" && (
                              <form action={setPartnerRequestStageAction.bind(null, r.id, "AGREED", false)}><button type="submit">Agree</button></form>
                            )}
                            <form action={setPartnerRequestStageAction.bind(null, r.id, "PLACED", true)}>
                              <button type="submit" className="btn-primary" title="We placed it for free: +1 favour, they owe us">Placed · they owe us</button>
                            </form>
                            <form action={setPartnerRequestStageAction.bind(null, r.id, "PLACED", false)}>
                              <button type="submit" title="Placed as part of a swap or for cash: no favour">Placed · no favour</button>
                            </form>
                            <form action={setPartnerRequestStageAction.bind(null, r.id, "DECLINED", false)}><button type="submit" className="btn-quiet">Decline</button></form>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Module>
        )}
      </div>
    </>
  );
}
