import { syncInbox } from "@/gmail/sync";
import { isGoogleInvoker } from "@/lib/google-invoker";
import { triagePendingThreads } from "@/triage/triage";

// Gmail -> Pub/Sub -> here. A non-2xx response makes Pub/Sub redeliver.
export async function POST(req: Request) {
  if (!(await isGoogleInvoker(req))) return new Response(null, { status: 401 });
  const body = (await req.json()) as { message?: { data?: string } };
  const { emailAddress } = JSON.parse(Buffer.from(body.message?.data ?? "", "base64").toString() || "{}") as {
    emailAddress?: string;
  };
  const tenantId = emailAddress ? await syncInbox(emailAddress) : null;
  // Triage failures must not trigger redelivery: threads stay triagePending and the next sync retries them.
  if (tenantId) await triagePendingThreads(tenantId).catch((err) => console.error("triage failed", err));
  return new Response(null, { status: 204 });
}
