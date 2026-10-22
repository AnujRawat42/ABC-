import { eq, sql } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { withTenant } from "@/db";
import { favorEntries, inventorySites, placements } from "@/db/schema";
import type { InventoryRow } from "@/inventory/csv";
import { addDomainsToInventory, importBacklinks, importInventory, importPaidList } from "@/inventory/import";
import { fakeJev } from "./fake-jev";
import { seedTenant } from "./seed";

const NICHE_FOR: Record<string, [string, number]> = {
  saas: ["SaaS/Software", 0.97],
  ai: ["AI", 0.95],
  lifestyle: ["Lifestyle", 0.6],
};
const jev = fakeJev((question, state) => {
  const i = Number(question.match(/labels\[(\d+)\]/)![1]);
  const [choice, confidence] = NICHE_FOR[(state as { labels: string[] }).labels[i]!]!;
  return { choice, confidence };
});

const row = (domain: string, rawIndustry: string, favourCount = 0, dr = 50): InventoryRow => ({
  domain, dr, da: null, traffic: 1000, region: "US", rawIndustry, favourCount,
});

async function snapshot(tenantId: Awaited<ReturnType<typeof seedTenant>>["tenantId"]) {
  return withTenant(tenantId, (tx) =>
    tx
      .select({
        domain: inventorySites.domain,
        dr: inventorySites.dr,
        niches: inventorySites.niches,
        nicheNeedsReview: inventorySites.nicheNeedsReview,
        discoveryState: inventorySites.discoveryState,
        favorBalance: sql<number>`coalesce((select sum(delta) from favor_entries f where f.site_id = inventory_sites.id), 0)::int`,
      })
      .from(inventorySites)
      .orderBy(inventorySites.domain),
  );
}

describe("importInventory", () => {
  test("creates sites with Jev-mapped niches and opening favours", async () => {
    const { tenantId } = await seedTenant();

    const result = await importInventory(tenantId, [row("alpha.com", "SaaS, AI", 3), row("beta.io", "Lifestyle")], jev);

    expect({ result, sites: await snapshot(tenantId) }).toEqual({
      result: { created: 2, updated: 0 },
      sites: [
        { domain: "alpha.com", dr: 50, niches: ["SaaS/Software", "AI"], nicheNeedsReview: false, discoveryState: "PENDING", favorBalance: 3 },
        { domain: "beta.io", dr: 50, niches: ["Lifestyle"], nicheNeedsReview: true, discoveryState: "PENDING", favorBalance: 0 },
      ],
    });
  });

  test("re-import updates metrics, keeps hand-fixed niches, and does not repeat opening favours", async () => {
    const { tenantId } = await seedTenant();
    await importInventory(tenantId, [row("alpha.com", "SaaS", 2)], jev);
    await withTenant(tenantId, (tx) =>
      tx.update(inventorySites).set({ niches: ["Tech"], nicheNeedsReview: false }).where(eq(inventorySites.domain, "alpha.com")),
    );

    const result = await importInventory(tenantId, [row("alpha.com", "SaaS", 2, 61)], jev);

    expect({ result, sites: await snapshot(tenantId) }).toEqual({
      result: { created: 0, updated: 1 },
      sites: [{ domain: "alpha.com", dr: 61, niches: ["Tech"], nicheNeedsReview: false, discoveryState: "PENDING", favorBalance: 2 }],
    });
  });

  test("favor ledger is append-only for the app", async () => {
    const { tenantId } = await seedTenant();
    await importInventory(tenantId, [row("alpha.com", "SaaS", 1)], jev);

    await expect(withTenant(tenantId, (tx) => tx.update(favorEntries).set({ delta: 100 }))).rejects.toThrow();
    await expect(withTenant(tenantId, (tx) => tx.delete(favorEntries))).rejects.toThrow();
  });
});

