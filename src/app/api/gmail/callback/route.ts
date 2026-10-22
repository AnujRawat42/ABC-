import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { requireMember } from "@/auth";
import { withTenant } from "@/db";
import { inboxes } from "@/db/schema";
import { gmailForInbox, googleOAuthClient, watchInbox } from "@/gmail/sync";
import { encryptSecret } from "@/lib/crypto";

const sameString = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export async function GET(req: NextRequest) {
  const member = await requireMember();
  const params = req.nextUrl.searchParams;
  const jar = await cookies();
  const expectedState = jar.get("gmail_oauth_state")?.value ?? "";
  jar.delete("gmail_oauth_state");
  const code = params.get("code");
  if (!code || !expectedState || !sameString(params.get("state") ?? "", expectedState)) redirect("/inboxes?error=state");

  const { tokens } = await googleOAuthClient().getToken(code);
  if (!tokens.refresh_token) redirect("/inboxes?error=no_refresh_token");

  const refreshTokenEnc = encryptSecret(tokens.refresh_token);
  const client = gmailForInbox(refreshTokenEnc);
  const { data: profile } = await client.users.getProfile({ userId: "me" });
  const watchExpiresAt = await watchInbox(client);

  // RLS rejects the upsert if this address is already connected by another tenant.
  const saved = await withTenant(member.tenantId, (tx) =>
    tx
      .insert(inboxes)
      .values({
        tenantId: member.tenantId,
        emailAddress: profile.emailAddress!.toLowerCase(),
        refreshTokenEnc,
        historyId: profile.historyId,
        watchExpiresAt,
      })
      .onConflictDoUpdate({ target: inboxes.emailAddress, set: { refreshTokenEnc, watchExpiresAt, syncState: "ACTIVE" } }),
  ).then(
    () => true,
    () => false,
  );
  redirect(saved ? "/inboxes" : "/inboxes?error=taken");
}
