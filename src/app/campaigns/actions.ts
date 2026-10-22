"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireMember } from "@/auth";
import { addPartners, createCampaign } from "@/campaigns/campaigns";
import { readPartners } from "@/campaigns/rules";

const campaignPath = (id: string) => `/campaigns/${id}`;
const text = (form: FormData, key: string) => String(form.get(key) ?? "").trim();
const partnersOf = (form: FormData) => readPartners(form.getAll("domain").map(String));

export async function createCampaignAction(_: string | null, form: FormData): Promise<string | null> {
  const member = await requireMember();
  const required = ["clientName", "clientWebsite", "name"].map((k) => text(form, k));
  if (required.some((v) => !v)) return "Fill in every required field.";
  const { partners, errors } = partnersOf(form);
  if (errors.length) return errors.join(". ");
  if (partners.length === 0) return "Add at least one domain the client picked.";

  const [clientName, clientWebsite, name] = required as [string, string, string];
  const id = await createCampaign(member.tenantId, { clientName, clientWebsite, name, partners });
  redirect(campaignPath(id));
}

export async function addPartnersAction(campaignId: string, _: string | null, form: FormData): Promise<string | null> {
  const member = await requireMember();
  const { partners, errors } = partnersOf(form);
  if (errors.length) return errors.join(". ");
  await addPartners(member.tenantId, campaignId, partners);
  revalidatePath(campaignPath(campaignId));
  return null;
}
