import { describe, expect, test } from "vitest";
import { linksLiveInMonth, recordLinksLive } from "@/operations/operations";
import { seedTenant } from "./seed";

describe("operations today", () => {
  test("one count per day, the latest entry wins, the month reads only its own days", async () => {
    const { tenantId } = await seedTenant();
    await recordLinksLive(tenantId, "2026-10-01", 3);
    await recordLinksLive(tenantId, "2026-10-12", 5);
    await recordLinksLive(tenantId, "2026-10-12", 7);
    await recordLinksLive(tenantId, "2026-11-01", 9);

    expect(await linksLiveInMonth(tenantId, "2026-10")).toEqual([
      { day: "2026-10-01", linksLive: 3 },
      { day: "2026-10-12", linksLive: 7 },
    ]);
  });

  test("another tenant's counts stay out", async () => {
    const a = await seedTenant();
    const b = await seedTenant();
    await recordLinksLive(b.tenantId, "2026-10-12", 4);

    expect(await linksLiveInMonth(a.tenantId, "2026-10")).toEqual([]);
  });
});
