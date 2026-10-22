import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "vitest";
import { classifyLinkCheck } from "@/monitoring/link-check";
import { fetchPageInBrowser, fetchPageOverHttp } from "@/monitoring/monitor";

// Real Chromium against a local page whose link only exists after JavaScript runs.
test("the browser sees links that plain HTTP misses", async () => {
  const server = createServer((_, res) => {
    res.setHeader("content-type", "text/html");
    res.end(`<body><script>const a = document.createElement("a"); a.href = "https://client.com/video"; a.textContent = "AI video"; document.body.append(a);</script></body>`);
  }).listen(0);
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/post`;
  try {
    const [http, browser] = [await fetchPageOverHttp(url), await fetchPageInBrowser(url)];
    expect([classifyLinkCheck(http, "https://client.com/video").result, classifyLinkCheck(browser, "https://client.com/video").result]).toEqual([
      "MISSING",
      "OK",
    ]);
  } finally {
    server.close();
  }
}, 60_000);
