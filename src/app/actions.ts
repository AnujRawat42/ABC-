"use server";

import { and } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireMember } from "@/auth";
import { addFavoursForDomain, setFavourBalance } from "@/inventory/favours";
import { recordLinksLive } from "@/operations/operations";
import { withTenant } from "@/db";
import { dayRange } from "./day";
import { deskShown, inBox, threadPage, type DeskFilters, type ThreadCursor } from "./threads";

export async function moreDeskThreads(filters: DeskFilters & { intent: string }, after: ThreadCursor) {
  const member = await requireMember();
  return withTenant(member.tenantId, (tx) => threadPage(tx, and(deskShown(tx, filters), inBox(filters.intent)), after));
}

export async function recordLinksLiveAction(form: FormData) {
  const member = await requireMember();
  const range = dayRange(String(form.get("day")), new Date());
  const linksLive = Number(form.get("linksLive"));
  if (!range || !Number.isInteger(linksLive) || linksLive < 0) return;
  await recordLinksLive(member.tenantId, range.day, linksLive);
  revalidatePath("/");
}

export async function addFavourAction(form: FormData) {
  const member = await requireMember();
  const direction = form.get("direction") === "owe" ? "owe" : "owed";
  const count = Number(form.get("count"));
  if (!Number.isInteger(count) || count < 1) redirect(`/?favour=${direction}&favourError=count`);
  const note = String(form.get("note") ?? "").trim() || null;
  const ok = await addFavoursForDomain(member.tenantId, member.userId, String(form.get("domain") ?? ""), direction === "owe" ? -count : count, note);
  if (!ok) redirect(`/?favour=${direction}&favourError=domain`);
  revalidatePath("/");
  redirect("/");
}

export async function setFavourBalanceAction(siteId: string, form: FormData) {
  const member = await requireMember();
  const target = Number(form.get("balance"));
  if (!Number.isInteger(target)) return;
  await setFavourBalance(member.tenantId, member.userId, siteId, target);
  revalidatePath("/");
}
