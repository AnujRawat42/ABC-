import { sendQueuedDrafts } from "@/drafts/draft";
import { isGoogleInvoker } from "@/lib/google-invoker";

// Sends approved drafts, one per inbox per run. Cloud Scheduler: every minute.
export async function POST(req: Request) {
  if (!(await isGoogleInvoker(req))) return new Response(null, { status: 401 });
  return Response.json(await sendQueuedDrafts());
}