describe("addDomainsToInventory", () => {
  test("adds unknown domains with blank metrics for discovery, leaves known ones alone, returns both", async () => {
    const { tenantId } = await seedTenant();
    await importInventory(tenantId, [row("known.com", "SaaS")], jev);

    const sites = await addDomainsToInventory(tenantId, ["known.com", "new.com"]);
    const stored = await withTenant(tenantId, (tx) =>
      tx
        .select({ domain: inventorySites.domain, dr: inventorySites.dr, discoveryState: inventorySites.discoveryState })
        .from(inventorySites)
        .orderBy(inventorySites.domain),
    );

    expect({ returned: sites.map((s) => s.domain).sort(), stored }).toEqual({
      returned: ["known.com", "new.com"],
      stored: [
        { domain: "known.com", dr: 50, discoveryState: "PENDING" },
        { domain: "new.com", dr: null, discoveryState: "PENDING" },
      ],
    });
  });
});

describe("importBacklinks", () => {
  test("each sheet row becomes a monitored LIVE link on its partner domain; re-uploading adds nothing twice", async () => {
    const { tenantId } = await seedTenant();
    await importInventory(tenantId, [row("known.com", "SaaS")], jev);
    const rows = [
      { domain: "known.com", liveUrl: "https://known.com/a", backlinkUrl: "https://client.io/", anchorText: "client" },
      { domain: "new.com", liveUrl: "https://new.com/b", backlinkUrl: "https://client.io/x", anchorText: "" },
    ];

    const first = await importBacklinks(tenantId, rows);
    const again = await importBacklinks(tenantId, rows);
    const stored = await withTenant(tenantId, (tx) =>
      tx
        .select({ domain: inventorySites.domain, stage: placements.stage, campaignId: placements.campaignId, liveUrl: placements.liveUrl, anchorText: placements.anchorText })
        .from(placements)
        .innerJoin(inventorySites, eq(inventorySites.id, placements.siteId))
        .orderBy(inventorySites.domain),
    );

    expect({ first, again, stored }).toEqual({
      first: { added: 2 },
      again: { added: 0 },
      stored: [
        { domain: "known.com", stage: "LIVE", campaignId: null, liveUrl: "https://known.com/a", anchorText: "client" },
        { domain: "new.com", stage: "LIVE", campaignId: null, liveUrl: "https://new.com/b", anchorText: "" },
      ],
    });
  });

  test("a link added by hand keeps its live-since date", async () => {
    const { tenantId } = await seedTenant();
    const liveAt = new Date("2026-10-15T00:00:00Z");

    await importBacklinks(tenantId, [{ domain: "hand.com", liveUrl: "https://hand.com/p", backlinkUrl: "https://client.io/", anchorText: "x", liveAt }]);
    const stored = await withTenant(tenantId, (tx) => tx.select({ stage: placements.stage, liveAt: placements.liveAt }).from(placements));

    expect(stored).toEqual([{ stage: "LIVE", liveAt }]);
  });
});


describe("importPaidList", () => {
  test("marks listed domains as sellers with their fee, set by the team; unknown domains are added; re-upload updates the fee", async () => {
    const { tenantId } = await seedTenant();
    await importInventory(tenantId, [row("alpha.com", "SaaS")], jev);

    await importPaidList(tenantId, [{ domain: "alpha.com", fee: 80 }, { domain: "new.io", fee: 50 }]);
    await importPaidList(tenantId, [{ domain: "alpha.com", fee: 95 }]);
    const sites = await withTenant(tenantId, (tx) =>
      tx
        .select({ domain: inventorySites.domain, dr: inventorySites.dr, policy: inventorySites.insertionPolicy, fee: inventorySites.insertionFee, source: inventorySites.policySource, review: inventorySites.policyNeedsReview })
        .from(inventorySites)
        .orderBy(inventorySites.domain),
    );

    expect(sites).toEqual([
      { domain: "alpha.com", dr: 50, policy: "SELLS_ONLY", fee: 95, source: "manual", review: false },
      { domain: "new.io", dr: null, policy: "SELLS_ONLY", fee: 50, source: "manual", review: false },
    ]);
  });
});
