import { and, eq, inArray, lt, or, sql } from "drizzle-orm";
import { MAX_FOLLOW_UPS } from "@/chains/chain";
import { withTenant, type TenantId, type TenantTx } from "@/db";
import { chainNodes, emailMessages, favorEntries, inventorySites, partnerRequests, placements, siteThreads, taskTypeEnum, tasks } from "@/db/schema";

const DAY = 86_400_000;
// ponytail: §7 timings are constants for every tenant; move to a tenant settings column when one asks for different ones.
const STAGE_TIMERS = [
  { stage: "REQUESTED", days: 5, type: "FOLLOW_UP_OPERATION", reason: "No reply 5 days after our request." },
  { stage: "AGREED", days: 7, type: "FOLLOW_UP_OPERATION", reason: "Agreed a week ago but not live. Is our link live?" },
  { stage: "PENDING_OUR_PLACEMENT", days: 2, type: "FAVOR_OWED", reason: "We owe this partner a placement for over 48h. Don't ghost the partner." },
] as const;
const ACQUISITION_STEPS = [3, 7, 14];
const COLD_AFTER_DAYS = 21; // a week after the 3rd follow-up with still no reply
// Supervisor (§20.4): a chain step waiting on a partner or seller this long gets a follow-up; after MAX_FOLLOW_UPS, a stall.
const CHAIN_SILENT_DAYS = 4;

export type TaskType = (typeof taskTypeEnum.enumValues)[number];

export type NewTask = {
  type: TaskType;
  dedupeKey: string;
  threadId?: string | null;
  placementId?: string;
  siteId?: string;
  inboxId?: string;
  payload?: Record<string, unknown>;
};

export async function raiseTask(tx: TenantTx, tenantId: TenantId, task: NewTask): Promise<void> {
  await tx.insert(tasks).values({ ...task, tenantId }).onConflictDoNothing();
}

// Atomic: only one person wins an OPEN task.
export async function claimTask(tenantId: TenantId, taskId: string, userId: string): Promise<boolean> {
  const claimed = await withTenant(tenantId, (tx) =>
    tx
      .update(tasks)
      .set({ status: "CLAIMED", claimedById: userId, claimedAt: new Date() })
      .where(and(eq(tasks.id, taskId), eq(tasks.status, "OPEN")))
      .returning({ id: tasks.id }),
  );
  return claimed.length > 0;
}

const closable = (taskId: string, userId: string) =>
  and(eq(tasks.id, taskId), or(eq(tasks.status, "OPEN"), and(eq(tasks.status, "CLAIMED"), eq(tasks.claimedById, userId))));

export async function closeTask(tenantId: TenantId, taskId: string, userId: string, status: "RESOLVED" | "DISMISSED"): Promise<boolean> {
  const closed = await withTenant(tenantId, (tx) =>
    tx.update(tasks).set({ status, resolvedById: userId, resolvedAt: new Date() }).where(closable(taskId, userId)).returning({ id: tasks.id }),
  );
  return closed.length > 0;
}

