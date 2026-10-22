import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { requireMember } from "@/auth";
import { withTenant } from "@/db";
import { inboxes, inventorySites, placements, taskTypeEnum, tasks, users } from "@/db/schema";
import { ArrowRight, Check, Lock } from "lucide-react";
import { chainTaskText, Empty, label, Module, PageHead } from "../ui";
import { acceptFavourAction, claimTaskAction, closeTaskAction } from "./actions";

const TYPE_TAG: Record<string, string> = {
  MARGIN_BREACH: "tag-red",
  LINK_LOST: "tag-ink",
  INBOX_DISCONNECTED: "tag-red",
  FAVOR_OWED: "tag-red-line",
  SWAP_SETTLEMENT: "tag-warn",
  LOW_CONFIDENCE: "tag-warn",
  FAVOR_SUGGESTED: "tag-warn",
  CHAIN_PAYMENT: "tag-red",
  CHAIN_STALLED: "tag-red",
  CHAIN_DROP: "tag-red-line",
  CHAIN_FEE: "tag-warn",
  CHAIN_GUIDELINES: "tag-warn",
};

type Payload = { delta?: number; reason?: string; asked?: number; max?: number; intent?: string; confidence?: number; swapDomain?: string; email?: string; result?: string; step?: number };

function describe(type: string, p: Payload): string {
  switch (type) {
    case "MARGIN_BREACH":
      return `Partner asks $${p.asked}, above our max of $${p.max}.`;
    case "LOW_CONFIDENCE":
      return `Jev thinks “${p.intent?.replace(/_/g, " ")}” (${Math.round((p.confidence ?? 0) * 100)}%). Check the thread and set the stage.`;
    case "SWAP_SETTLEMENT":
      return `${p.swapDomain} hosts the partner's link but owes us nothing. Pay it cash, or owe it a favour.`;
    case "INBOX_DISCONNECTED":
      return `${p.email} lost Google access. Reconnect it on the inboxes page.`;
    case "FAVOR_SUGGESTED":
      return p.delta! > 0
        ? `Jev read that we placed their link for free (${Math.round((p.confidence ?? 0) * 100)}% sure). Accept to record +1: they owe us a favour.`
        : `Jev read that they placed our link for free (${Math.round((p.confidence ?? 0) * 100)}% sure). Accept to record −1: a favour used, or we owe them.`;
    case "LINK_LOST":
      return `Link check: ${p.result}.`;
    default:
      return type.startsWith("CHAIN_") ? chainTaskText(type, p) : (p.reason ?? "");
  }
}

export default async function TasksPage({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  const member = await requireMember();
  const { type } = await searchParams;
  const filter = (taskTypeEnum.enumValues as readonly string[]).includes(type ?? "") ? (type as (typeof taskTypeEnum.enumValues)[number]) : undefined;

  const { rows, counts } = await withTenant(member.tenantId, async (tx) => ({
    rows: await tx
      .select({ task: tasks, claimedBy: users.name, domain: inventorySites.domain, campaignId: placements.campaignId, inbox: inboxes.emailAddress })
      .from(tasks)
      .leftJoin(users, eq(users.id, tasks.claimedById))
      .leftJoin(inventorySites, eq(inventorySites.id, tasks.siteId))
      .leftJoin(placements, eq(placements.id, tasks.placementId))
      .leftJoin(inboxes, eq(inboxes.id, tasks.inboxId))
      .where(and(inArray(tasks.status, ["OPEN", "CLAIMED"]), filter ? eq(tasks.type, filter) : undefined))
      .orderBy(asc(tasks.createdAt))
      .limit(300),
    counts: await tx
      .select({ type: tasks.type, n: sql<number>`count(*)::int` })
      .from(tasks)
      .where(inArray(tasks.status, ["OPEN", "CLAIMED"]))
      .groupBy(tasks.type),
  }));
  const total = counts.reduce((sum, c) => sum + c.n, 0);

  return (
    <>
      <PageHead title="Tasks" sub="Anything that needs a human. Claim one so nobody else works it twice." />
      <div className="mosaic">
        <Module
          title={filter ? label(filter) : "All open tasks"}
          count={rows.length}
          flush
          meta={
            <span className="inline">
              <a href="/tasks" aria-current={!filter ? "page" : undefined}>All <span className="num">{total}</span></a>
              {counts.map((c) => (
                <a key={c.type} href={`?type=${c.type}`} aria-current={filter === c.type ? "page" : undefined}>
                  {label(c.type)} <span className="num">{c.n}</span>
                </a>
              ))}
            </span>
          }
        >
          {rows.length === 0 ? (
            <Empty title="Nothing needs a human right now">Follow-ups, margin breaches, swap settlements and lost links appear here.</Empty>
          ) : (
            <ul className="rows">
              {rows.map(({ task, claimedBy, domain, campaignId, inbox }) => {
                const mine = task.claimedById === member.userId;
                const lockedByOther = task.status === "CLAIMED" && !mine;
                return (
                  <li key={task.id} style={{ alignItems: "flex-start", opacity: lockedByOther ? 0.6 : 1 }}>
                    <span className={`tag ${TYPE_TAG[task.type] ?? ""}`}>{label(task.type)}</span>
                    <div className="grow">
                      <span className="title" style={{ whiteSpace: "normal" }}>{describe(task.type, task.payload as Payload)}</span>
                      <span className="inline muted small">
                        {domain && task.siteId && <a href={`/inventory/${task.siteId}`}>{domain}</a>}
                        {inbox && <span>{inbox}</span>}
                        {task.threadId && <a href={`/inbox/${task.threadId}`}>Open thread</a>}
                        {campaignId && <a href={`/campaigns/${campaignId}#pipeline`}>Campaign</a>}
                        {task.placementId && task.type.startsWith("CHAIN_") && <a href={`/placements/${task.placementId}`}>Chain</a>}
                        {task.type === "INBOX_DISCONNECTED" && <a href="/inboxes">Inboxes</a>}
                        <span className="num">{task.createdAt.toLocaleDateString()}</span>
                      </span>
                    </div>
                    {lockedByOther ? (
                      <span className="tag tag-gray"><Lock size={12} aria-hidden />&nbsp;Locked by {claimedBy}</span>
                    ) : (
                      <span className="inline">
                        {task.status === "OPEN" ? (
                          <form action={claimTaskAction.bind(null, task.id)}><button type="submit">Claim</button></form>
                        ) : (
                          <span className="tag tag-ok">Yours</span>
                        )}
                        {task.type === "FAVOR_SUGGESTED" ? (
                          <form action={acceptFavourAction.bind(null, task.id)}><button type="submit" className="btn-primary"><Check aria-hidden /> Accept favour</button></form>
                        ) : task.type.startsWith("CHAIN_") && task.placementId ? (
                          <a className="btn btn-primary" href={`/placements/${task.placementId}#next`}>Open chain <ArrowRight aria-hidden /></a>
                        ) : (
                          <form action={closeTaskAction.bind(null, task.id, "RESOLVED")}><button type="submit" className="btn-primary"><Check aria-hidden /> Resolve</button></form>
                        )}
                        <form action={closeTaskAction.bind(null, task.id, "DISMISSED")}><button type="submit" className="btn-quiet">Dismiss</button></form>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Module>
      </div>
    </>
  );
}
