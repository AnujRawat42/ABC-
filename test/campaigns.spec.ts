import { asc, eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { addPartners, createCampaign, deleteCampaign, setLinkDetails, type CampaignInput } from "@/campaigns/campaigns";
import { SINGLE_ABC } from "@/campaigns/rules";
import { withTenant, type TenantId } from "@/db";
import { campaigns, chainEvents, chainNodes, clients, emailThreads, favorEntries, inventorySites, linkChecks, placementOffers, placements, siteThreads, tasks } from "@/db/schema";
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

describe("single ABC campaign", () => {
  test("one domain from an existing client lands in a campaign named Single ABC without a second client", async () => {
    const { tenantId } = await seedTenant();
    await createCampaign(tenantId, input(["alpha.com"]));

    const id = await createCampaign(tenantId, { ...input(["solo.io"]), name: SINGLE_ABC });

    const [c] = await withTenant(tenantId, (tx) => tx.select({ name: campaigns.name }).from(campaigns).where(eq(campaigns.id, id)));
    const domains = await withTenant(tenantId, (tx) => tx.select({ domain: inventorySites.domain }).from(placements).innerJoin(inventorySites, eq(inventorySites.id, placements.siteId)).where(eq(placements.campaignId, id)));
    expect({ campaign: c, domains, clients: (await withTenant(tenantId, (tx) => tx.select().from(clients))).length }).toEqual({
      campaign: { name: "Single ABC" },
      domains: [{ domain: "solo.io" }],
      clients: 1,
    });
  });
});

describe("createCampaign client match", () => {
  test("a stored website with a trailing slash still matches the same site typed without it", async () => {
    const { tenantId } = await seedTenant();
    await withTenant(tenantId, (tx) => tx.insert(clients).values({ tenantId, name: "Pollo AI", website: "https://pollo.ai/" }));

    await createCampaign(tenantId, input([]));

    expect((await withTenant(tenantId, (tx) => tx.select().from(clients))).length).toBe(1);
  });
});

describe("deleteCampaign", () => {
  const counts = (tenantId: TenantId) =>
    withTenant(tenantId, async (tx) => ({
      campaigns: (await tx.select().from(campaigns)).length,
      placements: (await tx.select().from(placements)).length,
      chainNodes: (await tx.select().from(chainNodes)).length,
      chainEvents: (await tx.select().from(chainEvents)).length,
      offers: (await tx.select().from(placementOffers)).length,
      tasks: (await tx.select().from(tasks)).length,
      linkChecks: (await tx.select().from(linkChecks)).length,
      clients: (await tx.select().from(clients)).length,
      sites: (await tx.select().from(inventorySites)).length,
    }));

  async function campaignWithHistory(tenantId: TenantId) {
    const id = await createCampaign(tenantId, input(["alpha.com"]));
    await withTenant(tenantId, async (tx) => {
      const [p] = await tx.select().from(placements).where(eq(placements.campaignId, id));
      const placementId = p!.id;
      const [node] = await tx.insert(chainNodes).values({ tenantId, placementId, siteId: p!.siteId, kind: "SELLER", status: "ASKING" }).returning();
      await tx.insert(chainEvents).values({ tenantId, placementId, nodeId: node!.id, text: "asked" });
      await tx.insert(placementOffers).values({ tenantId, placementId, siteId: p!.siteId });
      await tx.insert(tasks).values({ tenantId, type: "FOLLOW_UP_OPERATION", dedupeKey: "t1", placementId });
      await tx.insert(linkChecks).values({ tenantId, placementId, result: "OK" });
    });
    return id;
  }

  test("removes the campaign with its placements, chain, tasks and link checks; keeps the client and the inventory domain", async () => {
    const { tenantId } = await seedTenant();
    const id = await campaignWithHistory(tenantId);

    const result = await deleteCampaign(tenantId, id);

    expect({ result, counts: await counts(tenantId) }).toEqual({
      result: { deleted: true },
      counts: { campaigns: 0, placements: 0, chainNodes: 0, chainEvents: 0, offers: 0, tasks: 0, linkChecks: 0, clients: 1, sites: 1 },
    });
  });

  test("refuses, and changes nothing, when a favour ledger entry points at one of its links", async () => {
    const { tenantId } = await seedTenant();
    const id = await campaignWithHistory(tenantId);
    await withTenant(tenantId, async (tx) => {
      const [p] = await tx.select().from(placements);
      await tx.insert(favorEntries).values({ tenantId, siteId: p!.siteId, delta: 1, source: "GIVEN", placementId: p!.id });
    });
    const before = await counts(tenantId);

    const result = await deleteCampaign(tenantId, id);

    expect({ deleted: result.deleted, counts: await counts(tenantId) }).toEqual({ deleted: false, counts: before });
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
