import { asc, like, sql } from "drizzle-orm";
import { withTenant, type TenantId } from "@/db";
import { dailyOperations } from "@/db/schema";

export async function recordLinksLive(tenantId: TenantId, day: string, linksLive: number): Promise<void> {
  await withTenant(tenantId, (tx) =>
    tx
      .insert(dailyOperations)
      .values({ tenantId, day, linksLive })
      .onConflictDoUpdate({ target: [dailyOperations.tenantId, dailyOperations.day], set: { linksLive, updatedAt: sql`now()` } }),
  );
}

// month is "YYYY-MM".
export async function linksLiveInMonth(tenantId: TenantId, month: string): Promise<{ day: string; linksLive: number }[]> {
  return withTenant(tenantId, (tx) =>
    tx
      .select({ day: dailyOperations.day, linksLive: dailyOperations.linksLive })
      .from(dailyOperations)
      .where(like(sql`${dailyOperations.day}::text`, `${month}-%`))
      .orderBy(asc(dailyOperations.day)),
  );
}
