"use server";

import { revalidatePath } from "next/cache";
import { requireMember } from "@/auth";
import { breakNode, dropGoal, markLive, markPaid, pursuePick, recordFollowUp, recordOffers, recordPicks, setFee, startChain, verifyAndMarkLive, type Actor } from "@/chains/chains";
import { setLinkDetails } from "@/campaigns/campaigns";
import { withTenant, type TenantId, type TenantTx } from "@/db";
import { sendReply } from "@/drafts/draft";
import { normalizeDomain } from "@/inventory/csv";
import { addDomainsToInventory } from "@/inventory/import";
import { setPartnerRequestStage } from "@/tasks/tasks";

export type StepResult = { error?: string };

export async function setPartnerRequestStageAction(requestId: string, stage: "AGREED" | "PLACED" | "DECLINED", theyOweUs: boolean) {
  const member = await requireMember();
  await setPartnerRequestStage(member.tenantId, requestId, member.userId, stage, theyOweUs);
  revalidatePath("/placements");
}

// Every canvas button: run one step as the signed-in person, then refresh the canvas.
async function chainStep(placementId: string, step: (tx: TenantTx, tenantId: TenantId, me: Actor) => Promise<unknown>): Promise<StepResult> {
  const member = await requireMember();
  try {
    await withTenant(member.tenantId, (tx) => step(tx, member.tenantId, { userId: member.userId }));
  } catch (err) {
    console.error("chain step failed", err);
    return { error: err instanceof Error ? err.message : "That step failed." };
  }
  revalidatePath(`/placements/${placementId}`);
  return {};
}

// Picked sites plus any typed domains; typed ones not in inventory are added to it.
async function siteIdsOf(tenantId: TenantId, siteIds: string[], custom: string[]): Promise<string[] | string> {
  const domains = custom.map((d) => d.trim()).filter(Boolean);
  const bad = domains.find((d) => !normalizeDomain(d));
  if (bad) return `"${bad}" is not a domain.`;
  const added = await addDomainsToInventory(tenantId, domains.map((d) => normalizeDomain(d)!));
  return [...new Set([...siteIds, ...added.map((s) => s.id)])];
}

// Sends the offer on the step's own thread (a human pressed Send), then records what was offered.
// nodeId null = B before any offer: the chain starts here.
export async function sendOfferAction(placementId: string, nodeId: string | null, threadId: string, picked: string[], custom: string[], body: string): Promise<StepResult> {
  const member = await requireMember();
  if (!body.trim()) return { error: "The email is empty." };
  const ids = await siteIdsOf(member.tenantId, picked, custom);
  if (typeof ids === "string") return { error: ids };
  if (ids.length === 0) return { error: "Pick at least one site to offer." };
  try {
    await sendReply(member.tenantId, threadId, member.userId, body);
  } catch (err) {
    console.error("send failed", err);
    return { error: err instanceof Error ? err.message : "Sending failed." };
  }
  return chainStep(placementId, async (tx, t, me) => recordOffers(tx, t, nodeId ?? (await startChain(tx, t, placementId, me, "ask")), ids, me));
}

// What the partner chose. One pick moves on straight away; with several, the team chooses on the canvas.
export async function recordPicksAction(placementId: string, nodeId: string, picked: string[], custom: string[], requestUrl: string): Promise<StepResult> {
  const member = await requireMember();
  const ids = await siteIdsOf(member.tenantId, picked, custom);
  if (typeof ids === "string") return { error: ids };
  if (ids.length === 0) return { error: "Tick the site they chose." };
  if (requestUrl && !URL.canParse(requestUrl)) return { error: "The link they want is not a valid URL." };
  return chainStep(placementId, async (tx, t, me) => {
    await recordPicks(tx, t, nodeId, ids, me, { url: requestUrl || null, anchor: null });
    if (ids.length === 1) await pursuePick(tx, t, nodeId, ids[0]!, me);
  });
}

export async function pursueAction(placementId: string, nodeId: string, siteId: string): Promise<StepResult> {
  return chainStep(placementId, (tx, t, me) => pursuePick(tx, t, nodeId, siteId, me));
}

export async function payDirectAction(placementId: string): Promise<StepResult> {
  return chainStep(placementId, (tx, t, me) => startChain(tx, t, placementId, me, "pay_direct"));
}

export async function rebuildAction(placementId: string): Promise<StepResult> {
  return chainStep(placementId, (tx, t, me) => startChain(tx, t, placementId, me, "ask"));
}

export async function markPaidAction(placementId: string, nodeId: string): Promise<StepResult> {
  return chainStep(placementId, (tx, t, me) => markPaid(tx, t, nodeId, me));
}

const FAILED: Record<string, string> = {
  MISSING: "The page loads but has no link to the URL this step had to link to.",
  NOFOLLOW: "The link is there but marked nofollow, sponsored or ugc.",
  PAGE_DOWN: "The page did not load.",
};

// Checks the page links where it should before the next step up is released. force = the person accepts it anyway.
export async function markLiveAction(placementId: string, nodeId: string, url: string, force: boolean): Promise<StepResult> {
  if (!URL.canParse(url)) return { error: "That is not a valid URL." };
  let result = "OK";
  const outcome = await chainStep(placementId, async (tx, t, me) => {
    if (force) await markLive(tx, t, nodeId, url, me);
    else result = await verifyAndMarkLive(tx, t, nodeId, url, me);
  });
  return outcome.error ? outcome : FAILED[result] ? { error: FAILED[result] } : {};
}

export async function followUpAction(placementId: string, nodeId: string): Promise<StepResult> {
  return chainStep(placementId, (tx, t, me) => recordFollowUp(tx, t, nodeId, me));
}

export async function breakNodeAction(placementId: string, nodeId: string, reason: string): Promise<StepResult> {
  return chainStep(placementId, (tx, t, me) => breakNode(tx, t, nodeId, me, reason.trim() || "Dropped by the team"));
}

export async function setFeeAction(placementId: string, nodeId: string, fee: number): Promise<StepResult> {
  if (!Number.isInteger(fee) || fee < 0) return { error: "The fee must be a whole number of dollars." };
  return chainStep(placementId, (tx, t, me) => setFee(tx, t, nodeId, fee, me));
}

export async function dropGoalAction(placementId: string): Promise<StepResult> {
  return chainStep(placementId, (tx, t, me) => dropGoal(tx, t, placementId, me));
}

export async function setLinkDetailsAction(placementId: string, form: FormData): Promise<void> {
  const text = (key: string) => String(form.get(key) ?? "").trim();
  const price = text("price").replace(/[$,\s]/g, "");
  if (!text("anchorText") || !URL.canParse(text("backlinkUrl")) || (price && !/^\d+$/.test(price))) return;
  await chainStep(placementId, (tx) => setLinkDetails(tx, placementId, { pricePerLink: price ? Number(price) : null, anchorText: text("anchorText"), backlinkUrl: text("backlinkUrl"), blogUrl: text("blogUrl") || null }));
}
