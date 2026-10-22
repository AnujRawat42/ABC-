import { describe, expect, test } from "vitest";
import { classifyLinkCheck, type PageFetch } from "./link-check";

const page = (html: string, status: number | null = 200, headers: Record<string, string> = {}): PageFetch => ({
  status,
  headers: new Headers(headers),
  html,
  pageUrl: "https://partner.com/blog/post",
});
const target = "https://client.com/video";

describe("classifyLinkCheck", () => {
  test.each([
    ["followed link", page(`<p><a class="x" href="https://client.com/video">AI video</a></p>`), { result: "OK", rel: null, robots: null }],
    ["same URL with www, http and trailing slash", page(`<a href='http://www.client.com/video/'>x</a>`), { result: "OK", rel: null, robots: null }],
    ["href with a stray trailing space", page(`<a href="https://client.com/video%20">x</a><a href="https://client.com/video%20%20/">y</a>`), { result: "OK", rel: null, robots: null }],
    ["nofollow link", page(`<a rel="nofollow noopener" href="https://client.com/video">x</a>`), { result: "NOFOLLOW", rel: "nofollow noopener", robots: null }],
    ["sponsored link", page(`<A HREF="https://client.com/video" REL="sponsored">x</A>`), { result: "NOFOLLOW", rel: "sponsored", robots: null }],
    ["link removed", page(`<a href="https://client.com/other">x</a>`), { result: "MISSING", rel: null, robots: null }],
    ["page noindexed by meta robots", page(`<meta name="robots" content="noindex, nofollow"><a href="https://client.com/video">x</a>`), { result: "NOFOLLOW", rel: null, robots: "noindex, nofollow" }],
    ["X-Robots-Tag nofollow", page(`<a href="https://client.com/video">x</a>`, 200, { "x-robots-tag": "nofollow" }), { result: "NOFOLLOW", rel: null, robots: "nofollow" }],
    ["page gone", page("Not found", 404), { result: "PAGE_DOWN", rel: null, robots: null }],
    ["network error", page("", null), { result: "PAGE_DOWN", rel: null, robots: null }],
    ["403 is recorded as blocked, not lost", page("Forbidden", 403), { result: "BLOCKED", rel: null, robots: null }],
    ["Cloudflare challenge", page("<title>Just a moment...</title>", 503, { "cf-mitigated": "challenge" }), { result: "BLOCKED", rel: null, robots: null }],
  ] as const)("%s", (_, input, expected) => {
    expect(classifyLinkCheck(input, target)).toEqual(expected);
  });
});
