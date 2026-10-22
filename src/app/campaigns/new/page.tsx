import { asc } from "drizzle-orm";
import { requireMember } from "@/auth";
import { withTenant } from "@/db";
import { inventorySites } from "@/db/schema";
import { PageHead } from "../../ui";
import { CampaignForm } from "./CampaignForm";

export default async function NewCampaignPage() {
  const member = await requireMember();
  const sites = await withTenant(member.tenantId, (tx) => tx.select({ domain: inventorySites.domain }).from(inventorySites).orderBy(asc(inventorySites.domain)));
  return (
    <>
      <PageHead title="New campaign" back={{ href: "/campaigns", label: "Campaigns" }} sub="Enter the client and the domains the client picked." />
      <CampaignForm domains={sites.map((s) => s.domain)} />
    </>
  );
}
