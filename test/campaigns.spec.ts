import { asc, eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { addPartners, createCampaign, setLinkDetails, type CampaignInput } from "@/campaigns/campaigns";
import { withTenant, type TenantId } from "@/db";
import { campaigns, clients, emailThreads, inventorySites, placements, siteThreads } from "@/db/schema";
import { seedTenant } from "./seed";

const input = (partners: CampaignInput["partners"]): CampaignInput => ({
  clientName: "Pollo AI",
  clientWebsite: "https://pollo.ai",
  name: "Pollo AI — October",
  partners,
});

async function siteWithThread(tenantId: TenantId, inboxId: string, domain: string) {
  return withTenant(tenantId, async (tx) => {
    const [s] = await tx.insert(inventorySites).values({ tenantId, domain }).returning();
    const [t] = await tx.insert(emailThreads).values({ tenantId, inboxId, gmailThreadId: domain, subject: domain, lastMessageAt: new Date() }).returning();
    await tx.insert(siteThreads).values({ tenantId, siteId: s!.id, threadId: t!.id, isPrimary: true });
    return t!.id;
  });
}

const placementRows = (tenantId: TenantId) =>
  withTenant(tenantId, (tx) =>
    tx
      .select({ domain: inventorySites.domain, price: placements.pricePerLink, stage: placements.stage, threadId: placements.threadId, anchor: placements.anchorText, backlink: placements.backlinkUrl, outreachType: placements.outreachType })
      .from(placements)
      .innerJoin(inventorySites, eq(inventorySites.id, placements.siteId))
      .orderBy(asc(inventorySites.domain)),
  );

describe("createCampaign", () => {
  test("each client-picked B becomes a DRAFTED placement without price or link, on its primary thread; unknown domains join inventory", async () => {
    const { tenantId, inboxId } = await seedTenant();
    const alphaThread = await siteWithThread(tenantId, inboxId, "alpha.com");

    const id = await createCampaign(tenantId, input(["alpha.com", "new.io"]));

    const [c] = await withTenant(tenantId, (tx) => tx.select({ name: campaigns.name, client: clients.name }).from(campaigns).innerJoin(clients, eq(clients.id, campaigns.clientId)).where(eq(campaigns.id, id)));
    expect({ campaign: c, placements: await placementRows(tenantId) }).toEqual({
      campaign: { name: "Pollo AI — October", client: "Pollo AI" },
      placements: [
        { domain: "alpha.com", price: null, stage: "DRAFTED", threadId: alphaThread, anchor: null, backlink: null, outreachType: null },
        { domain: "new.io", price: null, stage: "DRAFTED", threadId: null, anchor: null, backlink: null, outreachType: null },
      ],
    });
  });

  test("the same client is reused across campaigns", async () => {
    const { tenantId } = await seedTenant();

    await createCampaign(tenantId, input([]));
    await createCampaign(tenantId, input([]));

    expect((await withTenant(tenantId, (tx) => tx.select().from(clients))).length).toBe(1);
  });
});

describe("addPartners", () => {
  test("adds more B domains later; a domain already in the campaign is ignored", async () => {
    const { tenantId } = await seedTenant();
    const id = await createCampaign(tenantId, input(["alpha.com"]));

    await addPartners(tenantId, id, ["alpha.com", "beta.com"]);

    expect((await placementRows(tenantId)).map((p) => p.domain)).toEqual(["alpha.com", "beta.com"]);
  });
});

describe("setLinkDetails", () => {
  test("fills in the client's price and link on one placement only", async () => {
    const { tenantId } = await seedTenant();
    await createCampaign(tenantId, input(["alpha.com", "beta.com"]));
    const [alpha] = await withTenant(tenantId, (tx) =>
      tx.select({ id: placements.id }).from(placements).innerJoin(inventorySites, eq(inventorySites.id, placements.siteId)).where(eq(inventorySites.domain, "alpha.com")),
    );

    await withTenant(tenantId, (tx) => setLinkDetails(tx, alpha!.id, { pricePerLink: 180, anchorText: "AI video generator", backlinkUrl: "https://pollo.ai/video", blogUrl: null }));

    expect((await placementRows(tenantId)).map(({ domain, price, anchor, backlink }) => ({ domain, price, anchor, backlink }))).toEqual([
      { domain: "alpha.com", price: 180, anchor: "AI video generator", backlink: "https://pollo.ai/video" },
      { domain: "beta.com", price: null, anchor: null, backlink: null },
    ]);
  });
});
