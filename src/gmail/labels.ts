import { and, eq, isNotNull, ne, sql } from "drizzle-orm";
import type { Stage } from "@/campaigns/rules";
import { systemDb, withTenant, type TenantId } from "@/db";
import { emailThreads, inboxes, placements } from "@/db/schema";
import { gmailForInbox, type GmailFactory } from "./sync";

export const stageLabel = (stage: Stage) => `Tren/${stage.charAt(0)}${stage.slice(1).toLowerCase().replace(/_/g, " ")}`;

// One-way mirror of placement stages onto Gmail threads as `Tren/<Stage>` labels.
export async function syncPlacementLabels(makeGmail: GmailFactory = gmailForInbox): Promise<{ labeled: number; failed: string[] }> {
  const stale = await systemDb
    .select({
      id: placements.id,
      tenantId: placements.tenantId,
      stage: placements.stage,
      gmailThreadId: emailThreads.gmailThreadId,
      inboxId: inboxes.id,
      refreshTokenEnc: inboxes.refreshTokenEnc,
    })
    .from(placements)
    .innerJoin(emailThreads, eq(emailThreads.id, placements.threadId))
    .innerJoin(inboxes, eq(inboxes.id, emailThreads.inboxId))
    .where(and(isNotNull(placements.threadId), sql`${placements.stage} is distinct from ${placements.labeledStage}`, ne(inboxes.syncState, "AUTH_REVOKED")));

  let labeled = 0;
  const failed: string[] = [];
  for (const inboxId of new Set(stale.map((p) => p.inboxId))) {
    const rows = stale.filter((p) => p.inboxId === inboxId);
    try {
      const client = makeGmail(rows[0]!.refreshTokenEnc);
      const { data } = await client.users.labels.list({ userId: "me" });
      const ids = new Map((data.labels ?? []).map((l) => [l.name!, l.id!]));
      const labelId = async (name: string) => {
        if (!ids.has(name)) ids.set(name, (await client.users.labels.create({ userId: "me", requestBody: { name } })).data.id!);
        return ids.get(name)!;
      };
      for (const p of rows) {
        const add = await labelId(stageLabel(p.stage));
        const remove = [...ids].filter(([name, id]) => name.startsWith("Tren/") && id !== add).map(([, id]) => id);
        await client.users.threads.modify({ userId: "me", id: p.gmailThreadId, requestBody: { addLabelIds: [add], removeLabelIds: remove } });
        await withTenant(p.tenantId as TenantId, (tx) => tx.update(placements).set({ labeledStage: p.stage }).where(eq(placements.id, p.id)));
        labeled++;
      }
    } catch (err) {
      console.error("labeling failed", inboxId, err);
      failed.push(inboxId);
    }
  }
  return { labeled, failed };
}
