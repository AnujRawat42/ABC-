import { timingSafeEqual } from "node:crypto";
import { OAuth2Client } from "google-auth-library";

const verifier = new OAuth2Client();

// Pub/Sub push and Cloud Scheduler both send a Google-signed OIDC token for INVOKER_SA_EMAIL.
export async function isGoogleInvoker(req: Request): Promise<boolean> {
  // Local dev has no Cloud Scheduler: `x-local-cron: $LOCAL_CRON_SECRET` runs crons by hand. Never in production.
  const secret = process.env.LOCAL_CRON_SECRET;
  const given = req.headers.get("x-local-cron");
  if (process.env.NODE_ENV !== "production" && secret && given) {
    return given.length === secret.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret));
  }
  const token = req.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return false;
  try {
    const ticket = await verifier.verifyIdToken({ idToken: token, audience: process.env.OIDC_AUDIENCE });
    const payload = ticket.getPayload();
    return payload?.email_verified === true && payload.email === process.env.INVOKER_SA_EMAIL;
  } catch {
    return false;
  }
}
