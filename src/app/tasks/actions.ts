"use server";

import { revalidatePath } from "next/cache";
import { requireMember } from "@/auth";
import { acceptFavourSuggestion, claimTask, closeTask } from "@/tasks/tasks";

export async function claimTaskAction(taskId: string) {
  const member = await requireMember();
  await claimTask(member.tenantId, taskId, member.userId);
  revalidatePath("/tasks");
}

export async function closeTaskAction(taskId: string, status: "RESOLVED" | "DISMISSED") {
  const member = await requireMember();
  await closeTask(member.tenantId, taskId, member.userId, status);
  revalidatePath("/tasks");
}

export async function acceptFavourAction(taskId: string) {
  const member = await requireMember();
  await acceptFavourSuggestion(member.tenantId, taskId, member.userId);
  revalidatePath("/tasks");
}
