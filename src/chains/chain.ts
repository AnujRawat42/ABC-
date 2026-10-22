// An ABC chain (SPEC §20): the partners standing between a client link on B and the seller who ends it.
// Each node places the link of its parent; the root (B) places the client's link.

export type NodeKind = "SWAP" | "SELLER" | "FAVOUR";
export type NodeStatus = "ASKING" | "OFFERED" | "PICKED" | "INVOICE" | "PAID" | "PLACING" | "LIVE" | "BROKEN";
export type GoalStatus = "Planning" | "Asking" | "Offered" | "Picked" | "Invoice" | "Paid" | "Unwinding" | "Done" | "Stalled" | "Dropped";
export type WaitingOn = "us" | "partner" | "seller" | null;

export type ChainNode = {
  id: string;
  parentId: string | null;
  kind: NodeKind;
  status: NodeStatus;
  fee: number | null;
  followUps: number;
  createdAt: Date;
};

export const MAX_FOLLOW_UPS = 2;

const newestUnbroken = <N extends ChainNode>(nodes: N[], parentId: string | null) =>
  nodes.filter((n) => n.parentId === parentId && n.status !== "BROKEN").sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];

// One branch is pursued at a time, so the live chain is a single path; broken nodes stay only as history.
export function activePath<N extends ChainNode>(nodes: N[]): N[] {
  const path: N[] = [];
  for (let n = newestUnbroken(nodes, null); n; n = newestUnbroken(nodes, n.id)) path.push(n);
  return path;
}

const WORD: Record<NodeStatus, GoalStatus> = {
  ASKING: "Asking",
  OFFERED: "Offered",
  PICKED: "Picked",
  INVOICE: "Invoice",
  PAID: "Paid",
  PLACING: "Unwinding",
  LIVE: "Done",
  BROKEN: "Planning",
};
const WAITING: Record<NodeStatus, WaitingOn> = {
  ASKING: "partner",
  OFFERED: "partner",
  PICKED: "us",
  INVOICE: "us",
  PAID: "seller",
  PLACING: "partner",
  LIVE: null,
  BROKEN: "us",
};

export type GoalView = { status: GoalStatus; waitingOn: WaitingOn; stall: "none" | "amber" | "red"; front: ChainNode | null; margin: number | null };

// Where the goal is, who it waits on, and the margin once the chain's ending is known.
export function goalView(placement: { stage: string; pricePerLink: number | null }, nodes: ChainNode[]): GoalView {
  if (placement.stage === "DECLINED") return { status: "Dropped", waitingOn: null, stall: "none", front: null, margin: null };
  const path = activePath(nodes);
  const end = path.at(-1);
  const price = placement.pricePerLink;
  const margin =
    price === null || !end ? null : end.kind === "FAVOUR" ? price : end.kind === "SELLER" && end.fee !== null ? price - end.fee : null;
  if (!end) return { status: "Planning", waitingOn: "us", stall: "none", front: null, margin };
  const front = path.findLast((n) => n.status !== "LIVE") ?? null;
  if (!front) return { status: "Done", waitingOn: null, stall: "none", front: null, margin };
  const waitingOn = WAITING[front.status];
  const theirs = waitingOn === "partner" || waitingOn === "seller";
  const stall = !theirs || front.followUps === 0 ? "none" : front.followUps >= MAX_FOLLOW_UPS ? "red" : "amber";
  return { status: stall === "none" ? WORD[front.status] : "Stalled", waitingOn, stall, front, margin };
}

export type RouteSite = {
  id: string;
  domain: string;
  insertionPolicy: string;
  insertionFee: number | null;
  favorBalance: number;
  niches: string[];
  dr: number | null;
  replyHours: number | null;
};

export const sells = (s: Pick<RouteSite, "insertionPolicy" | "insertionFee">) =>
  (s.insertionPolicy === "SELLS_ONLY" || s.insertionPolicy === "HYBRID") && s.insertionFee !== null;

// Router (§20.4): a cheap seller ends the chain soonest and keeps the most margin; a site that owes us costs nothing;
// then niche fit, how fast they reply, DR. Sites already in the chain are excluded so it never loops.
export function rankChainOffers<S extends RouteSite>(partner: { niches: string[] }, sites: S[], exclude: Set<string>, limit = 10): S[] {
  const fit = (s: S) => s.niches.filter((n) => partner.niches.includes(n)).length;
  const fee = (s: S) => (sells(s) ? s.insertionFee! : Infinity);
  return sites
    .filter((s) => !exclude.has(s.id))
    .sort(
      (a, b) =>
        fee(a) - fee(b) ||
        Number(b.favorBalance > 0) - Number(a.favorBalance > 0) ||
        fit(b) - fit(a) ||
        (a.replyHours ?? Infinity) - (b.replyHours ?? Infinity) ||
        (b.dr ?? 0) - (a.dr ?? 0),
    )
    .slice(0, limit);
}
