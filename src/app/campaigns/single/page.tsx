import { asc } from "drizzle-orm";
import { requireMember } from "@/auth";
import { withTenant } from "@/db";
import { clients, inventorySites } from "@/db/schema";
import { PageHead } from "../../ui";
import { SingleAbcForm } from "./SingleAbcForm";

export default async function SingleAbcPage() {
  const member = await requireMember();
  const { sites, existing } = await withTenant(member.tenantId, async (tx) => ({
    sites: await tx.select({ domain: inventorySites.domain }).from(inventorySites).orderBy(asc(inventorySites.domain)),
    existing: await tx.select({ id: clients.id, name: clients.name, website: clients.website }).from(clients).orderBy(asc(clients.name)),
  }));
  return (
    <>
      <PageHead title="Single ABC" back={{ href: "/campaigns", label: "Campaigns" }} sub="One domain from one client. Pick the client, enter the domain." />
      <SingleAbcForm clients={existing} domains={sites.map((s) => s.domain)} />
    </>
  );
}
