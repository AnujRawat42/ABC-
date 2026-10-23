import { asc, eq, inArray } from "drizzle-orm";
import { notFound } from "next/navigation";
import { requireMember } from "@/auth";
import { placementProfit } from "@/campaigns/rules";
import { goalView } from "@/chains/chain";
import { withTenant } from "@/db";
import { campaigns, chainNodes, clients, inventorySites, placements } from "@/db/schema";
import { Empty, Module, PageHead, StageTag } from "../../ui";
import { DeleteCampaignButton } from "../DeleteCampaignButton";
import { AddPartnersForm } from "./AddPartnersForm";

const UUID = /^[0-9a-f-]{36}$/i;
const LOST = ["DECLINED", "NO_RESPONSE", "LINK_LOST"];

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const member = await requireMember();
  const { id } = await params;
  if (!UUID.test(id)) notFound();

  const data = await withTenant(member.tenantId, async (tx) => {
    const [campaign] = await tx
      .select({ campaign: campaigns, client: clients.name })
      .from(campaigns)
      .innerJoin(clients, eq(clients.id, campaigns.clientId))
      .where(eq(campaigns.id, id));
    if (!campaign) return null;
    return {
      ...campaign,
      placements: await tx
        .select({
          id: placements.id,
          domain: inventorySites.domain,
          threadId: placements.threadId,
          stage: placements.stage,
          pricePerLink: placements.pricePerLink,
          partnerCost: placements.partnerCost,
          swapCost: placements.swapCost,
          liveUrl: placements.liveUrl,
        })
        .from(placements)
        .innerJoin(inventorySites, eq(inventorySites.id, placements.siteId))
        .where(eq(placements.campaignId, id))
        .orderBy(asc(inventorySites.domain)),
      chainNodes: await tx
        .select()
        .from(chainNodes)
        .where(inArray(chainNodes.placementId, tx.select({ id: placements.id }).from(placements).where(eq(placements.campaignId, id)))),
      inventory: await tx.select({ domain: inventorySites.domain }).from(inventorySites).orderBy(asc(inventorySites.domain)),
    };
  });
  if (!data) notFound();
  const { campaign, client } = data;
  const active = data.placements.filter((p) => !LOST.includes(p.stage));
  const live = active.filter((p) => p.stage === "LIVE");
  const sum = (ps: typeof active, f: (p: (typeof active)[number]) => number) => ps.reduce((n, p) => n + f(p), 0);
  const chainOf = (p: (typeof data.placements)[number]) => goalView(p, data.chainNodes.filter((n) => n.placementId === p.id));
  const stalled = data.placements.filter((p) => chainOf(p).status === "Stalled").length;

  return (
    <>
      <PageHead
        title={campaign.name}
        back={{ href: "/campaigns", label: "Campaigns" }}
        sub={
          <>
            {client}
          </>
        }
      >
        <DeleteCampaignButton id={campaign.id} name={campaign.name} domains={data.placements.length} label="Delete" />
      </PageHead>
      <div className="mosaic">
        <section className="module span-12" aria-label="Campaign figures">
          <dl className="figures">
            <div><dt>Live / domains</dt><dd className="figure">{live.length} / {active.length}</dd></div>
            <div><dt>Revenue, live</dt><dd className="figure">${sum(live, (p) => p.pricePerLink ?? 0)}</dd></div>
            <div><dt>Profit, live</dt><dd className="figure">${sum(live, placementProfit)}</dd></div>
            <div><dt>Revenue if all go live</dt><dd className="figure">${sum(active, (p) => p.pricePerLink ?? 0)}</dd></div>
            <div><dt>Chains stalled</dt><dd className={`figure${stalled ? " red" : ""}`}>{stalled}</dd></div>
          </dl>
        </section>

        <Module title="Domains" count={data.placements.length} span={8} flush>
          {data.placements.length === 0 ? (
            <Empty title="No domains yet">Add the domains the client picked; each gets its own chain.</Empty>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>Domain</th><th className="num">Price</th><th>Chain</th><th>Waiting on</th><th>Stage</th><th className="num">Profit</th></tr>
                </thead>
                <tbody>
                  {data.placements.map((p) => {
                    const chain = chainOf(p);
                    return (
                      <tr key={p.id}>
                        <td>
                          <a href={`/placements/${p.id}`} style={{ fontWeight: 600 }}>{p.domain}</a>
                          {p.liveUrl && <> <a href={p.liveUrl} rel="noreferrer noopener" target="_blank" className="small">live</a></>}
                        </td>
                        <td className="num">{p.pricePerLink === null ? "—" : `$${p.pricePerLink}`}</td>
                        <td><span className={`tag ${chain.status === "Stalled" ? "tag-red" : chain.status === "Done" ? "tag-ok" : chain.status === "Invoice" ? "tag-red-line" : "tag-gray"}`}>{chain.status}</span></td>
                        <td className="small">{chain.waitingOn ?? "—"}</td>
                        <td><StageTag stage={p.stage} /></td>
                        <td className="num">${placementProfit(p)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Module>
        <Module title="Add domains" span={4}>
          <AddPartnersForm campaignId={campaign.id} domains={data.inventory.map((s) => s.domain)} />
        </Module>
      </div>
    </>
  );
}
