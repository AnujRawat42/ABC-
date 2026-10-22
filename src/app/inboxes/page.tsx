import { asc } from "drizzle-orm";
import { requireMember } from "@/auth";
import { withTenant } from "@/db";
import { inboxes } from "@/db/schema";
import { Plus, ScanSearch, TriangleAlert } from "lucide-react";
import { answerInboxScanAction } from "./actions";
import { Empty, label, Module, PageHead } from "../ui";

const ERRORS: Record<string, string> = {
  state: "Sign-in check failed. Try again.",
  no_refresh_token: "Google did not grant offline access. Try again.",
  taken: "That mailbox is already connected to another workspace.",
};

export default async function InboxesPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const member = await requireMember();
  const { error } = await searchParams;
  const rows = await withTenant(member.tenantId, (tx) =>
    tx
      .select({ id: inboxes.id, email: inboxes.emailAddress, state: inboxes.syncState, lastSyncedAt: inboxes.lastSyncedAt, scan: inboxes.scanState })
      .from(inboxes)
      .orderBy(asc(inboxes.emailAddress)),
  );

  return (
    <>
      <PageHead title="Connected inboxes" sub="Outreach Gmail accounts Tren reads and sends from.">
        <a className="btn btn-primary" href="/api/gmail/connect"><Plus aria-hidden /> Connect a Gmail inbox</a>
      </PageHead>
      {error && (
        <p role="alert" className="notice" style={{ marginBottom: 12 }}>
          <TriangleAlert aria-hidden /> {ERRORS[error] ?? "Something went wrong. Try connecting again."}
        </p>
      )}
      <div className="mosaic">
        {rows
          .filter((r) => r.scan === "NOT_ASKED")
          .map((r) => (
            <form key={r.id} action={answerInboxScanAction.bind(null, r.id, true)} className="notice span-12" role="status">
              <ScanSearch aria-hidden />
              <span className="grow">
                <strong>Analyse {r.email}?</strong> Jev reads threads whose subject mentions potential, opportunity, link exchange,
                collaboration, backlink or placement, sorts them on the Desk, and adds partners who replied with interest to Inventory.
                Nothing is sent.
              </span>
              <button type="submit" className="btn-primary">Analyse inbox</button>
              <button type="submit" className="btn" formAction={answerInboxScanAction.bind(null, r.id, false)}>Skip</button>
            </form>
          ))}
        <Module title="Inboxes" count={rows.length} flush>
          {rows.length === 0 ? (
            <Empty title="No inbox connected yet">Connect each outreach Gmail account. Tren then offers to analyse it for partner threads.</Empty>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>Inbox</th><th>Status</th><th>Analysis</th><th>Last synced</th></tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.email}>
                      <td style={{ fontWeight: 600 }}>{r.email}</td>
                      <td>
                        {r.state === "AUTH_REVOKED" ? (
                          <span className="inline"><span className="tag tag-red">Disconnected</span><a href="/api/gmail/connect">Reconnect</a></span>
                        ) : (
                          <span className={`tag ${r.state === "ACTIVE" ? "tag-ok" : "tag-warn"}`}>{label(r.state)}</span>
                        )}
                      </td>
                      <td>
                        {r.scan === "PENDING" ? (
                          <span className="tag tag-warn">Analysing</span>
                        ) : r.scan === "DONE" ? (
                          <span className="tag tag-ok">Analysed</span>
                        ) : r.scan === "SKIPPED" ? (
                          <form action={answerInboxScanAction.bind(null, r.id, true)} className="inline">
                            <span className="muted">Skipped</span>
                            <button type="submit" className="btn-quiet">Analyse</button>
                          </form>
                        ) : (
                          <span className="muted">Not asked</span>
                        )}
                      </td>
                      <td className="num" style={{ textAlign: "left" }}>{r.lastSyncedAt?.toLocaleString() ?? "Never"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Module>
      </div>
    </>
  );
}
