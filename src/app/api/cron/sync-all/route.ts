import { inArray } from "drizzle-orm";
import { systemDb, type TenantId } from "@/db";
import { inboxes } from "@/db/schema";
import { syncPlacementLabels } from "@/gmail/labels";
import { syncInbox } from "@/gmail/sync";
import { isGoogleInvoker } from "@/lib/google-invoker";
import { triagePendingThreads } from "@/triage/triage";

// Safety net for dropped Pub/Sub notifications. Cloud Scheduler: every 10 minutes.
// ponytail: sequential over all inboxes; fan out via Pub/Sub if this outgrows one request.
export async function POST(req: Request) {
  if (!(await isGoogleInvoker(req))) return new Response(null, { status: 401 });
  const rows = await systemDb
    .select({ emailAddress: inboxes.emailAddress })
    .from(inboxes)
    .where(inArray(inboxes.syncState, ["ACTIVE", "NEEDS_RESYNC"]));
  const failed: string[] = [];
  const tenants = new Set<TenantId>();
  for (const { emailAddress } of rows) {
    await syncInbox(emailAddress).then(
      (tenantId) => tenantId && tenants.add(tenantId),
      (err) => {
        console.error("sync failed", emailAddress, err);
        failed.push(emailAddress);
      },
    );
  }
  for (const tenantId of tenants) {
    await triagePendingThreads(tenantId).catch((err) => console.error("triage failed", tenantId, err));
  }
  const labels = await syncPlacementLabels();
  return Response.json({ synced: rows.length - failed.length, failed, labels });
}
