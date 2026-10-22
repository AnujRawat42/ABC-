import { desc, eq, ne, sql } from "drizzle-orm";
import { requireMember } from "@/auth";
import { favorBalanceOf } from "@/campaigns/campaigns";
import { withTenant } from "@/db";
import { creditEntries, favorEntries, inventorySites, users } from "@/db/schema";
import { Empty, favourText, label, Module, PageHead } from "../ui";

export default async function LedgersPage() {
  const member = await requireMember();
  const data = await withTenant(member.tenantId, async (tx) => ({
    balances: await tx
      .select({ id: inventorySites.id, domain: inventorySites.domain, balance: favorBalanceOf })
      .from(inventorySites)
      .where(ne(favorBalanceOf, 0))
      .orderBy(desc(favorBalanceOf)),
    favors: await tx
      .select({ entry: favorEntries, domain: inventorySites.domain, by: users.name })
      .from(favorEntries)
      .innerJoin(inventorySites, eq(inventorySites.id, favorEntries.siteId))
      .leftJoin(users, eq(users.id, favorEntries.createdById))
      .orderBy(desc(favorEntries.createdAt))
      .limit(200),
    credits: await tx
      .select({ entry: creditEntries, by: users.name })
      .from(creditEntries)
      .leftJoin(users, eq(users.id, creditEntries.userId))
      .orderBy(desc(creditEntries.createdAt))
      .limit(200),
    creditBalance: (await tx.select({ b: sql<number>`coalesce(sum(${creditEntries.delta}), 0)::int` }).from(creditEntries))[0]!.b,
  }));
  const owedToUs = data.balances.filter((b) => b.balance > 0).reduce((sum, b) => sum + b.balance, 0);
  const weOwe = data.balances.filter((b) => b.balance < 0).reduce((sum, b) => sum - b.balance, 0);

  return (
    <>
      <PageHead title="Ledgers" sub="Append-only histories. Balances are sums of entries, never edited numbers." />
      <div className="mosaic">
        <section className="module span-12" aria-label="Balances">
          <dl className="figures">
            <div><dt>Favours owed to us</dt><dd className="figure">{owedToUs}</dd></div>
            <div><dt>Favours we owe</dt><dd className={`figure${weOwe ? " red" : ""}`}>{weOwe}</dd></div>
            <div><dt>Credit balance</dt><dd className={`figure${data.creditBalance < 0 ? " red" : ""}`}>{data.creditBalance}</dd></div>
          </dl>
        </section>

        <Module title="Favour balances" count={data.balances.length} span={4} flush>
          {data.balances.length === 0 ? (
            <Empty title="All even">No partner owes us and we owe nobody.</Empty>
          ) : (
            <ul className="rows">
              {data.balances.map((b) => (
                <li key={b.id}>
                  <a className="grow" href={`/inventory/${b.id}`}>{b.domain}</a>
                  <span className={`tag ${b.balance > 0 ? "tag-ok" : "tag-warn"}`}>{favourText(b.balance)}</span>
                </li>
              ))}
            </ul>
          )}
        </Module>

        <Module title="Favour history" count={data.favors.length} span={8} flush meta={<span>Latest 200</span>}>
          {data.favors.length === 0 ? (
            <Empty title="No favour entries yet">Imports, call-ins, swap settlements and adjustments are recorded here.</Empty>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>When</th><th>Domain</th><th className="num">Change</th><th>Source</th><th>Note</th><th>By</th></tr>
                </thead>
                <tbody>
                  {data.favors.map(({ entry, domain, by }) => (
                    <tr key={entry.id}>
                      <td className="num" style={{ textAlign: "left" }}>{entry.createdAt.toLocaleString()}</td>
                      <td>{domain}</td>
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
        </Module>

        <Module title="Credit history" count={data.credits.length} span={12} flush meta={<span>Latest 200</span>}>
          {data.credits.length === 0 ? (
            <Empty title="No credit entries yet">Every AI action and every purchase or refund is recorded here.</Empty>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>When</th><th className="num">Change</th><th>Reason</th><th>By</th></tr>
                </thead>
                <tbody>
                  {data.credits.map(({ entry, by }) => (
                    <tr key={entry.id}>
                      <td className="num" style={{ textAlign: "left" }}>{entry.createdAt.toLocaleString()}</td>
                      <td className="num">{entry.delta > 0 ? `+${entry.delta}` : entry.delta}</td>
                      <td><span className="tag tag-gray">{label(entry.reason)}</span>{entry.refEntryId && <span className="muted small"> refund</span>}</td>
                      <td>{by ?? "System"}</td>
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
