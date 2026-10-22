import { and, asc, ilike, or, sql } from "drizzle-orm";
import { requireMember } from "@/auth";
import { withTenant } from "@/db";
import { inventorySites } from "@/db/schema";
import { MessageSquareText, Search, TriangleAlert } from "lucide-react";
import { Empty, favourText, label, Module, PageHead } from "../ui";
import { importInventoryAction, importPaidListAction } from "./actions";
import { ImportForm } from "./ImportForm";

const favorBalance = sql<number>`coalesce((select sum(delta) from favor_entries f where f.site_id = inventory_sites.id), 0)::int`;
// Primary thread, else the most recent one.
const showThreadId = sql<string | null>`(select st.thread_id from site_threads st join email_threads t on t.id = st.thread_id where st.site_id = inventory_sites.id order by st.is_primary desc, t.last_message_at desc limit 1)`;
const threadCount = sql<number>`(select count(*) from site_threads st where st.site_id = inventory_sites.id)::int`;

export default async function InventoryPage({ searchParams }: { searchParams: Promise<{ q?: string; review?: string }> }) {
  const member = await requireMember();
  const { q, review } = await searchParams;

  const { sites, counts } = await withTenant(member.tenantId, async (tx) => ({
    sites: await tx
      .select({
        id: inventorySites.id,
        domain: inventorySites.domain,
        dr: inventorySites.dr,
        traffic: inventorySites.traffic,
        region: inventorySites.region,
        niches: inventorySites.niches,
        nicheNeedsReview: inventorySites.nicheNeedsReview,
        threadNeedsReview: inventorySites.threadNeedsReview,
        insertionPolicy: inventorySites.insertionPolicy,
        insertionFee: inventorySites.insertionFee,
        policyNeedsReview: inventorySites.policyNeedsReview,
        discoveryState: inventorySites.discoveryState,
        favorBalance,
        threadCount,
        showThreadId,
      })
      .from(inventorySites)
      .where(
        and(
          q ? ilike(inventorySites.domain, `%${q}%`) : undefined,
          review ? or(sql`${inventorySites.nicheNeedsReview}`, sql`${inventorySites.threadNeedsReview}`, sql`${inventorySites.policyNeedsReview}`) : undefined,
        ),
      )
      .orderBy(asc(inventorySites.domain))
      .limit(500),
    counts: (
      await tx
        .select({
          total: sql<number>`count(*)::int`,
          pending: sql<number>`count(*) filter (where discovery_state = 'PENDING')::int`,
          review: sql<number>`count(*) filter (where niche_needs_review or thread_needs_review or policy_needs_review)::int`,
          noMetrics: sql<number>`count(*) filter (where dr is null)::int`,
        })
        .from(inventorySites)
    )[0]!,
  }));

  return (
    <>
      <PageHead
        title="Inventory"
        sub={
          <>
            {counts.total} domains · {counts.pending} still searching inboxes ·{" "}
            <a href="?review=1">{counts.review} need review</a>
          </>
        }
      />
      <div className="mosaic">
        {counts.noMetrics > 0 && (
          <p className="notice span-12" role="status">
            <TriangleAlert aria-hidden />
            <span className="grow">
              <strong>{counts.noMetrics} domain{counts.noMetrics === 1 ? "" : "s"} found in your inbox have no DR, traffic or region.</strong>{" "}
              Upload your inventory sheet with these domains to fill them in; campaigns can't filter on metrics they don't have.
            </span>
          </p>
        )}
        <Module title="Domains" count={sites.length} span={9} flush meta={review ? <a href="/inventory">Show all</a> : undefined}>
          <form className="toolbar" style={{ padding: 12, borderBottom: "1px solid var(--line)" }}>
            <input type="search" name="q" defaultValue={q} placeholder="Search domains" aria-label="Search domains" />
            <button type="submit"><Search aria-hidden /> Search</button>
          </form>
          {sites.length === 0 ? (
            <Empty title={q || review ? "No domains match" : "No domains yet"}>{!q && !review && "Import your inventory sheet to start."}</Empty>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Domain</th><th className="num">DR</th><th className="num">Traffic</th><th>Region</th><th>Niches</th><th>Favours</th><th>Sells</th><th className="num">Fee</th><th className="num">Threads</th><th>Thread</th><th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {sites.map((s) => (
                    <tr key={s.id}>
                      <td><a href={`/inventory/${s.id}`} style={{ fontWeight: 600 }}>{s.domain}</a></td>
                      <td className="num">{s.dr ?? "—"}</td>
                      <td className="num">{s.traffic?.toLocaleString() ?? "—"}</td>
                      <td>{s.region ?? "—"}</td>
                      <td>{s.niches.join(", ") || "—"}</td>
                      <td>{s.favorBalance === 0 ? <span className="muted">—</span> : <span className={`tag ${s.favorBalance > 0 ? "tag-ok" : "tag-warn"}`}>{favourText(s.favorBalance)}</span>}</td>
                      <td>{s.insertionPolicy === "UNKNOWN" ? <span className="muted">—</span> : <span className={`tag ${s.insertionPolicy === "SWAPS_ONLY" ? "tag-gray" : "tag-ink"}`}>{label(s.insertionPolicy)}</span>}</td>
                      <td className="num">{s.insertionFee === null ? "—" : `$${s.insertionFee}`}</td>
                      <td className="num">{s.discoveryState === "PENDING" ? <span className="muted">searching</span> : s.threadCount}</td>
                      <td>
                        {s.showThreadId ? (
                          <a className="inline" href={`/inbox/${s.showThreadId}`}><MessageSquareText size={14} aria-hidden /> Show thread</a>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td>
                        {s.nicheNeedsReview || s.threadNeedsReview || s.policyNeedsReview ? (
                          <span className="tag tag-red-line">Review {s.nicheNeedsReview ? "niche" : s.threadNeedsReview ? "thread" : "policy"}</span>
                        ) : (
                          <span className="tag tag-gray">OK</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Module>
        <Module title="Import" span={3}>
          <ImportForm
            action={importInventoryAction}
            help="Upload a CSV, or paste rows from Google Sheets. Required columns: domain, DR, traffic, region, industry. Optional: DA, has favour (yes/no), favour count."
            placeholder={"domain\tDR\ttraffic\tregion\tindustry"}
          />
          <h3 style={{ margin: "20px 0 8px" }}>Paid insertion list</h3>
          <ImportForm
            action={importPaidListAction}
            help="Domains that sell paid link insertions, with the fee they charge us. Columns: domain, fee. Re-uploading updates the fee."
            placeholder={"domain\tfee"}
          />
        </Module>
      </div>
    </>
  );
}
