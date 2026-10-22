import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { ChevronLeft, ChevronRight, Plus, TriangleAlert } from "lucide-react";
import { auth, signIn } from "@/auth";
import { favorBalanceOf } from "@/campaigns/campaigns";
import { chainReplyPlacementIds } from "@/chains/chains";
import { withTenant } from "@/db";
import { campaigns, clients, emailThreads, inboxes, inventorySites, partnerRequests, placements, tasks } from "@/db/schema";
import { LOST_LINKS_COUNT } from "@/monitoring/monitor";
import { linksLiveInMonth } from "@/operations/operations";
import { INTENTS } from "@/triage/triage";
import { addFavourAction, moreDeskThreads, recordLinksLiveAction, setFavourBalanceAction } from "./actions";
import { ThreadList } from "./ThreadList";
import { deskShown, inBox, THREAD_PAGE, threadPage } from "./threads";
import { dayKey, dayRange } from "./day";
import { Empty, Module, label, ViewAll } from "./ui";

// Desk boxes in working order: partners waiting on us first, dead ends (quiet) last.
const BOXES: { key: string; name: string; hint: string; quiet?: boolean }[] = [
  { key: "partner", name: "Confirmed partner", hint: "Every partner: said yes or showed interest at some point (price talk and asking what we offer count). Active + cold. Turning down one request doesn't remove them; refusing link exchanges altogether does." },
  { key: "active_partner", name: "Active partner", hint: "A confirmed partner whose thread had a message in the last 2 months." },
  { key: "cold_partner", name: "Cold partner", hint: "A partner (said yes or showed interest, never refused) with no message either way for over 2 months. Worth a new request." },
  { key: "unread", name: "Follow up", hint: "We wrote and the partner never replied: not in this thread, and no real reply in another one (auto-replies don't count)" },
  ...(["price_negotiation", "asks_what_we_offer", "chose_domain", "their_link_request", "declined_request", "link_live", "other"] as const).map((k) => ({ key: k, name: label(k), hint: INTENTS[k] })),
  ...(["declined", "out_of_office"] as const).map((k) => ({ key: k, name: label(k), hint: INTENTS[k], quiet: true })),
  { key: "bounced", name: "Delivery incomplete", hint: "Our email didn't arrive (address not found, blocked or not delivered). Find another contact.", quiet: true },
  { key: "not_link_related", name: "Not link related", hint: INTENTS.not_link_related, quiet: true },
];

type DeskParams = { campaign?: string; day?: string; intent?: string; ops?: string; favour?: string; favourError?: string };

