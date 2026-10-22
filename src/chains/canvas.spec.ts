import { describe, expect, test } from "vitest";
import { canvasGraph, offerTemplate, type CanvasInput } from "./canvas";

const at = (n: number) => new Date(2026, 9, 20, 0, 0, n);
const b = { siteId: "sb", domain: "b.com", threadId: "tb", sells: false, fee: null, newReply: false };
const node = (id: string, parentId: string | null, siteId: string, status: string, kind = "SWAP", n = 0) => ({
  id,
  parentId,
  siteId,
  domain: `${siteId}.com`,
  threadId: `t-${siteId}`,
  kind: kind as "SWAP",
  status: status as "ASKING",
  fee: null,
  followUps: 0,
  statusChangedAt: at(n),
  createdAt: at(n),
  newReply: false,
});
const shape = (input: CanvasInput) => {
  const g = canvasGraph(input);
  return { nodes: g.nodes.map((n) => [n.id, n.type, n.x, n.y]), edges: g.edges.map((e) => `${e.source}>${e.target}`) };
};

describe("canvasGraph", () => {
  test("before any offer: client → B, and B branches into paid and inventory sites", () => {
    expect(shape({ client: { name: "Pollo", price: 180 }, b, nodes: [], options: [] })).toEqual({
      nodes: [
        ["client", "client", 0, 0],
        ["b", "domain", 300, 0],
        ["paid:b", "branch", 600, -80],
        ["inv:b", "branch", 600, 80],
      ],
      edges: ["client>b", "b>paid:b", "b>inv:b"],
    });
  });

  test("B on the paid list is the seller itself: no branches, it is paid directly", () => {
    expect(shape({ client: { name: "Pollo", price: 180 }, b: { ...b, sells: true, fee: 90 }, nodes: [], options: [] }).edges).toEqual(["client>b"]);
  });

  test("B picked X, X is offered sites; B's other pick waits below as a fallback", () => {
    const input: CanvasInput = {
      client: { name: "Pollo", price: 180 },
      b,
      nodes: [node("nb", null, "sb", "PICKED", "SWAP", 0), node("nx", "nb", "sx", "OFFERED", "SWAP", 1)],
      options: [
        { nodeId: "nb", siteId: "sx", domain: "sx.com", picked: true, sells: false, fee: null },
        { nodeId: "nb", siteId: "sy", domain: "sy.com", picked: true, sells: false, fee: null },
        { nodeId: "nb", siteId: "sz", domain: "sz.com", picked: false, sells: true, fee: 50 },
      ],
    };
    expect(shape(input)).toEqual({
      nodes: [
        ["client", "client", 0, 0],
        ["nb", "domain", 300, 0],
        ["nx", "domain", 600, 0],
        ["pick:nb:sy", "pick", 600, 160],
        ["paid:nx", "branch", 900, -80],
        ["inv:nx", "branch", 900, 80],
      ],
      edges: ["client>nb", "nb>nx", "nb>pick:nb:sy", "nx>paid:nx", "nx>inv:nx"],
    });
  });

  test("B picked two sites and none is pursued yet: both wait beside B for the team to choose", () => {
    const input: CanvasInput = {
      client: { name: "Pollo", price: 180 },
      b,
      nodes: [node("nb", null, "sb", "PICKED")],
      options: [
        { nodeId: "nb", siteId: "sx", domain: "sx.com", picked: true, sells: false, fee: null },
        { nodeId: "nb", siteId: "sc", domain: "sc.com", picked: true, sells: true, fee: 60 },
      ],
    };
    expect(shape(input).nodes.slice(2)).toEqual([
      ["pick:nb:sx", "pick", 600, -80],
      ["pick:nb:sc", "pick", 600, 80],
    ]);
  });

  test("a seller ends the chain: no branches after it", () => {
    const input: CanvasInput = {
      client: { name: "Pollo", price: 180 },
      b,
      nodes: [node("nb", null, "sb", "PICKED", "SWAP", 0), node("nc", "nb", "sc", "INVOICE", "SELLER", 1)],
      options: [{ nodeId: "nb", siteId: "sc", domain: "sc.com", picked: true, sells: true, fee: 60 }],
    };
    expect(shape(input).edges).toEqual(["client>nb", "nb>nc"]);
  });
});

describe("offerTemplate", () => {
  test("lists the picked sites and asks which one they want", () => {
    expect(offerTemplate(["alpha.com", "beta.io"])).toBe(
      "Hi,\n\nThanks for getting back to us. Here are sites we can offer for your link:\n\n- alpha.com\n- beta.io\n\nWhich one works best for you? Let us know the page and anchor text you would like.\n\nBest regards,",
    );
  });
});
