import { asc, desc, eq, inArray } from "drizzle-orm";
import { notFound } from "next/navigation";
import { requireMember } from "@/auth";
import { withTenant } from "@/db";
import { goalView } from "@/chains/chain";
import { replyHoursOf } from "@/chains/chains";
import { campaigns, chainNodes, clients, emailThreads, favorEntries, inboxes, inventorySites, placements, siteContacts, siteThreads, users } from "@/db/schema";
import { NICHES } from "@/inventory/niches";
import {
  addContact,
  addFavorAdjustment,
  rediscover,
  removeContact,
  setInsertionPolicy,
  setNiches,
  setPrimaryThread,
  setThreadInUse,
} from "../actions";
import { Plus, RefreshCw } from "lucide-react";
import { Empty, label, Module, PageHead } from "../../ui";

const UUID = /^[0-9a-f-]{36}$/i;

export default async function SitePage({ params }: { params: Promise<{ id: string }> }) {
  const member = await requireMember();
  const { id } = await params;
  if (!UUID.test(id)) notFound();

  const data = await withTenant(member.tenantId, async (tx) => {
    const [site] = await tx.select().from(inventorySites).where(eq(inventorySites.id, id));
    if (!site) return null;
    const chainPlacements = tx.selectDistinct({ id: chainNodes.placementId }).from(chainNodes).where(eq(chainNodes.siteId, id));
    return {
      site,
      replyHours: (await tx.select({ h: replyHoursOf }).from(inventorySites).where(eq(inventorySites.id, id)))[0]?.h ?? null,
      chains: await tx
        .select({ id: placements.id, stage: placements.stage, price: placements.pricePerLink, client: clients.name, b: inventorySites.domain })
        .from(placements)
        .innerJoin(campaigns, eq(campaigns.id, placements.campaignId))
        .innerJoin(clients, eq(clients.id, campaigns.clientId))
        .innerJoin(inventorySites, eq(inventorySites.id, placements.siteId))
        .where(inArray(placements.id, chainPlacements)),
      chainNodes: await tx.select().from(chainNodes).where(inArray(chainNodes.placementId, chainPlacements)),
      threads: await tx
        .select({
          id: emailThreads.id,
          subject: emailThreads.subject,
          lastMessageAt: emailThreads.lastMessageAt,
          tracked: emailThreads.tracked,
          isPrimary: siteThreads.isPrimary,
          inbox: inboxes.emailAddress,
        })
        .from(siteThreads)
        .innerJoin(emailThreads, eq(emailThreads.id, siteThreads.threadId))
        .innerJoin(inboxes, eq(inboxes.id, emailThreads.inboxId))
        .where(eq(siteThreads.siteId, id))
        .orderBy(desc(emailThreads.lastMessageAt)),
      contacts: await tx.select().from(siteContacts).where(eq(siteContacts.siteId, id)).orderBy(asc(siteContacts.email)),
      favors: await tx
        .select({ entry: favorEntries, by: users.name })
        .from(favorEntries)
        .leftJoin(users, eq(users.id, favorEntries.createdById))
        .where(eq(favorEntries.siteId, id))
        .orderBy(desc(favorEntries.createdAt)),
    };
  });
  if (!data) notFound();
  const { site, threads, contacts, favors, replyHours } = data;
  const chains = data.chains
    .map((c) => {
      const nodes = data.chainNodes.filter((n) => n.placementId === c.id);
      return { ...c, view: goalView({ stage: c.stage, pricePerLink: c.price }, nodes), mine: nodes.find((n) => n.siteId === site.id && n.status !== "BROKEN") };
    })
    .filter((c) => c.mine && !["Done", "Dropped"].includes(c.view.status));
  const balance = favors.reduce((sum, f) => sum + f.entry.delta, 0);

  return (
    <>
      <PageHead
        title={site.domain}
        back={{ href: "/inventory", label: "Inventory" }}
        sub={site.rawIndustry === null ? <>Found in your inbox. Upload your inventory sheet to add DR, traffic and region.</> : <>Sheet industry “{site.rawIndustry}”</>}
      />
      <div className="mosaic">
        <section className="module span-12" aria-label="Metrics">
          <dl className="figures">
            <div><dt>DR</dt><dd className="figure">{site.dr ?? "—"}</dd></div>
            {site.da !== null && <div><dt>DA</dt><dd className="figure">{site.da}</dd></div>}
            <div><dt>Traffic</dt><dd className="figure">{site.traffic?.toLocaleString() ?? "—"}</dd></div>
            <div><dt>Region</dt><dd className="figure">{site.region ?? "—"}</dd></div>
            <div><dt>Replies in</dt><dd className="figure">{replyHours === null ? "—" : replyHours < 48 ? `${Math.round(replyHours)}h` : `${Math.round(replyHours / 24)}d`}</dd></div>
            <div><dt>Favours</dt><dd className={`figure${balance < 0 ? " red" : ""}`}>{balance > 0 ? `+${balance}` : balance}</dd></div>
          </dl>
        </section>

        <Module title="Threads" count={threads.length} span={8} flush meta={site.threadNeedsReview ? <span className="tag tag-red">Confirm the primary thread</span> : undefined}>
          {site.discoveryState === "PENDING" && <p className="notice ok" style={{ margin: 12 }}>Searching connected inboxes for this domain…</p>}
          {threads.length === 0 && site.discoveryState === "DONE" ? (
            <Empty title="No threads found">No connected inbox has mail about this domain yet.</Empty>
          ) : (
            <ul className="rows">
              {threads.map((t) => (
                <li key={t.id} style={{ opacity: t.tracked ? 1 : 0.55 }}>
                  {t.isPrimary && <span className="tag tag-red">Primary</span>}
                  {!t.tracked && <span className="tag tag-gray">Not in use</span>}
                  <div className="grow">
                    <a className="title" href={`/inbox/${t.id}`}>{t.subject || "(no subject)"}</a>
                    <span className="muted small">{t.inbox} · {t.lastMessageAt.toLocaleDateString()}</span>
                  </div>
                  {t.tracked && !t.isPrimary && (
                    <form action={setPrimaryThread.bind(null, site.id, t.id)}>
                      <button type="submit">Make primary</button>
                    </form>
                  )}
                  <form action={setThreadInUse.bind(null, site.id, t.id, !t.tracked)}>
                    <button type="submit" className="btn-quiet">{t.tracked ? "Not in use" : "Use again"}</button>
                  </form>
                </li>
              ))}
            </ul>
          )}
          <form action={rediscover.bind(null, site.id)} style={{ padding: 12, borderTop: "1px solid var(--line)" }}>
            <button type="submit"><RefreshCw aria-hidden /> Search inboxes again</button>
          </form>
        </Module>

        <Module title="Contacts" count={contacts.length} span={4} flush>
          <ul className="rows">
            {contacts.map((c) => (
              <li key={c.id}>
                <div className="grow">
                  <span className="title">{c.email}</span>
                  <span className="muted small">{c.source === "THREAD" ? "Found in threads" : "Added by hand"}</span>
                </div>
                <form action={removeContact.bind(null, site.id, c.id)}>
                  <button type="submit" className="btn-quiet">Remove</button>
                </form>
              </li>
            ))}
          </ul>
          <form action={addContact.bind(null, site.id)} className="toolbar" style={{ padding: 12, borderTop: contacts.length ? "1px solid var(--line)" : 0 }}>
            <input type="email" name="email" required placeholder="partner@example.com" aria-label="Contact email" style={{ flex: "1 1 160px" }} />
            <button type="submit"><Plus aria-hidden /> Add</button>
          </form>
        </Module>

        <Module
          title="How they work"
          span={12}
          meta={site.policyNeedsReview ? <span className="tag tag-red">Confirm this</span> : site.policySource === "manual" ? <span className="tag tag-gray">Set by your team</span> : undefined}
        >
          <form action={setInsertionPolicy.bind(null, site.id)} className="toolbar">
            <label className="field">
              <span>Link insertions</span>
              <select name="policy" defaultValue={site.insertionPolicy}>
                <option value="UNKNOWN">Unknown</option>
                <option value="SELLS_ONLY">Sells only (no swaps)</option>
                <option value="HYBRID">Hybrid (sells, with their guidelines)</option>
                <option value="SWAPS_ONLY">Swaps only (doesn't sell)</option>
              </select>
            </label>
            <label className="field">
              <span>Fee per insertion (USD)</span>
              <input type="number" name="fee" min={0} step={1} defaultValue={site.insertionFee ?? ""} style={{ width: 140 }} />
            </label>
            <button type="submit" className="btn-primary">{site.policyNeedsReview ? "Confirm" : "Save"}</button>
            {site.policyThreadId && site.policySource === "jev" && (
              <span className="muted small">
                Read by Jev from <a href={`/inbox/${site.policyThreadId}`}>this thread</a>.
              </span>
            )}
          </form>
        </Module>

        <Module title="Active chains" count={chains.length} span={12} flush>
          {chains.length === 0 ? (
            <Empty title="Not in any open chain">When this partner is a step in an ABC chain, it shows here.</Empty>
          ) : (
            <ul className="rows">
              {chains.map((c) => (
                <li key={c.id}>
                  <div className="grow">
                    <a className="title" href={`/placements/${c.id}`}>{c.client} on {c.b}</a>
                    <span className="muted small">This partner: {label(c.mine!.status)}{c.mine!.fee !== null && ` · $${c.mine!.fee}`}</span>
                  </div>
                  <span className={`tag ${c.view.status === "Stalled" ? "tag-red" : "tag-gray"}`}>{c.view.status}</span>
                </li>
              ))}
            </ul>
          )}
        </Module>

        <Module title="Niches" span={12} meta={site.nicheNeedsReview ? <span className="tag tag-red">Check these</span> : undefined}>
          <form action={setNiches.bind(null, site.id)} style={{ display: "grid", gap: 12 }}>
            <div className="checks">
              {NICHES.map((n) => (
                <label key={n} className="check">
                  <input type="checkbox" name="niche" value={n} defaultChecked={site.niches.includes(n)} /> {n}
                </label>
              ))}
            </div>
            <div><button type="submit" className="btn-primary">Save niches</button></div>
          </form>
        </Module>

        <Module title="Favour ledger" span={12} flush meta={<strong>{balance > 0 ? `They owe us ${balance}` : balance < 0 ? `We owe them ${-balance}` : "Even"}</strong>}>
          {favors.length === 0 ? (
            <Empty title="No favours recorded">Favours appear here from imports, call-ins, swaps and adjustments.</Empty>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>When</th><th className="num">Change</th><th>Source</th><th>Note</th><th>By</th></tr>
                </thead>
                <tbody>
                  {favors.map(({ entry, by }) => (
                    <tr key={entry.id}>
                      <td className="num" style={{ textAlign: "left" }}>{entry.createdAt.toLocaleString()}</td>
                      <td className="num">{entry.delta > 0 ? `+${entry.delta}` : entry.delta}</td>
                      <td><span className="tag tag-gray">{label(entry.source)}</span></td>
                      <td>{entry.note}</td>
                      <td>{by ?? "System"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <form action={addFavorAdjustment.bind(null, site.id)} className="toolbar" style={{ padding: 12, borderTop: "1px solid var(--line)" }}>
            <label className="field">
              <span>Change (+ they owe us, − we owe them)</span>
              <input type="number" name="delta" step={1} required style={{ width: 120 }} />
            </label>
            <label className="field" style={{ flex: "1 1 220px" }}>
              <span>Reason</span>
              <input type="text" name="note" placeholder="e.g. placed their link on ours.io" />
            </label>
            <button type="submit">Record adjustment</button>
          </form>
        </Module>
      </div>
    </>
  );
}
