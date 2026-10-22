import { sql } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { systemDb, withTenant, type TenantId } from "@/db";
import { creditEntries, tenants } from "@/db/schema";
import { chargeCredits, InsufficientCreditsError } from "@/billing/credits";
import { seedTenant } from "./seed";

async function creditsTenant(grant: number) {
  const t = await seedTenant();
  await systemDb.update(tenants).set({ billingMode: "CREDITS" }).where(sql`${tenants.id} = ${t.tenantId}`);
  if (grant) await withTenant(t.tenantId, (tx) => tx.insert(creditEntries).values({ tenantId: t.tenantId, delta: grant, reason: "PLAN_GRANT" }));
  return t;
}

const ledger = (tenantId: TenantId) =>
  withTenant(tenantId, async (tx) =>
    (await tx.select({ delta: creditEntries.delta, reason: creditEntries.reason }).from(creditEntries).orderBy(creditEntries.createdAt)),
  );

describe("chargeCredits", () => {
  test("charges a credits tenant and records the entry", async () => {
    const { tenantId, userId } = await creditsTenant(7);

    await withTenant(tenantId, (tx) => chargeCredits(tx, tenantId, "DRAFT", userId));

    expect(await ledger(tenantId)).toEqual([
      { delta: 7, reason: "PLAN_GRANT" },
      { delta: -5, reason: "DRAFT" },
    ]);
  });

  test("refuses when the balance cannot cover the charge", async () => {
    const { tenantId, userId } = await creditsTenant(4);

    await expect(withTenant(tenantId, (tx) => chargeCredits(tx, tenantId, "DRAFT", userId))).rejects.toBeInstanceOf(
      InsufficientCreditsError,
    );
    expect(await ledger(tenantId)).toEqual([{ delta: 4, reason: "PLAN_GRANT" }]);
  });

  test("BYOK tenants are never charged", async () => {
    const { tenantId, userId } = await seedTenant();

    await withTenant(tenantId, (tx) => chargeCredits(tx, tenantId, "DRAFT", userId));

    expect(await ledger(tenantId)).toEqual([]);
  });

  test("concurrent charges cannot overspend", async () => {
    const { tenantId, userId } = await creditsTenant(5);

    const results = await Promise.allSettled([
      withTenant(tenantId, (tx) => chargeCredits(tx, tenantId, "DRAFT", userId)),
      withTenant(tenantId, (tx) => chargeCredits(tx, tenantId, "DRAFT", userId)),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  test("credit ledger is append-only for the app", async () => {
    const { tenantId } = await creditsTenant(5);

    await expect(withTenant(tenantId, (tx) => tx.update(creditEntries).set({ delta: 1000 }))).rejects.toThrow();
  });
});
