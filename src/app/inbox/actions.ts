"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { requireMember } from "@/auth";
import { InsufficientCreditsError } from "@/billing/credits";
import { withTenant } from "@/db";
import { drafts, emailThreads } from "@/db/schema";
import { awaitingDraft, DRAFT_PROMPT_DISMISSED, generateDraft, sendReply } from "@/drafts/draft";
import { inboxWhere, threadPage, type InboxFilters, type ThreadCursor } from "../threads";

export async function moreInboxThreads(filters: InboxFilters, after: ThreadCursor) {
  const member = await requireMember();
  return withTenant(member.tenantId, (tx) => threadPage(tx, inboxWhere(tx, filters), after));
}

export async function requestDraftsForAll() {
  const member = await requireMember();
  await withTenant(member.tenantId, (tx) => tx.update(emailThreads).set({ draftRequested: true }).where(awaitingDraft()));
  revalidatePath("/inbox");
}

// The prompt stays hidden until more threads are waiting than when it was dismissed.
export async function dismissDraftPrompt(form: FormData) {
  await requireMember();
  (await cookies()).set(DRAFT_PROMPT_DISMISSED, String(Number(form.get("awaiting")) || 0), { httpOnly: true, sameSite: "lax", maxAge: 60 * 60 * 24 * 30 });
  revalidatePath("/inbox");
}

export async function generateDraftAction(threadId: string, instructions: string): Promise<{ body?: string; error?: string }> {
  const member = await requireMember();
  try {
    const draftId = await generateDraft(member.tenantId, threadId, { userId: member.userId, instructions });
    const [draft] = await withTenant(member.tenantId, (tx) => tx.select({ body: drafts.body }).from(drafts).where(eq(drafts.id, draftId)));
    return { body: draft!.body };
  } catch (err) {
    if (err instanceof InsufficientCreditsError) return { error: "Not enough credits to generate a draft." };
    console.error("draft failed", err);
    return { error: "Could not generate a draft. Try again." };
  }
}

export async function sendReplyAction(threadId: string, body: string): Promise<{ error?: string }> {
  const member = await requireMember();
  if (!body.trim()) return { error: "The reply is empty." };
  try {
    await sendReply(member.tenantId, threadId, member.userId, body);
  } catch (err) {
    console.error("send failed", err);
    return { error: err instanceof Error ? err.message : "Sending failed." };
  }
  revalidatePath(`/inbox/${threadId}`);
  revalidatePath("/inbox");
  return {};
}
