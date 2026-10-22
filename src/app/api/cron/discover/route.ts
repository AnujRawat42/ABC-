import { and, asc, eq, notExists } from "drizzle-orm";
import { systemDb, type TenantId } from "@/db";
import { inboxes, inventorySites } from "@/db/schema";
import { scanInboxPage } from "@/gmail/scan";
import { isGmailQuotaError, type GmailBudget } from "@/gmail/sync";
import { discoverSiteThreads } from "@/inventory/discover";
import { isGoogleInvoker } from "@/lib/google-invoker";
import { triagePendingThreads } from "@/triage/triage";

const TIME_BUDGET_MS = 50_000;
const TRIAGE_BATCH = 50; // triagePendingThreads default limit

// Works through inbox scans the user asked for, then PENDING sites after an inventory import. Cloud Scheduler: every minute.
// Both share one Gmail budget per inbox per run. A quota error is a pause, not a failure: progress is kept and the next run resumes.
// ponytail: one site at a time across all tenants, oldest first; fan out per tenant if imports queue up.
export async function POST(req: Request) {
  if (!(await isGoogleInvoker(req))) return new Response(null, { status: 401 });
  const started = Date.now();
  const budget: GmailBudget = new Map();
  const paused: string[] = [];

  const scans = await systemDb
    .select({ id: inboxes.id, tenantId: inboxes.tenantId, email: inboxes.emailAddress })
    .from(inboxes)
    .where(eq(inboxes.scanState, "PENDING"));
  for (const inbox of scans) {
    try {
      while (Date.now() - started < TIME_BUDGET_MS && !(await scanInboxPage(inbox.tenantId as TenantId, inbox.id, undefined, undefined, budget)));
    } catch (err) {
      if (isGmailQuotaError(err)) paused.push(inbox.email);
      else console.error("inbox scan failed", inbox.email, err);
    }
    // Jev isn't the bottleneck (Gmail is), so clear the whole triage backlog the scan created.
    try {
      while (Date.now() - started < TIME_BUDGET_MS && (await triagePendingThreads(inbox.tenantId as TenantId)) === TRIAGE_BATCH);
    } catch (err) {
      console.error("triage failed", err);
    }
  }

  // Discovery waits until the tenant's scans finish: the scan already holds the threads of the domains it finds.
  const pending = await systemDb
    .select({ id: inventorySites.id, tenantId: inventorySites.tenantId, domain: inventorySites.domain })
    .from(inventorySites)
    .where(
      and(
        eq(inventorySites.discoveryState, "PENDING"),
        notExists(
          systemDb
            .select({ id: inboxes.id })
            .from(inboxes)
            .where(and(eq(inboxes.tenantId, inventorySites.tenantId), eq(inboxes.scanState, "PENDING"))),
        ),
      ),
    )
    .orderBy(asc(inventorySites.createdAt))
    .limit(200);

  let done = 0;
  const failed: string[] = [];
  for (const site of pending) {
    if (Date.now() - started > TIME_BUDGET_MS) break;
    try {
      await discoverSiteThreads(site.tenantId as TenantId, site.id, undefined, undefined, budget);
      // Onboarding: imported threads where the partner wrote last get evaluated right away.
      await triagePendingThreads(site.tenantId as TenantId).catch((err) => console.error("triage failed", err));
      done++;
    } catch (err) {
      if (isGmailQuotaError(err)) {
        paused.push(site.domain);
        break;
      }
      console.error("discovery failed", site.domain, err);
      failed.push(site.domain);
    }
  }
  return Response.json({ done, failed, paused, remaining: pending.length - done - failed.length });
}
