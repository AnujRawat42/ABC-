"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { requireMember } from "@/auth";
import { withTenant } from "@/db";
import { inboxes } from "@/db/schema";

export async function answerInboxScanAction(inboxId: string, analyse: boolean) {
  const member = await requireMember();
  await withTenant(member.tenantId, (tx) =>
    tx.update(inboxes).set({ scanState: analyse ? "PENDING" : "SKIPPED", scanPageToken: null }).where(eq(inboxes.id, inboxId)),
  );
  revalidatePath("/inboxes");
}
