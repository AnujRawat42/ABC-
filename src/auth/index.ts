import NextAuth from "next-auth";
import { redirect } from "next/navigation";
import Google from "next-auth/providers/google";
import { joinTenantByDomain, type Member } from "./join-tenant";

declare module "next-auth" {
  interface Session {
    member: Member;
  }
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [Google],
  session: { strategy: "jwt" },
  callbacks: {
    // Workspace accounts only: personal Gmail has no `hd` claim.
    signIn: ({ profile }) => typeof profile?.hd === "string" && profile.email_verified === true,
    async jwt({ token, profile }) {
      if (profile) {
        token.member = await joinTenantByDomain({
          email: profile.email!,
          name: profile.name ?? profile.email!,
          hd: profile.hd as string,
        });
      }
      return token;
    },
    session: ({ session, token }) => ({ ...session, member: token.member as Member }),
  },
});

export async function requireMember(): Promise<Member> {
  const session = await auth();
  if (!session) redirect("/");
  return session.member;
}
