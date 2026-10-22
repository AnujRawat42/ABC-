import { describe, expect, test } from "vitest";
import { dayRange } from "./day";

const now = new Date(2026, 9, 12, 15, 30);

describe("dayRange", () => {
  test("today, yesterday and a picked date cover one local day each", () => {
    expect([dayRange("today", now), dayRange("yesterday", now), dayRange("2026-10-01", now)]).toEqual([
      { day: "2026-10-12", from: new Date(2026, 9, 12), to: new Date(2026, 9, 13) },
      { day: "2026-10-11", from: new Date(2026, 9, 11), to: new Date(2026, 9, 12) },
      { day: "2026-10-01", from: new Date(2026, 9, 1), to: new Date(2026, 9, 2) },
    ]);
  });

  test("yesterday crosses month boundaries", () => {
    expect(dayRange("yesterday", new Date(2026, 10, 1, 9))).toEqual({ day: "2026-10-31", from: new Date(2026, 9, 31), to: new Date(2026, 10, 1) });
  });

  test("missing or malformed means no filter", () => {
    expect([dayRange(undefined, now), dayRange("", now), dayRange("12/10/2026", now), dayRange("2026-13-45", now)]).toEqual([null, null, null, null]);
  });
});
