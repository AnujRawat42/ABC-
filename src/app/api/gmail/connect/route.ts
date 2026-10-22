import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireMember } from "@/auth";
import { GMAIL_SCOPE, googleOAuthClient } from "@/gmail/sync";

export async function GET() {
  await requireMember();
  const state = randomBytes(16).toString("hex");
  (await cookies()).set("gmail_oauth_state", state, { httpOnly: true, secure: true, sameSite: "lax", maxAge: 600 });
  redirect(
    googleOAuthClient().generateAuthUrl({ access_type: "offline", prompt: "consent", scope: [GMAIL_SCOPE], state }),
  );
}
