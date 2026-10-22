import { activePath, type NodeKind, type NodeStatus } from "./chain";

// The ABC canvas (SPEC §21.3): client → B → … left to right. The step still waiting to be offered gets two
// branches (paid insertion sites, inventory sites); picks not yet pursued wait beside the step that made them.

export type CanvasChainNode = {
  id: string;
  parentId: string | null;
  siteId: string;
  domain: string;
  threadId: string | null;
  kind: NodeKind;
  status: NodeStatus;
  fee: number | null;
  followUps: number;
  statusChangedAt: Date;
  createdAt: Date;
  newReply: boolean;
};

export type CanvasInput = {
  client: { name: string; price: number | null };
  b: { siteId: string; domain: string; threadId: string | null; sells: boolean; fee: number | null; newReply: boolean };
  nodes: CanvasChainNode[];
  options: { nodeId: string; siteId: string; domain: string; picked: boolean; sells: boolean; fee: number | null }[];
};

export type DomainData = {
  nodeId: string | null; // null = B before any offer
  siteId: string;
  domain: string;
  threadId: string | null;
  kind: NodeKind | null;
  status: NodeStatus | "NOT_STARTED";
  fee: number | null;
  sells: boolean;
  followUps: number;
  statusChangedAt: Date | null;
  newReply: boolean;
  front: boolean;
  isB: boolean;
};
export type BranchData = { nodeId: string | null; kind: "paid" | "inventory"; offered: string[] };
export type PickData = { nodeId: string; siteId: string; domain: string; sells: boolean; fee: number | null };

export type CanvasNode =
  | { id: string; type: "client"; x: number; y: number; data: CanvasInput["client"] }
  | { id: string; type: "domain"; x: number; y: number; data: DomainData }
  | { id: string; type: "branch"; x: number; y: number; data: BranchData }
  | { id: string; type: "pick"; x: number; y: number; data: PickData };
export type CanvasEdge = { id: string; source: string; target: string; dashed: boolean };

const COL = 300;
const ROW = 160;
const OFFERABLE: (NodeStatus | "NOT_STARTED")[] = ["NOT_STARTED", "ASKING", "OFFERED"];

export function canvasGraph({ client, b, nodes, options }: CanvasInput): { nodes: CanvasNode[]; edges: CanvasEdge[] } {
  const path = activePath(nodes);
  const sellsSite = new Map(options.map((o) => [o.siteId, o.sells]));
  const steps: DomainData[] = path.length
    ? path.map((n, i) => ({
        nodeId: n.id,
        siteId: n.siteId,
        domain: n.domain,
        threadId: n.threadId,
        kind: n.kind,
        status: n.status,
        fee: n.fee,
        sells: n.kind === "SELLER" || (i === 0 ? b.sells : (sellsSite.get(n.siteId) ?? false)),
        followUps: n.followUps,
        statusChangedAt: n.statusChangedAt,
        newReply: n.newReply,
        front: i === path.length - 1,
        isB: i === 0,
      }))
    : [{ nodeId: null, siteId: b.siteId, domain: b.domain, threadId: b.threadId, kind: null, status: "NOT_STARTED", fee: b.fee, sells: b.sells, followUps: 0, statusChangedAt: null, newReply: b.newReply, front: true, isB: true }];

  const out: CanvasNode[] = [{ id: "client", type: "client", x: 0, y: 0, data: client }];
  const edges: CanvasEdge[] = [];
  const link = (source: string, target: string, dashed = false) => edges.push({ id: `${source}>${target}`, source, target, dashed });
  const idOf = (s: DomainData) => s.nodeId ?? "b";

  steps.forEach((s, i) => {
    out.push({ id: idOf(s), type: "domain", x: (i + 1) * COL, y: 0, data: s });
    link(i === 0 ? "client" : idOf(steps[i - 1]!), idOf(s));
  });
  steps.forEach((s, i) => {
    if (!s.nodeId) return;
    const pursued = new Set(nodes.filter((n) => n.parentId === s.nodeId).map((n) => n.siteId));
    const waiting = options.filter((o) => o.nodeId === s.nodeId && o.picked && !pursued.has(o.siteId));
    waiting.forEach((o, k) => {
      const y = s.front ? (k - (waiting.length - 1) / 2) * ROW : (k + 1) * ROW;
      out.push({ id: `pick:${s.nodeId}:${o.siteId}`, type: "pick", x: (i + 2) * COL, y, data: { nodeId: s.nodeId!, siteId: o.siteId, domain: o.domain, sells: o.sells, fee: o.fee } });
      link(idOf(s), `pick:${s.nodeId}:${o.siteId}`, true);
    });
  });

  const front = steps.at(-1)!;
  if (OFFERABLE.includes(front.status) && !(front.status === "NOT_STARTED" && b.sells)) {
    const offered = options.filter((o) => o.nodeId === front.nodeId);
    for (const [kind, y] of [["paid", -ROW / 2], ["inventory", ROW / 2]] as const) {
      const id = `${kind === "paid" ? "paid" : "inv"}:${idOf(front)}`;
      out.push({ id, type: "branch", x: (steps.length + 1) * COL, y, data: { nodeId: front.nodeId, kind, offered: offered.filter((o) => o.sells === (kind === "paid")).map((o) => o.domain) } });
      link(idOf(front), id, true);
    }
  }
  return { nodes: out, edges };
}

export const offerTemplate = (domains: string[]) =>
  `Hi,\n\nThanks for getting back to us. Here are sites we can offer for your link:\n\n${domains.map((d) => `- ${d}`).join("\n")}\n\nWhich one works best for you? Let us know the page and anchor text you would like.\n\nBest regards,`;
