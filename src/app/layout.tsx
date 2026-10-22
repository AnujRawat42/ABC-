import { and, eq, inArray, sql } from "drizzle-orm";
import { LogOut } from "lucide-react";
import { Barlow, Barlow_Condensed } from "next/font/google";
import type { ReactNode } from "react";
import { auth, signOut } from "@/auth";
import { withTenant } from "@/db";
import { emailThreads, tasks, tenants } from "@/db/schema";
import { LOST_LINKS_COUNT } from "@/monitoring/monitor";
import { NavTabs } from "./NavTabs";
import "./globals.css";

const condensed = Barlow_Condensed({ subsets: ["latin"], weight: ["600", "700"], variable: "--font-condensed" });
const numeric = Barlow({ subsets: ["latin"], weight: ["600"], variable: "--font-numeric" });

export const metadata = { title: "Tren" };

const CONTRACT = `<!--
THESIS: Tren is a working desk, not a SaaS card grid: dozens of hairline-ruled modules tile one screen so an outreach operator sees inbox, pipeline, tasks and money at once. Refuses the airy sidebar-and-cards admin.
OWN-WORLD: white ground on light gray, ink #111, one utility red #d7000f for module tabs, primary actions, counts and active state only; hairline #e0e0e0 modules, square corners, Barlow Condensed tabs, Barlow tabular figures, system sans body at 13px.
STORY: the operator lands on the Desk, sees what waits (replies, tasks, live links, credits), clicks into the module that needs them, and acts in place.
FIRST VIEWPORT: top bar with TREN wordmark and user; red-underlined tab rail with counts; Desk mosaic: figures strip, Needs reply (8 cols), Tasks (4 cols), Campaigns, Inboxes.
FORM: High-Density Modules (challenger, chosen by user); seed key 63790928.
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, and DESIGN.md
-->`;

export default async function RootLayout({ children }: { children: ReactNode }) {
  const session = await auth();
  const shell = session
    ? await withTenant(session.member.tenantId, async (tx) => ({
        tenant: (await tx.select({ name: tenants.name }).from(tenants))[0]?.name ?? "",
        needsReply: (
          await tx
            .select({ n: sql<number>`count(*)::int` })
            .from(emailThreads)
            .where(and(eq(emailThreads.needsReply, true), eq(emailThreads.tracked, true)))
        )[0]!.n,
        tasks: (await tx.select({ n: sql<number>`count(*)::int` }).from(tasks).where(inArray(tasks.status, ["OPEN", "CLAIMED"])))[0]!.n,
        lostLinks: (await tx.execute<{ n: number }>(LOST_LINKS_COUNT))[0]!.n,
      }))
    : null;

  return (
    <html lang="en" className={`${condensed.variable} ${numeric.variable}`}>
      <body>
        <template dangerouslySetInnerHTML={{ __html: CONTRACT }} />
        {session && shell ? (
          <>
            <header className="topbar">
              <a className="wordmark" href="/">
                <b>TREN</b>
                <small>{shell.tenant}</small>
              </a>
              <div className="who">
                <span className="email">{session.user?.email}</span>
                <span className="tag tag-gray">{session.member.role.toLowerCase()}</span>
                <form
                  action={async () => {
                    "use server";
                    await signOut();
                  }}
                >
                  <button type="submit" className="btn-quiet">
                    <LogOut aria-hidden /> Sign out
                  </button>
                </form>
              </div>
            </header>
            <NavTabs counts={{ needsReply: shell.needsReply, tasks: shell.tasks, lostLinks: shell.lostLinks }} />
            <main className="page">{children}</main>
          </>
        ) : (
          children
        )}
      </body>
    </html>
  );
}
