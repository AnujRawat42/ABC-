import { describe, expect, test } from "vitest";
import { forEachConcurrently } from "./jev";

const tick = () => new Promise((r) => setTimeout(r, 5));

describe("forEachConcurrently", () => {
  test("runs every item, never more than the limit at once", async () => {
    let inFlight = 0;
    let peak = 0;
    const done: number[] = [];
    await forEachConcurrently([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      peak = Math.max(peak, ++inFlight);
      await tick();
      inFlight--;
      done.push(n);
    });
    expect({ peak, done: done.sort() }).toEqual({ peak: 3, done: [1, 2, 3, 4, 5, 6, 7] });
  });

  test("a failure stops new items, waits for running ones, then rethrows", async () => {
    const started: number[] = [];
    let running = 0;
    const result = forEachConcurrently([1, 2, 3, 4, 5], 2, async (n) => {
      started.push(n);
      running++;
      await tick();
      running--;
      if (n === 1) throw new Error("boom");
    });
    await expect(result).rejects.toThrow("boom");
    expect({ started, running }).toEqual({ started: [1, 2], running: 0 });
  });
});
