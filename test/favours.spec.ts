import { sql } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { favorBalanceOf } from "@/campaigns/campaigns";
import { withTenant } from "@/db";
import { inventorySites } from "@/db/schema";
import { addFavoursForDomain, setFavourBalance } from "@/inventory/favours";
import { seedTenant } from "./seed";

describe("manual favours by domain", () => {
  test("adds to the balance, case-insensitive, and reports unknown domains", async () => {
    const { tenantId, userId } = await seedTenant();
    await withTenant(tenantId, (tx) => tx.insert(inventorySites).values({ tenantId, domain: "acme.com" }));

    expect(await addFavoursForDomain(tenantId, userId, " ACME.com ", 3, null)).toBe(true);
    expect(await addFavoursForDomain(tenantId, userId, "acme.com", -1, "we owe them")).toBe(true);
    expect(await addFavoursForDomain(tenantId, userId, "nope.com", 1, null)).toBe(false);

    expect(await withTenant(tenantId, (tx) => tx.select({ b: favorBalanceOf }).from(inventorySites))).toEqual([{ b: 2 }]);
  });

  test("setting a balance appends the difference and skips no-ops", async () => {
    const { tenantId, userId } = await seedTenant();
    const [site] = await withTenant(tenantId, (tx) => tx.insert(inventorySites).values({ tenantId, domain: "acme.com" }).returning({ id: inventorySites.id }));
    await addFavoursForDomain(tenantId, userId, "acme.com", 5, null);

    await setFavourBalance(tenantId, userId, site!.id, 2);
    await setFavourBalance(tenantId, userId, site!.id, 2);
    await setFavourBalance(tenantId, userId, site!.id, -1);

    const rows = await withTenant(tenantId, (tx) => tx.select({ b: favorBalanceOf, n: sql<number>`(select count(*) from favor_entries)::int` }).from(inventorySites));
    expect(rows).toEqual([{ b: -1, n: 3 }]);
  });
});
