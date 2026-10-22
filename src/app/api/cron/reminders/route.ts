import { systemDb, type TenantId } from "@/db";
import { tenants } from "@/db/schema";
import { isGoogleInvoker } from "@/lib/google-invoker";
import { raiseReminders } from "@/tasks/tasks";

// Follow-up and favour-owed reminders (§7). Cloud Scheduler: hourly.
export async function POST(req: Request) {
  if (!(await isGoogleInvoker(req))) return new Response(null, { status: 401 });
  const failed: string[] = [];
  for (const { id } of await systemDb.select({ id: tenants.id }).from(tenants)) {
    await raiseReminders(id as TenantId).catch((err) => {
      console.error("reminders failed", id, err);
      failed.push(id);
    });
  }
  return Response.json({ failed });
}
