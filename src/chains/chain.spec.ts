import { describe, expect, test } from "vitest";
import { activePath, goalView, rankChainOffers, type ChainNode, type RouteSite } from "./chain";

let clock = 0;
const node = (id: string, parentId: string | null, over: Partial<ChainNode> = {}): ChainNode => ({
  id,
  parentId,
  kind: "SWAP",
  status: "ASKING",
  fee: null,
  followUps: 0,
  createdAt: new Date(++clock),
  ...over,
});
const open = { stage: "REQUESTED", pricePerLink: 150 };

describe("activePath", () => {
  test("follows the newest unbroken root down its unbroken child", () => {
    const nodes = [
      node("b-old", null, { status: "BROKEN" }),
      node("b", null, { status: "PICKED" }),
      node("x-dead", "b", { status: "BROKEN" }),
      node("x", "b", { status: "PICKED" }),
      node("c", "x", { kind: "SELLER", status: "INVOICE", fee: 60 }),
    ];
    expect(activePath(nodes).map((n) => n.id)).toEqual(["b", "x", "c"]);
  });

  test("no nodes, or only broken ones, is an empty path", () => {
    expect([activePath([]), activePath([node("b", null, { status: "BROKEN" })])]).toEqual([[], []]);
  });
});

describe("goalView", () => {
  test("no chain yet is Planning, waiting on us", () => {
    expect(goalView(open, [])).toEqual({ status: "Planning", waitingOn: "us", stall: "none", front: null, margin: null });
  });

  test("the front is the deepest node not yet live, and says who we wait on", () => {
    const b = node("b", null, { status: "PICKED" });
    const x = node("x", "b", { status: "OFFERED" });
    expect(goalView(open, [b, x])).toEqual({ status: "Offered", waitingOn: "partner", stall: "none", front: x, margin: null });
  });

  test("a seller at the end gives the margin; invoice waits on us, paid waits on the seller", () => {
    const b = node("b", null, { status: "PICKED" });
    const invoice = node("c", "b", { kind: "SELLER", status: "INVOICE", fee: 60 });
    const paid = { ...invoice, status: "PAID" as const };
    expect([goalView(open, [b, invoice]), goalView(open, [b, paid])]).toEqual([
      { status: "Invoice", waitingOn: "us", stall: "none", front: invoice, margin: 90 },
      { status: "Paid", waitingOn: "seller", stall: "none", front: paid, margin: 90 },
    ]);
  });

  test("once the seller's link is live, the chain unwinds up to B", () => {
    const b = node("b", null, { status: "PICKED" });
    const x = node("x", "b", { status: "PLACING" });
    const c = node("c", "x", { kind: "SELLER", status: "LIVE", fee: 40 });
    expect(goalView(open, [b, x, c])).toMatchObject({ status: "Unwinding", waitingOn: "partner", front: x, margin: 110 });
  });

  test("a favour ending costs nothing; root live is Done", () => {
    const b = node("b", null, { status: "LIVE" });
    const f = node("f", "b", { kind: "FAVOUR", status: "LIVE" });
    expect(goalView({ ...open, stage: "LIVE" }, [b, f])).toEqual({ status: "Done", waitingOn: null, stall: "none", front: null, margin: 150 });
  });

  test("follow-ups on a node we wait on turn it Stalled: amber after one, red when used up", () => {
    const asking = (followUps: number) => [node("b", null, { followUps })];
    expect([goalView(open, asking(1)), goalView(open, asking(2))].map((v) => [v.status, v.stall])).toEqual([
      ["Stalled", "amber"],
      ["Stalled", "red"],
    ]);
  });

  test("a declined placement is Dropped", () => {
    expect(goalView({ ...open, stage: "DECLINED" }, [node("b", null, { status: "BROKEN" })])).toMatchObject({ status: "Dropped", waitingOn: null });
  });
});

describe("rankChainOffers", () => {
  const site = (id: string, over: Partial<RouteSite> = {}): RouteSite => ({
    id,
    domain: `${id}.com`,
    insertionPolicy: "UNKNOWN",
    insertionFee: null,
    favorBalance: 0,
    niches: [],
    dr: 10,
    replyHours: null,
    ...over,
  });

  test("cheapest seller first, then favours owed, then niche fit, fast repliers, DR; chain members excluded", () => {
    const sites = [
      site("slow-fit", { niches: ["Tech"], replyHours: 90 }),
      site("fast-fit", { niches: ["Tech"], replyHours: 5 }),
      site("big", { dr: 90 }),
      site("pricey", { insertionPolicy: "HYBRID", insertionFee: 100 }),
      site("cheap", { insertionPolicy: "SELLS_ONLY", insertionFee: 40 }),
      site("no-fee", { insertionPolicy: "SELLS_ONLY" }),
      site("owes", { favorBalance: 2 }),
      site("in-chain", { insertionPolicy: "SELLS_ONLY", insertionFee: 1 }),
    ];
    expect(rankChainOffers({ niches: ["Tech"] }, sites, new Set(["in-chain"]), 6).map((s) => s.id)).toEqual([
      "cheap",
      "pricey",
      "owes",
      "fast-fit",
      "slow-fit",
      "big",
    ]);
  });
});
