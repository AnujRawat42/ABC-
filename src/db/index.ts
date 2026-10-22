import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export type Brand<T, B extends string> = T & { readonly __brand: B };
export type TenantId = Brand<string, "TenantId">;
export type UserId = Brand<string, "UserId">;

// Owner role, bypasses RLS. Only for lookups that happen before a tenant is known:
// sign-in, Gmail Pub/Sub routing, cron fan-out.
export const systemDb = drizzle(postgres(process.env.DATABASE_URL!), { schema, casing: "snake_case" });

const appDb = drizzle(postgres(process.env.APP_DATABASE_URL!), { schema, casing: "snake_case" });

export type TenantTx = Parameters<Parameters<typeof appDb.transaction>[0]>[0];

export function withTenant<T>(tenantId: TenantId, fn: (tx: TenantTx) => Promise<T>): Promise<T> {
  return appDb.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
    return fn(tx);
  });
}
