import { eq } from "drizzle-orm";
import { systemDb } from "@/db";
import { inboxes } from "@/db/schema";
import { gmailForInbox, watchInbox } from "@/gmail/sync";
import { isGoogleInvoker } from "@/lib/google-invoker";

// Gmail watches expire after 7 days. Cloud Scheduler: daily.
export async function POST(req: Request) {
  if (!(await isGoogleInvoker(req))) return new Response(null, { status: 401 });
  const rows = await systemDb.select().from(inboxes).where(eq(inboxes.syncState, "ACTIVE"));
  const failed: string[] = [];
  for (const inbox of rows) {
    try {
      const watchExpiresAt = await watchInbox(gmailForInbox(inbox.refreshTokenEnc));
      await systemDb.update(inboxes).set({ watchExpiresAt }).where(eq(inboxes.id, inbox.id));
    } catch (err) {
      console.error("watch renewal failed", inbox.emailAddress, err);
      failed.push(inbox.emailAddress);
    }
  }
  return Response.json({ renewed: rows.length - failed.length, failed });
}
