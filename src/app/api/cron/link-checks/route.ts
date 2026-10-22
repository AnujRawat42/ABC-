import { isGoogleInvoker } from "@/lib/google-invoker";
import { checkLiveLinks } from "@/monitoring/monitor";

// Hourly HTTP check of every LIVE placement (§9). Cloud Scheduler: hourly.
export async function POST(req: Request) {
  if (!(await isGoogleInvoker(req))) return new Response(null, { status: 401 });
  return Response.json(await checkLiveLinks());
}
