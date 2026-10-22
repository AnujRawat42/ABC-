import { choice } from "@typesafe-ai/sdk";
import { eq, inArray, sql } from "drizzle-orm";
import { withTenant, type TenantId } from "@/db";
import { favorEntries, inventorySites, placements } from "@/db/schema";
import { askJev, forEachConcurrently, JEV_AUTO, JEV_CONCURRENCY, type AskJev } from "@/jev";
import type { BacklinkRow, InventoryRow, PaidRow } from "./csv";
import { NICHES } from "./niches";

type Mapped = { niche: string; confident: boolean };

const NICHE_OPTIONS = Object.fromEntries(NICHES.map((n) => [n, null]));
const JEV_BATCH = 40;

// "SaaS, AI / Tech" -> ["saas", "ai", "tech"]
const industryLabels = (raw: string) =>
  raw
    .split(/[,/;|&]+| and /i)
    .map((l) => l.trim().toLowerCase())
    .filter(Boolean);

async function mapIndustriesToNiches(labels: string[], ask: AskJev): Promise<Map<string, Mapped>> {
  const mapped = new Map<string, Mapped>();
  const batches = Array.from({ length: Math.ceil(labels.length / JEV_BATCH) }, (_, i) => labels.slice(i * JEV_BATCH, (i + 1) * JEV_BATCH));
  await forEachConcurrently(batches, JEV_CONCURRENCY, async (batch) => {
    const answers = await ask(
      { labels: batch },
      Object.fromEntries(
        batch.map((_, i) => [`l${i}`, choice(`Which niche best describes the website industry label \`labels[${i}]\`?`, NICHE_OPTIONS)]),
      ),
    );
    batch.forEach((label, i) => {
      const a = answers[`l${i}`]!;
      mapped.set(label, { niche: a.choice, confident: a.confidence >= JEV_AUTO });
    });
  });
  return mapped;
}

export async function importInventory(
  tenantId: TenantId,
  rows: InventoryRow[],
  ask: AskJev = askJev,
): Promise<{ created: number; updated: number }> {
  const mapped = await mapIndustriesToNiches([...new Set(rows.flatMap((r) => industryLabels(r.rawIndustry)))], ask);

  return withTenant(tenantId, async (tx) => {
    let created = 0;
    // ponytail: one round trip per row; batch the upserts if imports grow past a few thousand rows.
    for (const row of rows) {
      const parts = industryLabels(row.rawIndustry).map((l) => mapped.get(l)!);
      const niches = [...new Set(parts.map((p) => p.niche))];
      const nicheNeedsReview = parts.length === 0 || parts.some((p) => !p.confident);
      const { favourCount, ...site } = row;

      const [saved] = await tx
        .insert(inventorySites)
        .values({ ...site, tenantId, niches, nicheNeedsReview })
        .onConflictDoUpdate({
          target: [inventorySites.tenantId, inventorySites.domain],
          set: {
            dr: site.dr,
            da: site.da,
            traffic: site.traffic,
            region: site.region,
            rawIndustry: site.rawIndustry,
            // Keep hand-corrected niches unless the sheet's industry text changed.
            niches: sql`case when ${inventorySites.rawIndustry} = excluded.raw_industry then ${inventorySites.niches} else excluded.niches end`,
            nicheNeedsReview: sql`case when ${inventorySites.rawIndustry} = excluded.raw_industry then ${inventorySites.nicheNeedsReview} else excluded.niche_needs_review end`,
          },
        })
        .returning({ id: inventorySites.id, inserted: sql<boolean>`xmax = 0` });

      if (!saved!.inserted) continue;
      created++;
      if (favourCount > 0) {
        await tx.insert(favorEntries).values({ tenantId, siteId: saved!.id, delta: favourCount, source: "IMPORT" });
      }
    }
    return { created, updated: rows.length - created };
  });
}

// Domains pasted into a campaign that inventory doesn't have yet: added with blank metrics, and discovery finds their threads.
export async function addDomainsToInventory(tenantId: TenantId, domains: string[]): Promise<{ id: string; domain: string }[]> {
  if (domains.length === 0) return [];
  return withTenant(tenantId, async (tx) => {
    await tx.insert(inventorySites).values(domains.map((domain) => ({ tenantId, domain }))).onConflictDoNothing();
    return tx.select({ id: inventorySites.id, domain: inventorySites.domain }).from(inventorySites).where(inArray(inventorySites.domain, domains));
  });
}

// The agency's existing backlinks sheet: every row becomes a LIVE link (no campaign) that the hourly link check watches.
export async function importBacklinks(tenantId: TenantId, rows: BacklinkRow[]): Promise<{ added: number }> {
  const sites = new Map((await addDomainsToInventory(tenantId, [...new Set(rows.map((r) => r.domain))])).map((s) => [s.domain, s.id]));
  if (rows.length === 0) return { added: 0 };
  return withTenant(tenantId, async (tx) => {
    const added = await tx
      .insert(placements)
      .values(rows.map(({ domain, ...link }) => ({ tenantId, siteId: sites.get(domain)!, stage: "LIVE" as const, ...link })))
      .onConflictDoNothing()
      .returning({ id: placements.id });
    return { added: added.length };
  });
}

// The paid list is the only truth for who sells and at what fee (SPEC §21.2).
export async function importPaidList(tenantId: TenantId, rows: PaidRow[]): Promise<{ saved: number }> {
  await addDomainsToInventory(tenantId, rows.map((r) => r.domain));
  return withTenant(tenantId, async (tx) => {
    for (const { domain, fee } of rows) {
      await tx
        .update(inventorySites)
        .set({ insertionPolicy: "SELLS_ONLY", insertionFee: fee, policySource: "manual", policyNeedsReview: false })
        .where(eq(inventorySites.domain, domain));
    }
    return { saved: rows.length };
  });
}
