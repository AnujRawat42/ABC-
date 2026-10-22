import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import { systemDb, withTenant, type TenantId } from "@/db";
import { linkChecks, placements } from "@/db/schema";
import { raiseTask } from "@/tasks/tasks";
import { chromium } from "playwright";
import { classifyLinkCheck, type PageFetch } from "./link-check";

const BROWSER_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

export type FetchPage = (url: string) => Promise<PageFetch>;

export async function fetchPageOverHttp(url: string): Promise<PageFetch> {
  try {
    const res = await fetch(url, {
      redirect: "follow",
      signal: AbortSignal.timeout(15_000),
      headers: { "user-agent": "Mozilla/5.0 (compatible; TrenLinkCheck/1.0)" },
    });
    return { status: res.status, headers: res.headers, html: await res.text(), pageUrl: res.url || url };
  } catch {
    return { status: null, headers: new Headers(), html: "", pageUrl: url };
  }
}

// Real Chromium: runs the page's JavaScript and waits out a Cloudflare challenge redirect if one passes.
// Multi-line header values (seen on Cloudflare sites) are folded to one line; Headers rejects them otherwise.
// Throws only when the browser itself can't start; a page that won't load comes back as status null.
// ponytail: one browser per recheck; share one per run if many links fail the plain check.
export async function fetchPageInBrowser(url: string): Promise<PageFetch> {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ userAgent: BROWSER_UA });
    let res = await page.goto(url, { waitUntil: "load", timeout: 30_000 }).catch(() => null);
    if (res?.headers()["cf-mitigated"]) res = await page.waitForNavigation({ timeout: 15_000 }).catch(() => res);
    if (!res) return { status: null, headers: new Headers(), html: "", pageUrl: url };
    await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
    return { status: res.status(), headers: new Headers(Object.entries(await res.allHeaders()).map(([k, v]): [string, string] => [k, v.replace(/\s*\n\s*/g, ", ")])), html: await page.content(), pageUrl: page.url() };
  } finally {
    await browser.close();
  }
}

// Live placements whose latest check found the link gone (the nav badge and Desk alert).
export const LOST_LINKS_COUNT = sql`select count(*)::int as n from placements p where p.stage = 'LIVE' and (select lc.result from link_checks lc where lc.placement_id = p.id order by lc.checked_at desc limit 1) in ('MISSING', 'NOFOLLOW')`;

// Checks every LIVE placement once. A lost link raises one LINK_LOST task per lost streak, not one a day.
// ponytail: sequential fetches in one request; fan out if the number of live links outgrows the cron timeout.
export async function checkLiveLinks(
  fetchPage: FetchPage = fetchPageOverHttp,
  recheck: FetchPage = fetchPageInBrowser,
): Promise<{ checked: number; lost: number }> {
  const live = await systemDb
    .select({
      id: placements.id,
      tenantId: placements.tenantId,
      liveUrl: placements.liveUrl,
      backlinkUrl: placements.backlinkUrl,
      threadId: placements.threadId,
      siteId: placements.siteId,
    })
    .from(placements)
    .where(and(eq(placements.stage, "LIVE"), isNotNull(placements.liveUrl), isNotNull(placements.backlinkUrl)));

  let lost = 0;
  for (const p of live) {
    const plain = classifyLinkCheck(await fetchPage(p.liveUrl!), p.backlinkUrl!);
    // Anything but OK is rechecked in a real browser before it is recorded or alarms anyone.
    const check =
      plain.result === "OK"
        ? plain
        : await recheck(p.liveUrl!).then(
            (page) => classifyLinkCheck(page, p.backlinkUrl!),
            (err) => (console.error("browser recheck failed", p.id, err), plain),
          );
    const tenantId = p.tenantId as TenantId;
    await withTenant(tenantId, async (tx) => {
      if (check.result === "MISSING" || check.result === "NOFOLLOW") {
        const [lastOk] = await tx
          .select({ id: linkChecks.id })
          .from(linkChecks)
          .where(and(eq(linkChecks.placementId, p.id), eq(linkChecks.result, "OK")))
          .orderBy(desc(linkChecks.checkedAt))
          .limit(1);
        await raiseTask(tx, tenantId, {
          type: "LINK_LOST",
          dedupeKey: `LINK_LOST:${p.id}:${lastOk?.id ?? "never"}`,
          threadId: p.threadId,
          placementId: p.id,
          siteId: p.siteId,
          payload: { result: check.result, url: p.liveUrl },
        });
        lost++;
      }
      await tx.insert(linkChecks).values({ tenantId, placementId: p.id, ...check });
    });
  }
  return { checked: live.length, lost };
}