// Follow-up timers from §7. Run hourly per tenant.
export async function raiseReminders(tenantId: TenantId, now = new Date()): Promise<void> {
  await withTenant(tenantId, async (tx) => {
    for (const timer of STAGE_TIMERS) {
      const due = await tx
        .select()
        .from(placements)
        .where(
          and(
            eq(placements.stage, timer.stage),
            lt(placements.stageChangedAt, new Date(now.getTime() - timer.days * DAY)),
            // A placement worked as a chain is followed up per step instead.
            sql`not exists (select 1 from chain_nodes n where n.placement_id = ${placements.id})`,
          ),
        );
      for (const p of due) {
        await raiseTask(tx, tenantId, {
          type: timer.type,
          // Keyed by when the stage was entered: re-entering the stage later starts a new timer.
          dedupeKey: `${timer.type}:${p.id}:${p.stage}:${p.stageChangedAt.toISOString()}`,
          threadId: p.threadId,
          placementId: p.id,
          siteId: p.siteId,
          payload: { reason: timer.reason },
        });
      }
    }

    const silent = await tx
      .select()
      .from(chainNodes)
      .where(and(inArray(chainNodes.status, ["ASKING", "OFFERED", "PLACING", "PAID"]), lt(chainNodes.statusChangedAt, new Date(now.getTime() - CHAIN_SILENT_DAYS * DAY))));
    for (const n of silent) {
      const ref = { threadId: n.threadId, placementId: n.placementId, siteId: n.siteId };
      if (n.followUps < MAX_FOLLOW_UPS) {
        // Keys end with the node id so the step's own actions close them.
        await raiseTask(tx, tenantId, {
          type: "CHAIN_FOLLOW_UP",
          dedupeKey: `CHAIN_FOLLOW_UP:${n.followUps}:${n.id}`,
          ...ref,
          payload: { nodeId: n.id, reason: `No answer for ${CHAIN_SILENT_DAYS} days. Follow up ${n.followUps + 1} of ${MAX_FOLLOW_UPS}.` },
        });
      } else {
        await raiseTask(tx, tenantId, {
          type: "CHAIN_STALLED",
          dedupeKey: `CHAIN_STALLED:${n.id}`,
          ...ref,
          payload: { nodeId: n.id, reason: "Still silent after every follow-up. Drop this step and try the next fallback, or rebuild from B." },
        });
      }
    }

    const prospects = await tx
      .select({
        siteId: inventorySites.id,
        threadId: siteThreads.threadId,
        firstOutreach: sql<Date>`min(${emailMessages.sentAt}) filter (where ${emailMessages.direction} = 'OUTBOUND')`.mapWith(emailMessages.sentAt),
        replied: sql<boolean>`bool_or(${emailMessages.direction} = 'INBOUND')`,
      })
      .from(inventorySites)
      .innerJoin(siteThreads, and(eq(siteThreads.siteId, inventorySites.id), eq(siteThreads.isPrimary, true)))
      .innerJoin(emailMessages, eq(emailMessages.threadId, siteThreads.threadId))
      .where(eq(inventorySites.status, "PROSPECT"))
      .groupBy(inventorySites.id, siteThreads.threadId);
    const cold: string[] = [];
    for (const p of prospects) {
      if (p.replied || !p.firstOutreach) continue;
      const days = (now.getTime() - p.firstOutreach.getTime()) / DAY;
      const step = ACQUISITION_STEPS.findLast((d) => days >= d);
      if (step) {
        await raiseTask(tx, tenantId, {
          type: "FOLLOW_UP_ACQUISITION",
          dedupeKey: `FOLLOW_UP_ACQUISITION:${p.siteId}:${step}`,
          threadId: p.threadId,
          siteId: p.siteId,
          payload: { step, reason: `No reply ${step} days after our first email.` },
        });
      }
      if (days >= COLD_AFTER_DAYS) cold.push(p.siteId);
    }
    if (cold.length) await tx.update(inventorySites).set({ status: "COLD" }).where(inArray(inventorySites.id, cold));
  });
}

// Jev read a favour in a thread; the person working the task confirms it into the ledger.
export async function acceptFavourSuggestion(tenantId: TenantId, taskId: string, userId: string): Promise<void> {
  await withTenant(tenantId, async (tx) => {
    const [task] = await tx
      .update(tasks)
      .set({ status: "RESOLVED", resolvedById: userId, resolvedAt: new Date() })
      .where(and(closable(taskId, userId), eq(tasks.type, "FAVOR_SUGGESTED")))
      .returning();
    if (!task?.siteId) throw new Error("This suggestion is closed or claimed by someone else.");
    const delta = (task.payload as { delta: 1 | -1 }).delta;
    // +1: we placed theirs free (they owe us). -1: they placed ours free (a favour used, or we owe them).
    await tx.insert(favorEntries).values({
      tenantId,
      siteId: task.siteId,
      delta,
      source: delta > 0 ? "GIVEN" : "CALLED_IN",
      note: "Read from the thread by Jev, confirmed",
      createdById: userId,
    });
  });
}

// A partner's request for their link on our site. Placing it free (theyOweUs) gives them a favour, once.
export async function setPartnerRequestStage(
  tenantId: TenantId,
  requestId: string,
  userId: string,
  stage: "AGREED" | "PLACED" | "DECLINED",
  theyOweUs = false,
): Promise<void> {
  await withTenant(tenantId, async (tx) => {
    const [request] = await tx
      .update(partnerRequests)
      .set({ stage, stageChangedAt: new Date() })
      .where(and(eq(partnerRequests.id, requestId), inArray(partnerRequests.stage, ["ASKED", "AGREED"])))
      .returning();
    if (request && stage === "PLACED" && theyOweUs) {
      await tx.insert(favorEntries).values({ tenantId, siteId: request.siteId, delta: 1, source: "GIVEN", note: "Placed their requested link", createdById: userId });
    }
  });
}
