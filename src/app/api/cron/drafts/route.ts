import { eq } from "drizzle-orm";
import { InsufficientCreditsError } from "@/billing/credits";
import { systemDb, withTenant, type TenantId } from "@/db";
import { emailThreads } from "@/db/schema";
import { generateDraft } from "@/drafts/draft";
import { isGoogleInvoker } from "@/lib/google-invoker";

const TIME_BUDGET_MS = 50_000;

// Works the bulk "Create drafts for N threads?" queue. Cloud Scheduler: every minute.
export async function POST(req: Request) {
  if (!(await isGoogleInvoker(req))) return new Response(null, { status: 401 });
  const started = Date.now();
  const queued = await systemDb
    .select({ id: emailThreads.id, tenantId: emailThreads.tenantId })
    .from(emailThreads)
    .where(eq(emailThreads.draftRequested, true))
    .limit(200);

  let done = 0;
  const failed: string[] = [];
  for (const thread of queued) {
    if (Date.now() - started > TIME_BUDGET_MS) break;
    const tenantId = thread.tenantId as TenantId;
    try {
      await generateDraft(tenantId, thread.id, { userId: null });
      done++;
    } catch (err) {
      console.error("bulk draft failed", thread.id, err);
      failed.push(thread.id);
      // Out of credits: drop the request instead of retrying every minute. Other errors retry next run.
      if (err instanceof InsufficientCreditsError) {
        await withTenant(tenantId, (tx) => tx.update(emailThreads).set({ draftRequested: false }).where(eq(emailThreads.id, thread.id)));
      }
    }
  }
  return Response.json({ done, failed, remaining: queued.length - done - failed.length });
}
