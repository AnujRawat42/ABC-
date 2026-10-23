import { desc, eq, sql } from "drizzle-orm";
import { requireMember } from "@/auth";
import { withTenant } from "@/db";
import { SINGLE_ABC } from "@/campaigns/rules";
import { campaigns, clients } from "@/db/schema";
import { Plus } from "lucide-react";
import { Empty, label, Module, PageHead } from "../ui";
import { DeleteCampaignButton } from "./DeleteCampaignButton";

export default async function CampaignsPage() {
  const member = await requireMember();
  const rows = await withTenant(member.tenantId, (tx) =>
    tx
      .select({
        id: campaigns.id,
        name: campaigns.name,
        client: clients.name,
        revenue: sql<number>`(select coalesce(sum(p.price_per_link), 0) from placements p where p.campaign_id = ${campaigns.id} and p.stage = 'LIVE')::int`,
        status: campaigns.status,
        live: sql<number>`(select count(*) from placements p where p.campaign_id = ${campaigns.id} and p.stage = 'LIVE')::int`,
        placed: sql<number>`(select count(*) from placements p where p.campaign_id = ${campaigns.id})::int`,
      })
      .from(campaigns)
      .innerJoin(clients, eq(clients.id, campaigns.clientId))
      .orderBy(desc(campaigns.createdAt)),
  );

  return (
    <>
      <PageHead title="Campaigns" sub="Client orders: the domains the client picked, each worked as a chain until the link is live.">
        <a className="btn" href="/campaigns/single"><Plus aria-hidden /> Single ABC</a>
        <a className="btn btn-primary" href="/campaigns/new"><Plus aria-hidden /> New campaign</a>
      </PageHead>
      <div className="mosaic">
        <Module title="All campaigns" count={rows.length} flush>
          {rows.length === 0 ? (
            <Empty title="No campaigns yet">
              <p style={{ marginBottom: 10 }}>A campaign holds one client order: the link, and the domains the client picked with a price for each.</p>
              <a className="btn btn-primary" href="/campaigns/new">Create the first one</a>
            </Empty>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>Campaign</th><th>Client</th><th className="num">Live / domains</th><th className="num">Revenue, live</th><th>Status</th><th></th></tr>
                </thead>
                <tbody>
                  {rows.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <a href={`/campaigns/${c.id}`} style={{ fontWeight: 600 }}>{c.name}</a>
                        {c.name === SINGLE_ABC && <> <span className="tag tag-gray">Single</span></>}
                      </td>
                      <td>{c.client}</td>
                      <td className="num">{c.live} / {c.placed}</td>
                      <td className="num">${c.revenue}</td>
                      <td><span className={`tag ${c.status === "OPEN" ? "tag-red-line" : "tag-gray"}`}>{label(c.status)}</span></td>
                      <td><DeleteCampaignButton id={c.id} name={c.name} domains={c.placed} /></td>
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
