export type LinkCheckResult = "OK" | "MISSING" | "NOFOLLOW" | "PAGE_DOWN" | "BLOCKED";
export type PageFetch = { status: number | null; headers: Headers; html: string; pageUrl: string };

const comparable = (url: string, base?: string) => {
  try {
    const u = new URL(url, base);
    return `${u.hostname.replace(/^www\./, "")}${u.pathname.replace(/(\/|%20)+$/, "")}${u.search}`;
  } catch {
    return null;
  }
};

const attr = (tag: string, name: string) => {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return m ? (m[1] ?? m[2] ?? m[3] ?? "") : null;
};

// ponytail: regex over <a>/<meta> tags, not a DOM parser; enough for "is our link there and followed". Add a parser if pages fool it.
export function classifyLinkCheck(page: PageFetch, targetUrl: string): { result: LinkCheckResult; rel: string | null; robots: string | null } {
  const none = { rel: null, robots: null };
  if (page.status === null) return { result: "PAGE_DOWN", ...none };
  if (page.status === 403 || page.headers.has("cf-mitigated")) return { result: "BLOCKED", ...none };
  if (page.status >= 400) return { result: "PAGE_DOWN", ...none };

  const metaRobots = (page.html.match(/<meta\b[^>]*>/gi) ?? []).find((t) => attr(t, "name")?.toLowerCase() === "robots");
  const robots = [metaRobots && attr(metaRobots, "content"), page.headers.get("x-robots-tag")].filter(Boolean).join("; ") || null;
  const target = comparable(targetUrl);
  const anchor = (page.html.match(/<a\b[^>]*>/gi) ?? []).find((t) => {
    const href = attr(t, "href");
    return href !== null && comparable(href, page.pageUrl) === target;
  });
  if (!anchor) return { result: "MISSING", rel: null, robots };
  const rel = attr(anchor, "rel");
  const unfollowed = /\b(nofollow|sponsored|ugc)\b/i.test(rel ?? "") || /\bnofollow\b/i.test(robots ?? "");
  return { result: unfollowed ? "NOFOLLOW" : "OK", rel, robots };
}
