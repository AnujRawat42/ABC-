import { eq, sql } from "drizzle-orm";
import type { TenantTx } from "@/db";
import { creditEntries, tenants } from "@/db/schema";

export const CREDIT_COST = { DRAFT: 5 } as const;

export class InsufficientCreditsError extends Error {}

// No-op for BYOK tenants. Throws InsufficientCreditsError when the balance cannot cover the charge.
// Runs inside the caller's transaction, so a failed AI call rolls the charge back with it.
export async function chargeCredits(
  tx: TenantTx,
  tenantId: string,
  reason: keyof typeof CREDIT_COST,
  userId: string | null,
): Promise<void> {
  // Row lock on the tenant serializes concurrent charges.
  const [tenant] = await tx.select({ billingMode: tenants.billingMode }).from(tenants).where(eq(tenants.id, tenantId)).for("update");
  if (tenant?.billingMode !== "CREDITS") return;

  const cost = CREDIT_COST[reason];
  const [{ balance }] = (await tx
    .select({ balance: sql<number>`coalesce(sum(${creditEntries.delta}), 0)::int` })
    .from(creditEntries)) as [{ balance: number }];
  if (balance < cost) throw new InsufficientCreditsError(`Needs ${cost} credits, ${balance} left`);

  await tx.insert(creditEntries).values({ tenantId, delta: -cost, reason, userId });
}
