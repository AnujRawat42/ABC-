"use client";

import "@xyflow/react/dist/style.css";
import { Background, Handle, Position, ReactFlow, type Edge, type Node, type NodeProps } from "@xyflow/react";
import { ArrowLeftRight, ArrowRight, Banknote, Check, CircleSlash, Link2, MailPlus, Plus, RotateCcw, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import type { BranchData, CanvasEdge, CanvasNode, DomainData, PickData } from "@/chains/canvas";
import { offerTemplate } from "@/chains/canvas";
import { MAX_FOLLOW_UPS } from "@/chains/chain";
import { Composer } from "../../inbox/[id]/Composer";
import { MessageBody } from "../../inbox/[id]/MessageBody";
import { Empty, Module } from "../../ui";
import {
  breakNodeAction,
  dropGoalAction,
  followUpAction,
  markLiveAction,
  markPaidAction,
  payDirectAction,
  pursueAction,
  rebuildAction,
  recordPicksAction,
  sendOfferAction,
  setFeeAction,
  type StepResult,
} from "../actions";

export type CanvasThread = {
  subject: string;
  messages: { id: string; direction: "INBOUND" | "OUTBOUND"; fromEmail: string; sentAt: Date; bodyHtml: string | null; bodyText: string }[];
};
type Site = { id: string; domain: string; fee: number | null; dr: number | null; niches: string[]; favorBalance: number; sells: boolean };

const DAY = 86_400_000;
const LIST_LIMIT = 150;
const NODE_WORD: Record<string, string> = {
  NOT_STARTED: "Not contacted",
  ASKING: "Asking what they need",
  OFFERED: "Offer sent",
  PICKED: "Picked; choose next",
  INVOICE: "Invoice and pay",
  PAID: "Paid; they publish",
  PLACING: "Placing the link",
  LIVE: "Live",
  BROKEN: "Dropped",
};
const WAITING: Record<string, string> = { ASKING: "partner", OFFERED: "partner", PAID: "seller", PLACING: "partner" };
const daysSince = (d: Date | null) => (d ? Math.floor((Date.now() - new Date(d).getTime()) / DAY) : null);

function ClientNode({ data }: NodeProps<Node<{ name: string; price: number | null }>>) {
  return (
    <div className="flow-node client">
      <span className="tag tag-ink">Client</span>
      <strong className="flow-domain">{data.name}</strong>
      <span className="muted small">{data.price === null ? "No price set" : `Pays $${data.price} for this link`}</span>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

function DomainNode({ data, selected }: NodeProps<Node<DomainData>>) {
  const days = daysSince(data.statusChangedAt);
  const waiting = WAITING[data.status];
  return (
    <div className={`flow-node domain${data.front && data.status !== "LIVE" ? " now" : ""}${selected ? " selected" : ""}${data.status === "LIVE" ? " done" : ""}`}>
      <Handle type="target" position={Position.Left} />
      <span className="flow-tags">
        <span className={`tag ${data.kind === "SELLER" || (data.status === "NOT_STARTED" && data.sells) ? "tag-red-line" : "tag-gray"}`}>
          {data.isB ? "B" : "Step"}
          {data.kind === "SELLER" || (data.status === "NOT_STARTED" && data.sells) ? " · Seller" : ""}
        </span>
        {data.newReply && <span className="tag tag-red flow-reply">New reply</span>}
      </span>
      <strong className="flow-domain">{data.domain}</strong>
      <span className="small">{NODE_WORD[data.status]}</span>
      <span className="flow-facts muted small">
        {waiting && days !== null && <span className={data.followUps >= MAX_FOLLOW_UPS ? "error" : undefined}>{days}d on {waiting}</span>}
        {data.followUps > 0 && <span>follow-ups {data.followUps}/{MAX_FOLLOW_UPS}</span>}
        {data.fee !== null && <span className="num">${data.fee}</span>}
      </span>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

function BranchNode({ data, selected }: NodeProps<Node<BranchData & { chosen: number }>>) {
  const paid = data.kind === "paid";
  return (
    <div className={`flow-node branch${selected ? " selected" : ""}`}>
      <Handle type="target" position={Position.Left} />
      <span className="flow-branch-title">
        {paid ? <Banknote aria-hidden size={14} /> : <ArrowLeftRight aria-hidden size={14} />}
        {paid ? "Paid insertion sites" : "Inventory sites"}
      </span>
      <span className="muted small">
        {data.chosen > 0 ? `${data.chosen} chosen` : "Choose sites to offer"}
        {data.offered.length > 0 && ` · ${data.offered.length} offered`}
      </span>
    </div>
  );
}

function PickNode({ data, selected }: NodeProps<Node<PickData>>) {
  return (
    <div className={`flow-node pick${selected ? " selected" : ""}`}>
      <Handle type="target" position={Position.Left} />
      <span className="tag tag-gray">Picked · waiting</span>
      <strong className="flow-domain">{data.domain}</strong>
      <span className="muted small">{data.sells ? `Sells · $${data.fee}` : "Exchange"}</span>
    </div>
  );
}

const NODE_TYPES = { client: ClientNode, domain: DomainNode, branch: BranchNode, pick: PickNode };

export function ChainCanvas({
  placementId,
  graph,
  threads,
  threadOfSite,
  pickable,
  events,
  tasks,
  draftCost,
  ended,
}: {
  placementId: string;
  graph: { nodes: CanvasNode[]; edges: CanvasEdge[] };
  threads: Record<string, CanvasThread>;
  threadOfSite: Record<string, string>;
  pickable: Site[];
  events: { id: string; text: string; agent: string | null; by: string | null; at: Date }[];
  tasks: { id: string; type: string; text: string }[];
  draftCost: number | null;
  ended: boolean;
}) {
  const front = graph.nodes.find((n): n is Extract<CanvasNode, { type: "domain" }> => n.type === "domain" && n.data.front)!;
  const [selectedId, setSelectedId] = useState(front.id);
  const [chosen, setChosen] = useState<Map<string, string>>(new Map());
  const [custom, setCustom] = useState<string[]>([]);
  const [writingOffer, setWritingOffer] = useState(false);
  const selected = graph.nodes.find((n) => n.id === selectedId) ?? front;

  const flowNodes: Node[] = useMemo(
    () =>
      graph.nodes.map((n) => ({
        id: n.id,
        type: n.type,
        position: { x: n.x, y: n.y },
        data: n.type === "branch" ? { ...n.data, chosen: pickable.filter((s) => chosen.has(s.id) && s.sells === (n.data.kind === "paid")).length } : n.data,
        selected: n.id === selected.id,
      })),
    [graph.nodes, chosen, pickable, selected.id],
  );
  const flowEdges: Edge[] = useMemo(
    () => graph.edges.map((e) => ({ id: e.id, source: e.source, target: e.target, type: "smoothstep", className: e.dashed ? "flow-edge dashed" : "flow-edge" })),
    [graph.edges],
  );
  const select = (id: string) => (setSelectedId(id), setWritingOffer(false));
  const toggle = (s: Site) => setChosen((m) => (m.has(s.id) ? (m.delete(s.id), new Map(m)) : new Map(m).set(s.id, s.domain)));

  return (
    <>
      <Module title="Chain" span={8} flush meta={<span>Each step places the link of the one before it. Click a domain to work its thread.</span>}>
        <div className="canvas-flow">
          <ReactFlow
            nodes={flowNodes}
            edges={flowEdges}
            nodeTypes={NODE_TYPES}
            onNodeClick={(_, n) => select(n.id)}
            nodesDraggable={false}
            nodesConnectable={false}
            fitView
            fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
            minZoom={0.3}
            maxZoom={1.5}
          >
            <Background gap={24} size={1} color="#d9d9d9" />
          </ReactFlow>
        </div>
        <ol className="canvas-list" aria-label="Chain steps">
          {graph.nodes.map((n) => (
            <li key={n.id}>
              <button type="button" className={n.id === selected.id ? "selected" : undefined} onClick={() => select(n.id)}>
                {n.type === "client" ? `Client · ${n.data.name}` : n.type === "branch" ? (n.data.kind === "paid" ? "Paid insertion sites" : "Inventory sites") : n.type === "pick" ? `Picked · ${n.data.domain}` : `${n.data.domain} · ${NODE_WORD[n.data.status]}`}
                {n.type === "domain" && n.data.newReply && <span className="tag tag-red">New reply</span>}
              </button>
            </li>
          ))}
        </ol>
      </Module>

      <aside className="span-4 canvas-panel" aria-label="Selected step">
        {selected.type === "client" && (
          <Module title="Client">
            <p><strong>{selected.data.name}</strong> pays {selected.data.price === null ? "an unset price" : `$${selected.data.price}`} once this link is live.</p>
            <p className="muted small">The client never sees the chain. Profit is the price minus what the seller at the end charges.</p>
          </Module>
        )}
        {selected.type === "branch" && (
          <SitePicker
            kind={selected.data.kind}
            sites={pickable.filter((s) => s.sells === (selected.data.kind === "paid"))}
            offered={selected.data.offered}
            chosen={chosen}
            toggle={toggle}
            custom={custom}
            setCustom={setCustom}
            onWrite={() => (setSelectedId(front.id), setWritingOffer(true))}
          />
        )}
        {selected.type === "pick" && <PickPanel placementId={placementId} data={selected.data} threadId={threadOfSite[selected.data.siteId] ?? null} threads={threads} />}
        {selected.type === "domain" && (
          <DomainPanel
            key={selected.id}
            placementId={placementId}
            data={selected.data}
            thread={selected.data.threadId ? threads[selected.data.threadId] : undefined}
            offered={graph.nodes.flatMap((n) => (n.type === "branch" && n.data.nodeId === selected.data.nodeId ? n.data.offered : []))}
            pickable={pickable}
            chosen={chosen}
            custom={custom}
            writingOffer={writingOffer && selected.data.front}
            clearOffer={() => (setChosen(new Map()), setCustom([]), setWritingOffer(false))}
            draftCost={draftCost}
            ended={ended}
          />
        )}
      </aside>

      <Module title="Needs you" count={tasks.length} span={4}>
        {tasks.length === 0 ? (
          <p className="muted">Nothing waiting on the team for this link.</p>
        ) : (
          <ul className="rows" style={{ margin: -12 }}>
            {tasks.map((t) => <li key={t.id}><span className="grow">{t.text}</span></li>)}
          </ul>
        )}
      </Module>
      <Module title="Timeline" count={events.length} span={8} flush>
        {events.length === 0 ? (
          <Empty title="Nothing yet">Every offer, pick, payment and live link lands here with who did it.</Empty>
        ) : (
          <ul className="rows">
            {events.map((e) => (
              <li key={e.id}>
                <span className="grow">{e.text}</span>
                <span className="muted small">{e.by ?? e.agent}</span>
                <span className="num muted small">{new Date(e.at).toLocaleString()}</span>
              </li>
            ))}
          </ul>
        )}
      </Module>
    </>
  );
}

function SitePicker({
  kind,
  sites,
  offered,
  chosen,
  toggle,
  custom,
  setCustom,
  onWrite,
}: {
  kind: "paid" | "inventory";
  sites: Site[];
  offered: string[];
  chosen: Map<string, string>;
  toggle: (s: Site) => void;
  custom: string[];
  setCustom: (c: string[]) => void;
  onWrite: () => void;
}) {
  const [q, setQ] = useState("");
  const [typed, setTyped] = useState("");
  const shown = sites.filter((s) => s.domain.includes(q.trim().toLowerCase())).slice(0, LIST_LIMIT);
  const total = chosen.size + custom.length;
  return (
    <Module title={kind === "paid" ? "Paid insertion sites" : "Inventory sites"} count={sites.length} flush>
      <div className="picker-head">
        <p className="muted small">
          {kind === "paid" ? "Sites on your paid list. If they pick one, we pay it and the chain ends." : "Your other partners. If they pick one, that site becomes the next step."}
          {offered.length > 0 && ` Already offered: ${offered.join(", ")}.`}
        </p>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search domains" aria-label="Search domains" />
      </div>
      {shown.length === 0 ? (
        <Empty title={sites.length ? "No domain matches" : kind === "paid" ? "No paid list yet" : "No other partners yet"}>
          {kind === "paid" && !sites.length ? <a href="/inventory">Upload your paid insertion list on Inventory.</a> : null}
        </Empty>
      ) : (
        <ul className="picker-list">
          {shown.map((s) => (
            <li key={s.id}>
              <label>
                <input type="checkbox" checked={chosen.has(s.id)} onChange={() => toggle(s)} />
                <span className="grow">
                  <strong>{s.domain}</strong>
                  <span className="muted small"> {s.niches.slice(0, 2).join(", ")}</span>
                </span>
                {s.favorBalance > 0 && <span className="tag tag-ok">owes us</span>}
                <span className="num muted small">{s.dr === null ? "" : `DR ${s.dr}`}</span>
                {s.sells && <span className="num">${s.fee}</span>}
              </label>
            </li>
          ))}
          {sites.length > shown.length && <li className="muted small">Search to see the other {sites.length - shown.length}.</li>}
        </ul>
      )}
      <form
        className="picker-add"
        onSubmit={(e) => {
          e.preventDefault();
          if (typed.trim()) setCustom([...new Set([...custom, typed.trim().toLowerCase()])]);
          setTyped("");
        }}
      >
        <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="other-site.com" aria-label="Add a domain by hand" />
        <button type="submit"><Plus aria-hidden /> Add</button>
      </form>
      {custom.length > 0 && (
        <p className="inline" style={{ padding: "0 12px" }}>
          {custom.map((d) => (
            <button key={d} type="button" className="tag" onClick={() => setCustom(custom.filter((c) => c !== d))} aria-label={`Remove ${d}`}>
              {d} <X aria-hidden size={12} />
            </button>
          ))}
        </p>
      )}
      <div className="picker-foot">
        <span className="grow">{total} site{total === 1 ? "" : "s"} chosen across both lists</span>
        <button type="button" className="btn-primary" disabled={total === 0} onClick={onWrite}>
          <MailPlus aria-hidden /> Write the offer
        </button>
      </div>
    </Module>
  );
}

function useStep(): [boolean, string | null, (run: () => Promise<StepResult>) => void] {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (fn: () => Promise<StepResult>) =>
    start(async () => {
      setError(null);
      const r = await fn();
      if (r.error) setError(r.error);
      else router.refresh();
    });
  return [pending, error, run];
}

function ThreadView({ thread }: { thread: CanvasThread | undefined }) {
  if (!thread) return <Module title="Thread"><p className="muted">This domain has no primary thread yet. Pick one on its Inventory page.</p></Module>;
  return (
    <Module title="Thread" count={thread.messages.length} flush meta={<span className="ellipsis">{thread.subject}</span>}>
      <div className="panel-thread">
        {thread.messages.map((m) => (
          <article key={m.id} className={m.direction === "OUTBOUND" ? "message out" : "message"}>
            <header>
              <span className={`tag ${m.direction === "OUTBOUND" ? "tag-ink" : ""}`}>{m.direction === "OUTBOUND" ? "Us" : "Partner"}</span>
              <strong>{m.fromEmail}</strong>
              <span className="num muted" style={{ marginLeft: "auto" }}>{new Date(m.sentAt).toLocaleDateString()}</span>
            </header>
            <MessageBody html={m.bodyHtml} text={m.bodyText} />
          </article>
        ))}
      </div>
    </Module>
  );
}

function PickPanel({ placementId, data, threadId, threads }: { placementId: string; data: PickData; threadId: string | null; threads: Record<string, CanvasThread> }) {
  const [pending, error, run] = useStep();
  return (
    <>
      <Module title="Picked site">
        <p><strong>{data.domain}</strong> {data.sells ? `sells insertions at $${data.fee}: moving on with it ends the chain.` : "does exchanges: moving on with it makes it the next step."}</p>
        <button type="button" className="btn-primary" disabled={pending} onClick={() => run(() => pursueAction(placementId, data.nodeId, data.siteId))}>
          <ArrowRight aria-hidden /> Move on with {data.domain}
        </button>
        {error && <p role="alert" className="error">{error}</p>}
      </Module>
      <ThreadView thread={threadId ? threads[threadId] : undefined} />
    </>
  );
}

function DomainPanel({
  placementId,
  data,
  thread,
  offered,
  pickable,
  chosen,
  custom,
  writingOffer,
  clearOffer,
  draftCost,
  ended,
}: {
  placementId: string;
  data: DomainData;
  thread: CanvasThread | undefined;
  offered: string[];
  pickable: Site[];
  chosen: Map<string, string>;
  custom: string[];
  writingOffer: boolean;
  clearOffer: () => void;
  draftCost: number | null;
  ended: boolean;
}) {
  const [pending, error, run] = useStep();
  const [liveUrl, setLiveUrl] = useState("");
  const [liveFailed, setLiveFailed] = useState(false);
  const [fee, setFee] = useState("");
  const [picks, setPicks] = useState<Set<string>>(new Set());
  const [pickTyped, setPickTyped] = useState("");
  const [wantsUrl, setWantsUrl] = useState("");
  const nodeId = data.nodeId;
  const offeredSites = pickable.filter((s) => offered.includes(s.domain));
  const offerDomains = [...chosen.values(), ...custom];

  const markLive = (force: boolean) =>
    run(async () => {
      const r = await markLiveAction(placementId, nodeId!, liveUrl, force);
      setLiveFailed(!!r.error && !force);
      return r;
    });

  return (
    <>
      <Module title={data.domain} meta={data.newReply ? <span className="tag tag-red">New reply</span> : undefined}>
        <p className="inline">
          <span className="tag tag-gray">{data.isB ? "B" : "Step"}</span>
          <strong>{NODE_WORD[data.status]}</strong>
          {data.fee !== null && <span className="num">fee ${data.fee}</span>}
        </p>

        {!ended && data.front && data.status === "NOT_STARTED" && data.sells && (
          <>
            <p className="muted">{data.domain} is on your paid list, so it can place the client&apos;s link for its fee. No chain needed.</p>
            <button type="button" className="btn-primary" disabled={pending} onClick={() => run(() => payDirectAction(placementId))}>
              <Banknote aria-hidden /> Pay {data.domain} directly · ${data.fee}
            </button>
          </>
        )}
        {!ended && data.front && data.status === "NOT_STARTED" && !data.sells && !writingOffer && (
          <p className="muted">Choose sites from the two branches on the right of {data.domain}, then write the offer.</p>
        )}

        {!ended && nodeId && (data.status === "ASKING" || data.status === "OFFERED") && !writingOffer && (
          <div className="panel-step">
            <strong>What did they choose?</strong>
            {offeredSites.length === 0 && <p className="muted small">Nothing offered yet. Choose sites from the branches, or type the site they asked for.</p>}
            {offeredSites.map((s) => (
              <label key={s.id} className="inline">
                <input type="checkbox" checked={picks.has(s.id)} onChange={() => setPicks((p) => (p.has(s.id) ? (p.delete(s.id), new Set(p)) : new Set(p).add(s.id)))} />
                {s.domain} {s.sells && <span className="num muted small">${s.fee}</span>}
              </label>
            ))}
            <input value={pickTyped} onChange={(e) => setPickTyped(e.target.value)} placeholder="Or a site we did not offer" aria-label="A site they chose that we did not offer" />
            <input value={wantsUrl} onChange={(e) => setWantsUrl(e.target.value)} placeholder="The page they want linked (optional)" aria-label="The page they want linked" />
            <span className="inline">
              <button type="button" className="btn-primary" disabled={pending || (picks.size === 0 && !pickTyped.trim())} onClick={() => run(() => recordPicksAction(placementId, nodeId, [...picks], pickTyped ? [pickTyped] : [], wantsUrl.trim()))}>
                <Check aria-hidden /> Record their choice
              </button>
              <button type="button" disabled={pending} onClick={() => run(() => followUpAction(placementId, nodeId))}>Log a follow-up</button>
            </span>
          </div>
        )}

        {!ended && nodeId && data.status === "PICKED" && (
          <p className="muted">They picked more than one site. Click the one to move on with on the canvas; the others stay as fallbacks.</p>
        )}

        {!ended && nodeId && data.status === "INVOICE" && (
          <div className="panel-step">
            <strong>Send them our invoice details, then pay outside Tren.</strong>
            {data.fee === null && (
              <span className="inline">
                <input type="number" min={0} step={1} value={fee} onChange={(e) => setFee(e.target.value)} placeholder="Agreed fee" aria-label="Agreed fee in USD" style={{ width: 120 }} />
                <button type="button" disabled={pending || fee === ""} onClick={() => run(() => setFeeAction(placementId, nodeId, Number(fee)))}>Save fee</button>
              </span>
            )}
            <button type="button" className="btn-primary" disabled={pending} onClick={() => run(() => markPaidAction(placementId, nodeId))}>
              <Banknote aria-hidden /> Mark paid
            </button>
          </div>
        )}

        {!ended && nodeId && (data.status === "PAID" || data.status === "PLACING") && (
          <div className="panel-step">
            <strong>{data.status === "PAID" ? "Waiting for them to publish." : "Their link is live: now they place ours."}</strong>
            <input type="url" value={liveUrl} onChange={(e) => (setLiveUrl(e.target.value), setLiveFailed(false))} placeholder="https://their-site.com/post" aria-label="Live URL" />
            <span className="inline">
              <button type="button" className="btn-primary" disabled={pending || !liveUrl.trim()} onClick={() => markLive(false)}>
                <Link2 aria-hidden /> Check and mark live
              </button>
              {liveFailed && <button type="button" disabled={pending} onClick={() => markLive(true)}>Accept anyway</button>}
              {data.status === "PLACING" && <button type="button" disabled={pending} onClick={() => run(() => followUpAction(placementId, nodeId))}>Log a follow-up</button>}
            </span>
          </div>
        )}

        {!ended && data.front && (
          <span className="inline panel-quiet">
            {nodeId && !data.isB && (
              <button type="button" className="btn-quiet" disabled={pending} onClick={() => run(() => breakNodeAction(placementId, nodeId, "Dropped by the team"))}>
                <CircleSlash aria-hidden /> Drop this step
              </button>
            )}
            {nodeId && (
              <button type="button" className="btn-quiet" disabled={pending} onClick={() => run(() => rebuildAction(placementId))}>
                <RotateCcw aria-hidden /> Rebuild from B
              </button>
            )}
            <button type="button" className="btn-quiet" disabled={pending} onClick={() => confirm("Drop B? The client's link will not go on this domain.") && run(() => dropGoalAction(placementId))}>
              <CircleSlash aria-hidden /> Drop B
            </button>
          </span>
        )}
        {error && <p role="alert" className="error">{error}</p>}
      </Module>

      {data.threadId && writingOffer && (
        <Composer
          key={`offer-${offerDomains.join(",")}`}
          threadId={data.threadId}
          initialBody={offerTemplate(offerDomains)}
          draftCost={draftCost}
          title={`Offer to ${data.domain}`}
          sendLabel={`Send offer · ${offerDomains.length} site${offerDomains.length === 1 ? "" : "s"}`}
          send={async (body) => {
            const r = await sendOfferAction(placementId, nodeId, data.threadId!, [...chosen.keys()], custom, body);
            if (!r.error) clearOffer();
            return r;
          }}
        />
      )}
      <ThreadView thread={thread} />
      {data.threadId && !writingOffer && <Composer key={`reply-${data.threadId}`} threadId={data.threadId} initialBody="" draftCost={draftCost} />}
    </>
  );
}
