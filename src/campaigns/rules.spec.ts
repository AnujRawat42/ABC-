import { describe, expect, test } from "vitest";
import { placementProfit, readPartners } from "./rules";

describe("placementProfit", () => {
  test("this B's price minus what we paid B or the seller", () => {
    expect([
      placementProfit({ pricePerLink: 180, partnerCost: 75, swapCost: 0 }),
      placementProfit({ pricePerLink: 180, partnerCost: 0, swapCost: 60 }),
      placementProfit({ pricePerLink: null, partnerCost: 0, swapCost: 0 }),
    ]).toEqual([105, 120, 0]);
  });
});

describe("readPartners", () => {
  test("normalizes each domain; blank rows are skipped; bad or repeated rows are reported", () => {
    expect(readPartners(["https://www.Alpha.com/", "beta.io", "", "not a domain", "alpha.com"])).toEqual({
      partners: ["alpha.com", "beta.io"],
      errors: ['"not a domain" is not a domain', "alpha.com is listed twice"],
    });
  });
});
