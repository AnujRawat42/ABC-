import { randomUUID } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { createCampaign } from "@/campaigns/campaigns";
import { withTenant } from "@/db";
import { inventorySites, linkChecks, placements, tasks } from "@/db/schema";
import type { PageFetch } from "@/monitoring/link-check";
import { checkLiveLinks } from "@/monitoring/monitor";
import { seedTenant } from "./seed";

describe("checkLiveLinks", () => {
  test("records each check and raises one LINK_LOST per lost streak", async () => {
    const tenant = await seedTenant();
    const liveUrl = `https://partner-${randomUUID()}.com/post`;
    const campaignId = await createCampaign(
      tenant.tenantId,
      { clientName: "A", clientWebsite: `https://${randomUUID()}.com`, name: "A", partners: [] },
    );
    await withTenant(tenant.tenantId, async (tx) => {
      const [s] = await tx.insert(inventorySites).values({ tenantId: tenant.tenantId, domain: "partner.com", dr: 1, traffic: 1, region: "US", rawIndustry: "", niches: ["AI"] }).returning();
      await tx.insert(placements).values({ tenantId: tenant.tenantId, campaignId, siteId: s!.id, outreachType: "CASH_OFFER", stage: "LIVE", liveUrl, anchorText: "a", backlinkUrl: "https://client.com/video" });
    });
    const linked = `<a href="https://client.com/video">a</a>`;
    let current: PageFetch = { status: 200, headers: new Headers(), html: linked, pageUrl: liveUrl };
    const fetchPage = async (url: string): Promise<PageFetch> =>
      url === liveUrl ? current : { status: null, headers: new Headers(), html: "", pageUrl: url };
    const run = async (page: Partial<PageFetch>) => {
      current = { ...current, ...page };
      await checkLiveLinks(fetchPage, fetchPage);
    };

    await run({ html: linked });
    await run({ html: "<p>edited</p>" });
    await run({ html: "<p>edited</p>" });
    await run({ status: 403, html: "" });
    await run({ status: 200, html: linked });
    await run({ html: "<p>edited</p>" });

    const state = await withTenant(tenant.tenantId, async (tx) => ({
      results: (await tx.select({ result: linkChecks.result }).from(linkChecks).orderBy(asc(linkChecks.checkedAt))).map((c) => c.result),
      lostTasks: (await tx.select().from(tasks).where(eq(tasks.type, "LINK_LOST"))).length,
    }));
    expect(state).toEqual({ results: ["OK", "MISSING", "MISSING", "BLOCKED", "OK", "MISSING"], lostTasks: 2 });
  });
});

describe("browser recheck", () => {
  async function livePlacement() {
    const tenant = await seedTenant();
    const liveUrl = `https://partner-${randomUUID()}.com/post`;
    const campaignId = await createCampaign(
      tenant.tenantId,
      { clientName: "A", clientWebsite: `https://${randomUUID()}.com`, name: "A", partners: [] },
    );
    await withTenant(tenant.tenantId, async (tx) => {
      const [s] = await tx.insert(inventorySites).values({ tenantId: tenant.tenantId, domain: "partner.com", dr: 1, traffic: 1, region: "US", rawIndustry: "", niches: ["AI"] }).returning();
      await tx.insert(placements).values({ tenantId: tenant.tenantId, campaignId, siteId: s!.id, outreachType: "CASH_OFFER", stage: "LIVE", liveUrl, anchorText: "a", backlinkUrl: "https://client.com/video" });
    });
    return { tenantId: tenant.tenantId, liveUrl };
  }
  const page = (status: number | null, html: string, pageUrl: string): PageFetch => ({ status, headers: new Headers(), html, pageUrl });
  const linked = `<a href="https://client.com/video">a</a>`;

  test("only failed plain checks go to the browser, and the browser's verdict is what counts", async () => {
    const blocked = await livePlacement();
    const gone = await livePlacement();
    const fine = await livePlacement();
    const browserCalls: string[] = [];
    const http = async (url: string) =>
      url === blocked.liveUrl ? page(403, "", url) : url === gone.liveUrl ? page(200, "<p>edited</p>", url) : url === fine.liveUrl ? page(200, linked, url) : page(null, "", url);
    const browser = async (url: string) => {
      browserCalls.push(url);
      return url === blocked.liveUrl ? page(200, linked, url) : page(200, "<p>edited</p>", url);
    };

    await checkLiveLinks(http, browser);

    const stateOf = (tenantId: typeof blocked.tenantId) =>
      withTenant(tenantId, async (tx) => ({
        results: (await tx.select({ result: linkChecks.result }).from(linkChecks)).map((c) => c.result),
        lostTasks: (await tx.select().from(tasks).where(eq(tasks.type, "LINK_LOST"))).length,
      }));
    expect({
      browserCalls: browserCalls.filter((u) => [blocked.liveUrl, gone.liveUrl, fine.liveUrl].includes(u)).sort(),
      blocked: await stateOf(blocked.tenantId),
      gone: await stateOf(gone.tenantId),
      fine: await stateOf(fine.tenantId),
    }).toEqual({
      browserCalls: [blocked.liveUrl, gone.liveUrl].sort(),
      blocked: { results: ["OK"], lostTasks: 0 },
      gone: { results: ["MISSING"], lostTasks: 1 },
      fine: { results: ["OK"], lostTasks: 0 },
    });
  });
});