export default async function Desk({ searchParams }: { searchParams: Promise<DeskParams> }) {
  const session = await auth();

  if (!session) {
    return (
      <div className="signin">
        <section className="module" aria-label="Sign in">
          <header className="module-head">
            <h2>Tren</h2>
          </header>
          <div className="module-body">
            <p>The agency&apos;s link-exchange desk: partner inboxes, campaigns, favours and profit in one place.</p>
            <form
              action={async () => {
                "use server";
                await signIn("google");
              }}
            >
              <button type="submit" className="btn-primary">Sign in with Google Workspace</button>
            </form>
            <p className="muted small">Use your company Google account. Personal Gmail accounts can&apos;t sign in.</p>
          </div>
        </section>
      </div>
    );
  }

  const params = await searchParams;
  const now = new Date();
  const range = dayRange(params.day, now);
  const intent = BOXES.find((b) => b.key === params.intent);
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(params.ops ?? "") ? params.ops! : dayKey(now).slice(0, 7);
  const href = (change: Partial<DeskParams>) => {
    const q = new URLSearchParams(Object.entries({ ...params, ...change }).filter((e): e is [string, string] => !!e[1]));
    return q.size ? `/?${q}` : "/";
  };
  const d = await withTenant(session.member.tenantId, async (tx) => {
    const open = inArray(tasks.status, ["OPEN", "CLAIMED"]);
    const tabs = await tx.select({ id: campaigns.id, name: campaigns.name }).from(campaigns).where(eq(campaigns.status, "OPEN")).orderBy(desc(campaigns.createdAt));
    const tab = tabs.find((t) => t.id === params.campaign);
    const shown = deskShown(tx, { campaignId: tab?.id, day: params.day });
    const needsReply = and(eq(emailThreads.needsReply, true), eq(emailThreads.tracked, true), deskShown(tx, { day: params.day }));
    return {
      tabs,
      tab,
      boxCounts: (
        await tx
          .select({ total: sql<number>`count(*)::int`, ...Object.fromEntries(BOXES.map((b) => [b.key, sql<number>`(count(*) filter (where ${inBox(b.key)}))::int`])) })
          .from(emailThreads)
          .where(shown)
      )[0] as Record<string, number>,
      categoryThreads: intent ? await threadPage(tx, and(shown, inBox(intent.key))) : [],
      replies: await tx
        .select({ id: emailThreads.id, subject: emailThreads.subject, intent: emailThreads.jevIntent, at: emailThreads.lastMessageAt, inbox: inboxes.emailAddress })
        .from(emailThreads)
        .innerJoin(inboxes, eq(inboxes.id, emailThreads.inboxId))
        .where(needsReply)
        .orderBy(desc(emailThreads.lastMessageAt))
        .limit(8),
      repliesShown: (await tx.select({ n: sql<number>`count(*)::int` }).from(emailThreads).where(needsReply))[0]!.n,
      tasks: await tx.select({ id: tasks.id, type: tasks.type, at: tasks.createdAt }).from(tasks).where(open).orderBy(asc(tasks.createdAt)).limit(8),
      campaigns: await tx
        .select({
          id: campaigns.id,
          name: campaigns.name,
          client: clients.name,
          target: sql<number>`(select count(*) from placements p where p.campaign_id = ${campaigns.id})::int`,
          live: sql<number>`(select count(*) from placements p where p.campaign_id = ${campaigns.id} and p.stage = 'LIVE')::int`,
          active: sql<number>`(select count(*) from placements p where p.campaign_id = ${campaigns.id} and p.stage not in ('LIVE','DECLINED','NO_RESPONSE','LINK_LOST'))::int`,
        })
        .from(campaigns)
        .innerJoin(clients, eq(clients.id, campaigns.clientId))
        .where(eq(campaigns.status, "OPEN"))
        .orderBy(desc(campaigns.createdAt))
        .limit(6),
      balances: params.favour === "edit" ? await tx.select({ id: inventorySites.id, domain: inventorySites.domain, balance: favorBalanceOf }).from(inventorySites).where(sql`${favorBalanceOf} <> 0`).orderBy(asc(inventorySites.domain)) : [],
      domains: params.favour === "owed" || params.favour === "owe" ? (await tx.select({ d: inventorySites.domain }).from(inventorySites).orderBy(asc(inventorySites.domain))).map((r) => r.d) : [],
      inboxes: await tx.select({ email: inboxes.emailAddress, state: inboxes.syncState, synced: inboxes.lastSyncedAt }).from(inboxes).orderBy(asc(inboxes.emailAddress)),
      figures: {
        replies: (await tx.select({ n: sql<number>`count(*)::int` }).from(emailThreads).where(and(eq(emailThreads.needsReply, true), eq(emailThreads.tracked, true))))[0]!.n,
        tasks: (await tx.select({ n: sql<number>`count(*)::int` }).from(tasks).where(open))[0]!.n,
        chainTasks: (await tx.select({ n: sql<number>`count(*)::int` }).from(tasks).where(and(open, sql`${tasks.type}::text like 'CHAIN_%'`)))[0]!.n,
        chainReplies: (await chainReplyPlacementIds(tx)).length,
        live: (await tx.select({ n: sql<number>`count(*)::int` }).from(placements).where(eq(placements.stage, "LIVE")))[0]!.n,
        inFlight:
          (await tx.select({ n: sql<number>`count(*)::int` }).from(placements).where(inArray(placements.stage, ["REQUESTED", "NEGOTIATING", "AGREED", "PENDING_PARTNER_PLACEMENT", "PENDING_OUR_PLACEMENT"])))[0]!.n +
          (await tx.select({ n: sql<number>`count(*)::int` }).from(partnerRequests).where(inArray(partnerRequests.stage, ["ASKED", "AGREED"])))[0]!.n,
        owedToUs: (await tx.select({ n: sql<number>`coalesce(sum(greatest(${favorBalanceOf}, 0)), 0)::int` }).from(inventorySites))[0]!.n,
        lostLinks: (await tx.execute<{ n: number }>(LOST_LINKS_COUNT))[0]!.n,
        weOwe: (await tx.select({ n: sql<number>`coalesce(sum(greatest(-${favorBalanceOf}, 0)), 0)::int` }).from(inventorySites))[0]!.n,
      },
    };
  });
  const f = d.figures;
  const counts = d.boxCounts;
  const total = counts.total!;
  const dayName = !range ? "" : params.day === "today" ? "today" : params.day === "yesterday" ? "yesterday" : `on ${range.from.toLocaleDateString()}`;

  const ops = await linksLiveInMonth(session.member.tenantId, month);
  const [year, mon] = month.split("-").map(Number) as [number, number];
  const opsByDay = new Map(ops.map((o) => [o.day, o.linksLive]));
  const monthDays = Array.from({ length: new Date(year, mon, 0).getDate() }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
  const opsMax = Math.max(1, ...ops.map((o) => o.linksLive));
  const opsTotal = ops.reduce((sum, o) => sum + o.linksLive, 0);
  const shiftMonth = (by: number) => dayKey(new Date(year, mon - 1 + by, 1)).slice(0, 7);
  const today = dayKey(now);
  const list = href({});

  return (
    <div className="mosaic">
      {f.lostLinks > 0 && (
        <p className="notice span-12" role="alert">
          <TriangleAlert aria-hidden />
          <span className="grow">
            <strong>{f.lostLinks} live link{f.lostLinks === 1 ? " has" : "s have"} gone down.</strong>
          </span>
          <a className="btn" href="/placements?view=live">See live links</a>
        </p>
      )}
      <section className="module span-12" aria-label="Today">
        <nav className="figures" aria-label="Today">
          <a href="/inbox?view=needs-reply"><span className="dt">Need a reply</span><span className={`figure${f.replies ? " red" : ""}`}>{f.replies}</span></a>
          <a href="/tasks"><span className="dt">Open tasks</span><span className={`figure${f.tasks ? " red" : ""}`}>{f.tasks}</span></a>
          <a href="/placements?view=replies"><span className="dt">Chain replies</span><span className={`figure${f.chainReplies ? " red" : ""}`}>{f.chainReplies}</span></a>
          <a href="/tasks"><span className="dt">Chain steps need you</span><span className={`figure${f.chainTasks ? " red" : ""}`}>{f.chainTasks}</span></a>
          <a href="/placements"><span className="dt">Placements in flight</span><span className="figure">{f.inFlight}</span></a>
          <a href="/placements?view=live"><span className="dt">Links live</span><span className="figure">{f.live}</span></a>
          <a href="/?favour=owed" aria-current={params.favour === "owed" ? "page" : undefined}><span className="dt">Favours owed to us</span><span className="figure">{f.owedToUs}</span></a>
          <a href="/?favour=owe" aria-current={params.favour === "owe" ? "page" : undefined}><span className="dt">Favours we owe</span><span className="figure">{f.weOwe}</span></a>
        </nav>
        {params.favour === "edit" && (
          <div className="toolbar" aria-label="Manual edit">
            {d.balances.length === 0 && <span className="muted">No partner has a favour balance yet.</span>}
            {d.balances.map((b) => (
              <form key={b.id} className="inline" action={setFavourBalanceAction.bind(null, b.id)}>
                <span>{b.domain}</span>
                <input type="number" name="balance" step={1} defaultValue={b.balance} aria-label={`Balance for ${b.domain}`} required />
                <button className="btn" type="submit">Save</button>
              </form>
            ))}
            <a href="/?favour=owed">Add favours</a>
          </div>
        )}
        {(params.favour === "owed" || params.favour === "owe") && (
          <form className="toolbar" action={addFavourAction} aria-label="Add favours">
            <input type="hidden" name="direction" value={params.favour} />
            <label className="field">
              <span>{params.favour === "owed" ? "Favours they owe us" : "Favours we owe them"}</span>
              <input type="number" name="count" min={1} step={1} defaultValue={1} required />
            </label>
            <label className="field">
              <span>Partner domain</span>
              <input name="domain" list="inventory-domains" placeholder="Start typing a domain" autoComplete="off" required autoFocus />
              <datalist id="inventory-domains">{d.domains.map((x) => <option key={x} value={x} />)}</datalist>
            </label>
            <label className="field">
              <span>Note</span>
              <input name="note" />
            </label>
            <button className="btn" type="submit">Add</button>
            <a href="/?favour=edit">Manual edit</a>
            <a href="/ledgers">See ledger</a>
            {params.favourError && <p role="alert" className="small">{params.favourError === "domain" ? "That domain is not in your inventory." : "Enter a whole number of 1 or more."}</p>}
          </form>
        )}
      </section>

      <Module
        title={d.tab ? `${d.tab.name} threads` : "All inboxes"}
        count={total}
        span={12}
        meta={
          <span className="inline">
            <a href={href({ campaign: undefined, intent: undefined })} aria-current={!d.tab ? "page" : undefined}>All inboxes</a>
            {d.tabs.map((t) => (
              <a key={t.id} href={href({ campaign: t.id, intent: undefined })} aria-current={d.tab?.id === t.id ? "page" : undefined}>{t.name}</a>
            ))}
          </span>
        }
      >
        <form className="toolbar day-filter" action="/" aria-label="Filter by day">
          <span className="inline">
            <a href={href({ day: undefined })} aria-current={!range ? "page" : undefined}>All time</a>
            <a href={href({ day: "today" })} aria-current={params.day === "today" ? "page" : undefined}>Today</a>
            <a href={href({ day: "yesterday" })} aria-current={params.day === "yesterday" ? "page" : undefined}>Yesterday</a>
          </span>
          {params.campaign && <input type="hidden" name="campaign" value={params.campaign} />}
          {intent && <input type="hidden" name="intent" value={intent.key} />}
          <label className="inline">
            <span className="muted small">Date</span>
            <input type="date" name="day" max={today} defaultValue={range && !["today", "yesterday"].includes(params.day!) ? range.day : ""} required />
          </label>
          <button type="submit" className="btn">Show</button>
        </form>
        {total === 0 ? (
          <Empty title={range ? `No email ${dayName}` : d.tab ? "No threads for this campaign yet" : "No threads yet"}>
            {range ? "Pick another day, or All time." : d.tab ? "Threads appear here once this campaign's requests are sent." : <>Analyse an inbox on <a href="/inboxes">Connected inboxes</a> or import your inventory; Jev sorts every thread it reads into these categories.</>}
          </Empty>
        ) : (
          <>
            <nav className="figures categories" aria-label="Thread categories">
              {BOXES.map((b) => (
                <a key={b.key} href={href({ intent: intent?.key === b.key ? undefined : b.key })} aria-current={intent?.key === b.key ? "true" : undefined} title={b.hint} className={b.quiet ? "quiet" : undefined}>
                  <span className="dt">{b.name}</span>
                  <span className={`figure${counts[b.key] ? "" : " zero"}`}>{counts[b.key]}</span>
                </a>
              ))}
            </nav>
            {intent && (
              <section className="category-threads" aria-label={intent.name}>
                <h3>
                  {intent.name} {dayName} <span className="num">{counts[intent.key]}</span>
                  <a className="small" href={href({ intent: undefined })}>Close</a>
                </h3>
                {d.categoryThreads.length === 0 ? (
                  <p className="muted small">No threads in this category{dayName && ` ${dayName}`}.</p>
                ) : (
                  <ThreadList
                    key={list}
                    initial={d.categoryThreads}
                    pageSize={THREAD_PAGE}
                    more={moreDeskThreads.bind(null, { campaignId: d.tab?.id, day: params.day, intent: intent.key })}
                    base={list}
                  />
                )}
              </section>
            )}
          </>
        )}
      </Module>

      <Module title={range ? `Needs reply · ${dayName}` : "Needs reply"} count={d.repliesShown} span={8} flush meta={<ViewAll href="/inbox" />}>
        {d.replies.length === 0 ? (
          <Empty title={range ? `Nothing to answer ${dayName}` : "Inbox zero"}>New partner messages that need an answer land here after Jev reads them.</Empty>
        ) : (
          <ul className="rows">
            {d.replies.map((t) => (
              <li key={t.id}>
                <div className="grow">
                  <a className="title" href={`/inbox/${t.id}?from=${encodeURIComponent(href({}))}`}>{t.subject || "(no subject)"}</a>
                  <span className="muted small">{t.inbox}</span>
                </div>
                {t.intent && <span className="tag">{label(t.intent)}</span>}
                <span className="num muted small">{t.at.toLocaleDateString()}</span>
              </li>
            ))}
          </ul>
        )}
      </Module>

      <Module title="Tasks" count={f.tasks} span={4} flush meta={<ViewAll href="/tasks" />}>
        {d.tasks.length === 0 ? (
          <Empty title="Nothing waiting">Follow-ups, margin breaches and lost links show up here.</Empty>
        ) : (
          <ul className="rows">
            {d.tasks.map((t) => (
              <li key={t.id}>
                <a className="grow" href={`/tasks?type=${t.type}`}>{label(t.type)}</a>
                <span className="num muted small">{t.at.toLocaleDateString()}</span>
              </li>
            ))}
          </ul>
        )}
      </Module>

      <Module
        title="Open campaigns"
        span={12}
        flush
        meta={
          <>
            <a href="/campaigns/new"><Plus size={14} aria-hidden /> New campaign</a>
            <ViewAll href="/campaigns" />
          </>
        }
      >
        {d.campaigns.length === 0 ? (
          <Empty title="No open campaigns">Start one when a client orders links.</Empty>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Campaign</th><th>Client</th><th className="num">Live / domains</th><th className="num">In flight</th></tr>
              </thead>
              <tbody>
                {d.campaigns.map((c) => (
                  <tr key={c.id}>
                    <td><a href={`/campaigns/${c.id}`}>{c.name}</a></td>
                    <td>{c.client}</td>
                    <td className="num">{c.live} / {c.target}</td>
                    <td className="num">{c.active}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Module>

      <Module title="Inboxes" count={d.inboxes.length} span={4} flush meta={<ViewAll href="/inboxes" label="Manage" />}>
        {d.inboxes.length === 0 ? (
          <Empty title="No inbox connected">
            <a className="btn btn-primary" href="/api/gmail/connect">Connect Gmail</a>
          </Empty>
        ) : (
          <ul className="rows">
            {d.inboxes.map((i) => (
              <li key={i.email}>
                <span className="grow">{i.email}</span>
                <span className={`tag ${i.state === "ACTIVE" ? "tag-ok" : i.state === "AUTH_REVOKED" ? "tag-red" : "tag-warn"}`}>
                  {i.state === "AUTH_REVOKED" ? "Reconnect" : label(i.state)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Module>

      <Module
        title="Operations today"
        span={8}
        meta={
          <span className="inline">
            <a href={href({ ops: shiftMonth(-1) })} aria-label="Previous month"><ChevronLeft size={14} aria-hidden /></a>
            <span>{new Date(year, mon - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" })}</span>
            {month < today.slice(0, 7) && <a href={href({ ops: shiftMonth(1) })} aria-label="Next month"><ChevronRight size={14} aria-hidden /></a>}
          </span>
        }
      >
        <form className="toolbar" action={recordLinksLiveAction}>
          <label className="field">
            <span>Day</span>
            <input type="date" name="day" defaultValue={today} max={today} required />
          </label>
          <label className="field">
            <span>Links gone live</span>
            <input type="number" name="linksLive" min={0} step={1} defaultValue={opsByDay.get(today) ?? ""} required className="ops-count" />
          </label>
          <button type="submit" className="btn-primary">Save</button>
          <p className="muted small grow">Saving a day again replaces its number.</p>
        </form>
        <figure className="ops-chart">
          <figcaption>
            <span className="figure">{opsTotal}</span> <span className="muted small">links live this month, {ops.length} day{ops.length === 1 ? "" : "s"} logged</span>
          </figcaption>
          {ops.length === 0 ? (
            <p className="muted small">No days logged this month. Each day you save appears here as a bar.</p>
          ) : (
            <ol className="ops-bars" aria-label="Links gone live per day">
              {monthDays.map((day) => {
                const n = opsByDay.get(day);
                return (
                  <li key={day} title={`${day}: ${n ?? "not logged"}`} aria-label={`${day}: ${n ?? "not logged"}`} className={day === today ? "today" : undefined}>
                    {n !== undefined && <span className="bar" style={{ height: `${Math.max(2, (n / opsMax) * 100)}%` }} />}
                    <span className="d">{Number(day.slice(8))}</span>
                  </li>
                );
              })}
            </ol>
          )}
        </figure>
      </Module>
    </div>
  );
}
