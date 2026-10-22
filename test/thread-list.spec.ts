import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { THREAD_PAGE, threadPage, type ThreadCursor } from "@/app/threads";
import { withTenant } from "@/db";
import { emailThreads } from "@/db/schema";
import { seedTenant } from "./seed";

describe("thread list paging", () => {
  test("pages walk every thread newest first, once each, even when timestamps tie", async () => {
    const { tenantId, inboxId } = await seedTenant();
    const base = Date.parse("2026-10-01T00:00:00Z");
    // Pairs share a timestamp, so the id tiebreak has to carry across page edges.
    const values = Array.from({ length: THREAD_PAGE * 2 + 7 }, (_, i) => ({
      tenantId,
      inboxId,
      gmailThreadId: `g${i}`,
      subject: `s${i}`,
      lastMessageAt: new Date(base + Math.floor(i / 2) * 60_000),
    }));

    const walked = await withTenant(tenantId, async (tx) => {
      const inserted = await tx.insert(emailThreads).values(values).returning({ id: emailThreads.id, at: emailThreads.lastMessageAt });
      const expected = inserted.sort((a, b) => b.at.getTime() - a.at.getTime() || (a.id < b.id ? 1 : -1)).map((t) => t.id);
      const got: string[] = [];
      let after: ThreadCursor | undefined;
      for (;;) {
        const page = await threadPage(tx, eq(emailThreads.tracked, true), after);
        got.push(...page.map((t) => t.id));
        if (page.length < THREAD_PAGE) break;
        after = page.at(-1)!.cursor;
      }
      return { expected, got };
    });

    expect(walked.got).toEqual(walked.expected);
  });
});
