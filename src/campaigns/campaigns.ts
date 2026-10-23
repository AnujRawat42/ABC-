import { and, eq, inArray, sql } from "drizzle-orm";
import { withTenant, type TenantId, type TenantTx } from "@/db";
import { campaigns, chainEvents, chainNodes, clients, favorEntries, linkChecks, placementOffers, placements, siteThreads, tasks } from "@/db/schema";
import { addDomainsToInventory } from "@/inventory/import";
import type { PlacementUpdate, Stage } from "./rules";

export type CampaignInput = {
  clientName: string;
  clientWebsite: string;
  name: string;
  partners: string[]; // the B domains the client picked (§21.2)
};

export async function createCampaign(tenantId: TenantId, input: CampaignInput): Promise<string> {
  const id = await withTenant(tenantId, async (tx) => {
    const [existing] = await tx.select({ id: clients.id }).from(clients).where(sql`rtrim(${clients.website}, '/') = ${input.clientWebsite}`);
    const clientId = existing?.id ?? (await tx.insert(clients).values({ tenantId, name: input.clientName, website: input.clientWebsite }).returning())[0]!.id;
    const [campaign] = await tx
      .insert(campaigns)
      .values({ tenantId, clientId, name: input.name })
      .returning({ id: campaigns.id });
    return campaign!.id;
  });
  await addPartners(tenantId, id, input.partners);
  return id;
}

// Removes the campaign and everything hanging off its placements. The favour ledger is append-only, so a link it points at blocks the delete.
export async function deleteCampaign(tenantId: TenantId, campaignId: string): Promise<{ deleted: true } | { deleted: false; reason: string }> {
  return withTenant(tenantId, async (tx) => {
    const ids = (await tx.select({ id: placements.id }).from(placements).where(eq(placements.campaignId, campaignId))).map((p) => p.id);
    if (ids.length) {
      const [entry] = await tx.select({ id: favorEntries.id }).from(favorEntries).where(inArray(favorEntries.placementId, ids)).limit(1);
      if (entry) return { deleted: false, reason: "A favour ledger entry points at one of its links, and the ledger can't be edited." };
      await tx.delete(linkChecks).where(inArray(linkChecks.placementId, ids));
      await tx.delete(tasks).where(inArray(tasks.placementId, ids));
      await tx.delete(placementOffers).where(inArray(placementOffers.placementId, ids));
      await tx.delete(chainEvents).where(inArray(chainEvents.placementId, ids));
      await tx.delete(chainNodes).where(inArray(chainNodes.placementId, ids));
      await tx.delete(placements).where(inArray(placements.id, ids));
    }
    await tx.delete(campaigns).where(eq(campaigns.id, campaignId));
    return { deleted: true as const };
  });
}

export type LinkDetails = { pricePerLink: number | null; anchorText: string; backlinkUrl: string; blogUrl: string | null };

// The client's price and link for one B, filled in on the canvas (§21.2).
export async function setLinkDetails(tx: TenantTx, placementId: string, link: LinkDetails): Promise<void> {
  await tx.update(placements).set(link).where(eq(placements.id, placementId));
}

export const favorBalanceOf = sql<number>`coalesce((select sum(delta) from favor_entries f where f.site_id = inventory_sites.id), 0)::int`;

// Each B becomes a DRAFTED placement on its primary thread. Domains not in inventory are added; discovery finds their threads.
export async function addPartners(tenantId: TenantId, campaignId: string, partners: string[]): Promise<void> {
  if (partners.length === 0) return;
  const sites = await addDomainsToInventory(tenantId, partners);
  const siteOf = new Map(sites.map((s) => [s.domain, s.id]));
  await withTenant(tenantId, async (tx) => {
    const [campaign] = await tx.select().from(campaigns).where(eq(campaigns.id, campaignId));
    if (!campaign) throw new Error("Campaign not found");
    const primaries = new Map(
      (
        await tx
          .select({ siteId: siteThreads.siteId, threadId: siteThreads.threadId })
          .from(siteThreads)
          .where(and(eq(siteThreads.isPrimary, true), inArray(siteThreads.siteId, sites.map((s) => s.id))))
      ).map((r) => [r.siteId, r.threadId]),
    );
    await tx
      .insert(placements)
      .values(
        partners.map((domain) => {
          const siteId = siteOf.get(domain)!;
          return {
            tenantId,
            campaignId,
            siteId,
            threadId: primaries.get(siteId) ?? null,
            anchorText: campaign.anchorText,
            backlinkUrl: campaign.backlinkUrl,
            blogUrl: campaign.blogUrl,
          };
        }),
      )
      .onConflictDoNothing();
  });
}

export async function applyPlacementUpdate(
  tx: TenantTx,
  placement: { id: string; stage: Stage },
  update: PlacementUpdate & { swapCost?: number },
): Promise<void> {
  await tx
    .update(placements)
    .set({
      ...update,
      ...(update.stage && update.stage !== placement.stage && { stageChangedAt: new Date() }),
      ...(update.stage === "LIVE" && { liveAt: sql`coalesce(${placements.liveAt}, now())` }),
    })
    .where(eq(placements.id, placement.id));
}
