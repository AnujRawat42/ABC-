import { and, eq } from "drizzle-orm";
import { systemDb, type TenantId, type UserId } from "@/db";
import { memberships, tenants, users } from "@/db/schema";

export type WorkspaceProfile = { email: string; name: string; hd: string };
export type Member = { tenantId: TenantId; userId: UserId; role: "OWNER" | "ADMIN" | "MEMBER" };

// One tenant per Google Workspace domain: the first user to sign in owns it, everyone else joins as MEMBER.
export async function joinTenantByDomain({ email, name, hd }: WorkspaceProfile): Promise<Member> {
  return systemDb.transaction(async (tx) => {
    const [created] = await tx.insert(tenants).values({ name: hd, googleDomain: hd }).onConflictDoNothing().returning();
    const tenant = created ?? (await tx.query.tenants.findFirst({ where: eq(tenants.googleDomain, hd) }))!;

    const [user] = await tx
      .insert(users)
      .values({ email, name })
      .onConflictDoUpdate({ target: users.email, set: { name } })
      .returning();

    await tx
      .insert(memberships)
      .values({ tenantId: tenant.id, userId: user!.id, role: created ? "OWNER" : "MEMBER" })
      .onConflictDoNothing();
    const membership = (await tx.query.memberships.findFirst({
      where: and(eq(memberships.tenantId, tenant.id), eq(memberships.userId, user!.id)),
    }))!;

    return { tenantId: tenant.id as TenantId, userId: user!.id as UserId, role: membership.role };
  });
}
