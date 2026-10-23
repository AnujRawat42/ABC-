"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireMember } from "@/auth";
import { addPartners, createCampaign, deleteCampaign } from "@/campaigns/campaigns";
import { normalizeWebsite, readPartners, SINGLE_ABC } from "@/campaigns/rules";

const INVALID_WEBSITE = "Enter a valid website, like client.com.";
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

  const [clientName, rawWebsite, name] = required as [string, string, string];
  const clientWebsite = normalizeWebsite(rawWebsite);
  if (!clientWebsite) return INVALID_WEBSITE;
  const id = await createCampaign(member.tenantId, { clientName, clientWebsite, name, partners });
  redirect(campaignPath(id));
}

export async function createSingleAbcAction(_: string | null, form: FormData): Promise<string | null> {
  const member = await requireMember();
  const [clientName, rawWebsite] = ["clientName", "clientWebsite"].map((k) => text(form, k)) as [string, string];
  if (!clientName || !rawWebsite) return "Fill in the client name and website.";
  const clientWebsite = normalizeWebsite(rawWebsite);
  if (!clientWebsite) return INVALID_WEBSITE;
  const { partners, errors } = partnersOf(form);
  if (errors.length) return errors.join(". ");
  if (partners.length !== 1) return "Enter the one domain the client picked.";

  const id = await createCampaign(member.tenantId, { clientName, clientWebsite, name: SINGLE_ABC, partners });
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

export async function deleteCampaignAction(campaignId: string): Promise<string | null> {
  const member = await requireMember();
  const result = await deleteCampaign(member.tenantId, campaignId);
  if (!result.deleted) return result.reason;
  redirect("/campaigns");
}
