import { eq } from "drizzle-orm";
import { favorBalanceOf } from "@/campaigns/campaigns";
import { withTenant, type TenantId } from "@/db";
import { favorEntries, inventorySites } from "@/db/schema";

// Returns false when the domain is not in inventory.
export async function addFavoursForDomain(tenantId: TenantId, userId: string, domain: string, delta: number, note: string | null): Promise<boolean> {
  return withTenant(tenantId, async (tx) => {
    const [site] = await tx.select({ id: inventorySites.id }).from(inventorySites).where(eq(inventorySites.domain, domain.trim().toLowerCase()));
    if (!site) return false;
    await tx.insert(favorEntries).values({ tenantId, siteId: site.id, delta, source: "ADJUSTMENT", note, createdById: userId });
    return true;
  });
}

export async function setFavourBalance(tenantId: TenantId, userId: string, siteId: string, target: number): Promise<void> {
  await withTenant(tenantId, async (tx) => {
    const [site] = await tx.select({ balance: favorBalanceOf }).from(inventorySites).where(eq(inventorySites.id, siteId));
    const delta = site ? target - site.balance : 0;
    if (delta) await tx.insert(favorEntries).values({ tenantId, siteId, delta, source: "ADJUSTMENT", note: "Manual edit", createdById: userId });
  });
}
