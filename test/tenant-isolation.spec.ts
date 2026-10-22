import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import postgres from "postgres";
import { describe, expect, test } from "vitest";
import { systemDb, withTenant, type TenantId } from "@/db";
import { emailThreads, inboxes, tenants, users } from "@/db/schema";
import { seedTenant } from "./seed";

describe("tenant isolation", () => {
  test("a tenant reads only its own rows", async () => {
    const a = await seedTenant();
    await seedTenant();

    const seen = await withTenant(a.tenantId, async (tx) => ({
      tenants: (await tx.select({ id: tenants.id }).from(tenants)).map((r) => r.id),
      inboxes: (await tx.select({ id: inboxes.id }).from(inboxes)).map((r) => r.id),
      users: (await tx.select({ id: users.id }).from(users)).map((r) => r.id),
    }));

    expect(seen).toEqual({ tenants: [a.tenantId], inboxes: [a.inboxId], users: [a.userId] });
  });

  test("a tenant cannot write rows for another tenant", async () => {
    const a = await seedTenant();
    const b = await seedTenant();

    await expect(
      withTenant(a.tenantId, (tx) =>
        tx.insert(inboxes).values({ tenantId: b.tenantId, emailAddress: `${randomUUID()}@x.test`, refreshTokenEnc: Buffer.from("x") }),
      ),
    ).rejects.toThrow();
  });

  test("a tenant cannot update or delete another tenant's rows", async () => {
    const a = await seedTenant();
    const b = await seedTenant();

    const touched = await withTenant(a.tenantId, async (tx) => [
      ...(await tx.update(inboxes).set({ historyId: "hijacked" }).where(eq(inboxes.id, b.inboxId)).returning()),
      ...(await tx.delete(inboxes).where(eq(inboxes.id, b.inboxId)).returning()),
    ]);

    expect(touched).toEqual([]);
  });

  test("connecting a mailbox already owned by another tenant is rejected", async () => {
    const a = await seedTenant();
    const b = await seedTenant();

    await expect(
      withTenant(a.tenantId, (tx) =>
        tx
          .insert(inboxes)
          .values({ tenantId: a.tenantId, emailAddress: b.inboxEmail, refreshTokenEnc: Buffer.from("attacker") })
          .onConflictDoUpdate({ target: inboxes.emailAddress, set: { refreshTokenEnc: Buffer.from("attacker") } }),
      ),
    ).rejects.toThrow();
  });

  test("a row cannot point at another tenant's parent, even via the owner role", async () => {
    const a = await seedTenant();
    const b = await seedTenant();

    await expect(
      systemDb
        .insert(emailThreads)
        .values({ tenantId: a.tenantId, inboxId: b.inboxId, gmailThreadId: "t", subject: "", lastMessageAt: new Date() }),
    ).rejects.toThrow();
  });

  test("app role sees nothing when no tenant is set", async () => {
    await seedTenant();
    const app = postgres(process.env.APP_DATABASE_URL!, { max: 1 });
    const counts = await app`select (select count(*) from tenants)::int as tenants, (select count(*) from inboxes)::int as inboxes, (select count(*) from users)::int as users`;
    await app.end();

    expect(counts[0]).toEqual({ tenants: 0, inboxes: 0, users: 0 });
  });

  test("every table has RLS and the app role cannot bypass it", async () => {
    const owner = postgres(process.env.DATABASE_URL!, { max: 1 });
    const unprotected = await owner`
      select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
        and (not c.relrowsecurity or not exists (select 1 from pg_policy p where p.polrelid = c.oid))`;
    const [appRole] = await owner`select rolsuper, rolbypassrls from pg_roles where rolname = 'tren_app'`;
    await owner.end();

    expect({ unprotected: unprotected.map((r) => r.relname), appRole }).toEqual({
      unprotected: [],
      appRole: { rolsuper: false, rolbypassrls: false },
    });
  });
});
