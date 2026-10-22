import { randomUUID } from "node:crypto";
import { systemDb, type TenantId } from "@/db";
import { inboxes, memberships, tenants, users } from "@/db/schema";

export async function seedTenant() {
  const domain = `${randomUUID()}.test`;
  const [tenant] = await systemDb.insert(tenants).values({ name: domain, googleDomain: domain }).returning();
  const [user] = await systemDb.insert(users).values({ email: `owner@${domain}`, name: "Owner" }).returning();
  await systemDb.insert(memberships).values({ tenantId: tenant!.id, userId: user!.id, role: "OWNER" });
  const [inbox] = await systemDb
    .insert(inboxes)
    .values({ tenantId: tenant!.id, emailAddress: `outreach@${domain}`, refreshTokenEnc: Buffer.from("x") })
    .returning();
  return { tenantId: tenant!.id as TenantId, userId: user!.id, inboxId: inbox!.id, inboxEmail: inbox!.emailAddress };
}
