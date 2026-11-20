# Tren — Product & Technical Spec (v3)

Replaces `ABC_Link_Exchange_SaaS_Architecture.docx` and `Updated_SaaS_Architecture_and_PRD.docx`.
Status: **approved, built through Phase 6 + inbox-first onboarding, UI styled, running locally.** 144 tests pass, type-checking and `next build` are clean. Only Phase 7 (public launch) is left; the user is now testing locally before hosting.

## Current status / next steps

**Done (Phases 0–6):**
- Tenant isolation: RLS on every table, composite foreign keys, guard tests.
- Token encryption; Google Workspace sign-in (first user of a domain becomes OWNER).
- Gmail connect and sync: Pub/Sub push, history, resync after 404, `invalid_grant` → AUTH_REVOKED + `INBOX_DISCONNECTED` task, crons.
- Inventory import with Jev niche mapping; favor ledger; thread discovery; contacts.
- Jev triage; "Needs reply" view and bulk drafts; Haiku drafts charged in the same transaction; composer and threaded send.
- Campaigns (Phase 4): create, select domains (rank + region/DR filters + paste list + per-domain blog link), review (outreach type, "Create drafts for N?", edit, approve and queue), throttled send queue, pipeline with manual stage/cost/swap edits and profit totals, one-way `Tren/<Stage>` Gmail labels.
- Tasks (Phase 5): `tasks` table with `dedupe_key` (raising is idempotent), atomic claiming, `/tasks` hub with type tabs, "locked by", resolve/dismiss. Wired: `MARGIN_BREACH` and `LOW_CONFIDENCE` from triage, `SWAP_SETTLEMENT` (C owes us → favour spent automatically; else pay cash / owe C a favour), `FOLLOW_UP_OPERATION` (REQUESTED 5d, AGREED 7d), `FAVOR_OWED` (PENDING_OUR_PLACEMENT 48h), `FOLLOW_UP_ACQUISITION` (prospects, 3/7/14d, COLD at 21d), `INBOX_DISCONNECTED`. `/ledgers` shows favour balances + history and credit balance + history.
- Link monitoring (Phase 6): daily `/api/cron/link-checks` stores `link_checks`. Any result other than `OK` from the plain HTTP fetch is rechecked in headless Chromium (Playwright: runs JavaScript, waits out a passing Cloudflare challenge); the browser's verdict is what gets stored. `MISSING`/`NOFOLLOW` raise one `LINK_LOST` task per lost streak; `BLOCKED` is only recorded.

- UI: every page styled in the "High-Density Modules" world (see §19). `PRODUCT.md` holds product facts for the impeccable design skill.
- **Inbox-first onboarding (2026-10-09, user request):** `/inboxes` asks "Analyse this inbox?" per inbox (`inboxes.scan_state`). Yes → `/api/cron/discover` runs `scanInboxPage` (`src/gmail/scan.ts`): one Gmail page (50 threads) per run of threads whose **subject** matches potential / opportunity / link exchange / collaboration / backlink / placement, resumable via `scan_page_token`. Every imported thread the partner wrote in is queued for triage. Triage asks Jev `partner_domain` (Choice over `domainCandidates`: partner sender domains + linked hosts, minus free mail and our own domains) in the same call; an interested reply (`confirmed_partner`, `price_negotiation`, `asks_what_we_offer`, `chose_domain`, `link_live`, `their_link_request`) adds the domain to inventory with **blank DR/traffic/region** (columns now nullable; `thread_needs_review` when confidence < 0.90), linked to the thread. Declines never add a domain. Discovery then finds the domain's other threads and contacts. Inventory shows a "upload your sheet to fill metrics" notice and a **Show thread** link per domain. The Desk has a category board with tabs: **All inboxes** + one per open campaign, threads grouped by Jev intent. Needs-reply now also requires the partner to have written last.
- **Gmail quota fix (2026-10-09):** Gmail caps each mailbox at ~15,000 quota units/min; scan + discovery overran it, and because each ran in one transaction a 403/429 rolled back the page and the next run refetched it (stuck loop). Now: every thread commits on its own; threads already in the DB are linked without refetching; one `GmailBudget` per cron run (`GMAIL_CALLS_PER_RUN` = 600 thread calls per inbox) shared by scan and discovery; `isGmailQuotaError` (our budget, 429, or 403 rate-limit/quota) is a **pause**, reported as `paused` in the discover response, not a failure; discovery waits until the tenant's inbox scans finish, and domains the scan finds skip Gmail discovery entirely (their scanned thread is primary, its senders are the contacts, `discovery_state` DONE at creation; only sheet/pasted domains are searched); the scan loops pages and triage loops batches within the 50s run budget. Not done: metadata-first fetch (fix 5).
- **Endless thread lists (2026-10-22, user request):** `/inbox` and the Desk category list load 50 threads at a time as you scroll (keyset paging on `(last_message_at, id)`, `threadPage` in `src/app/threads.ts`; no more 100 cap). Rows still open the full thread page. A right-side reading pane was tried and dropped (user: cluttered, Send hidden). Reading in Tren never changes Gmail read/unread (user wants them separate).
- **Parallel Jev calls (2026-10-21):** triage and inventory niche mapping ask Jev for up to `JEV_CONCURRENCY` = 8 threads/batches at once (`forEachConcurrently` in `src/jev.ts`) instead of one by one. Triage still runs in one transaction; a failure stops new threads, lets running ones finish, then rolls back as before. Still on `jev-1.13.0`; 1.14 (2026-10-14) needs threshold re-tuning first.
- **Campaign paste → inventory:** pasted domains not in inventory are added (`addDomainsToInventory`, blank metrics, discovery PENDING); discovery attaches the primary thread to DRAFTED placements that had none.
- **Desk figures are links:** Need a reply → `/inbox?view=needs-reply`, Open tasks → `/tasks`, In flight → `/placements`, Links live → `/placements?view=live`, favours → `/ledgers`. New `/placements` page (nav tab) with **In flight** and **Live links** views; live view shows each link's latest check, lost links first. Lost link (latest check `MISSING`/`NOFOLLOW`, `LOST_LINKS_COUNT`) = red count on the Placements tab + alert on the Desk + `LINK_LOST` task. `link-checks` now runs hourly on the dev timer.
- **Email display (2026-10-10):** HTML messages render in a sandboxed iframe (`MessageBody.tsx`: no `allow-scripts`, CSP blocks scripts, links open in a new tab; `allow-same-origin` only to size the frame and toggle quoted text). Quoted history (`.gmail_quote`, `.yahoo_quoted`, `blockquote`) is hidden behind "Show quoted text"; plain-text mail uses `stripQuoted`. `htmlToText` now drops `<head>/<style>/<script>` and decodes numeric entities (this was the "pure HTML" clutter). Remote images load, as in Gmail.
- **Backlinks sheet:** `/placements?view=live` → Import backlinks (Partnered Domain, Blog, Anchored Text, Target URL, Status; `mapBacklinkRows`, `importBacklinks`). Each row = a LIVE placement with **no campaign** (`placements.campaign_id` and `outreach_type` now nullable; partial unique `one_imported_link` makes re-upload idempotent), checked by the hourly link check. Unknown domains go to inventory. Status other than "live" (blank counts as live) is skipped and reported.
- **Their requests (In flight):** `partner_requests` (ASKED → AGREED → PLACED / DECLINED). Triage opens one when Jev reads `their_link_request` on a thread linked to a site. A human moves it on; "Placed · they owe us" writes +1 `GIVEN` once, "Placed · no favour" writes nothing. Desk "in flight" counts these too.
- **Favours from conversations:** triage asks Jev `favour_event` (they_owe_us / we_owe_them / none) in the same call; ≥0.50 raises one `FAVOR_SUGGESTED` task per thread per direction; **Accept favour** writes +1 `GIVEN` or −1 `CALLED_IN`. Manual favours stay on the site page (import / adjustment). Nothing reaches the ledger without a human.
- **Link checks hourly** (dev timer and Cloud Scheduler). Lost links are notified inside Tren only (Placements badge, Desk alert, task), per the user.
- **Agreed for later (when agents handle conversations):** Tasks becomes the single "a human is needed" list, adding "Draft ready to approve" and "Agent unsure"; Needs reply folds into it.
- **Desk rework (2026-10-12, user request):** the category board counts **every** tracked thread with SQL `GROUP BY` (it used to group only the newest 300 and list 6 per group, which is why e.g. 43 confirmed partners showed as 2). Categories are clickable count boxes (`.figures.categories`); clicking one lists that category's newest 100 threads below. Day filter `?day=today|yesterday|YYYY-MM-DD` (`src/app/day.ts`, server time zone) applies to the board and Needs reply only: a thread counts when any of its messages was sent that day. Top figures stay all-time. **Operations today** module (right of Inboxes): the team types "links gone live" per day into `daily_operations` (one row per tenant+day, re-saving replaces), shown as a per-month bar chart with month navigation (`?ops=YYYY-MM`). **Warmup mail** (subject contains "warmup") is excluded from the scan and discovery Gmail queries (`NO_WARMUP`); the 9 already imported were deleted from the dev DB.
- **Triage accuracy (2026-10-12, user request):** (1) A message from our own domain (tenant `google_domain` or any inbox's domain) is stored as OUTBOUND even without Gmail's SENT label (`storeMessages`): teammates CC'd into an inbox were being read as the partner (224 bogus "their link request"). (2) Bounces (sender `mailer-daemon`/`postmaster`, or subject "Undeliverable…", "Delivery Status Notification…", etc.; `isBounce`) are filed as intent `bounced` by code, no Jev call (256 were in "not link related"). (4) Intent `declined` now means refusing link exchanges/insertions altogether; turning down one request, domain or price is `declined_request` (closes the placement like `declined`, keeps the partner, own Desk box "Declined request"). (5) Partner = Jev `ever_agreed` (said yes **or showed interest**: interested, asked for our sites, shared sites/price, asked for our request; automatic replies don't count) and latest intent not `declined`. Desk splits partners by activity: **Confirmed partner** (a message in the last 2 months) and **Cold partner** (none for over 2 months). **Follow up** = threads where the partner never wrote (replaces "No reply yet"). (3) Sticky confirmed partner: triage also asks Jev `ever_agreed` (did the partner at any point agree?); ≥0.50 sets `email_threads.partner_confirmed_at` once, never cleared. The Desk "Confirmed partner" box = `partner_confirmed_at` set or latest intent `confirmed_partner`, excluding threads whose latest intent is `declined`. Desk boxes are ordered by work (partners waiting on us first; declined, out of office, bounced, not link related, "No reply yet" are quiet), bigger, with a hover hint per box. **Pending:** run `db/fix-teammates-bounces.sql` once on the dev DB to correct rows imported before this.
- **Partner boxes + "Other" cleanup (2026-10-13, user request):** Desk partner boxes are now **Confirmed partner** (all partners = active + cold), **Active partner** (message in last 2 months) and **Cold partner**. Triage also sets `partner_confirmed_at` when the intent is `price_negotiation` or `asks_what_we_offer` (≥0.50), so those always count as partners. Intent descriptions sharpened: a partner waiting on/chasing us → `asks_what_we_offer`; sharing guidelines/conditions/sites → `confirmed_partner`; Slack digests, reports, job applications, ticket auto-replies → `not_link_related`. The 98 dev `other` threads were re-triaged (58 moved, 40 stay); 3 newsletters Jev misread as partners were set by hand (`jev_model = 'manual'`). Fixed: `storeMessages` (`sync.ts`) now also queues a never-evaluated thread the partner wrote in when we wrote last (15 such dev threads were stuck with no category; backfilled and triaged).
- **Partner domains (2026-10-13, user request):** (1) Domains written in our own messages (`mentionedDomains`) are sites we offered: never partner link-candidates (`domainCandidates(…, offered)`; a sender domain still counts). (2) On a thread **we** started, `subjectBrand` reads the partner's name from our subject ("… Request/Collaboration/Opportunity for|with|on X", "X x Scalelinks", "Boost X's Authority") and `brandDomain` matches it to a candidate by name; a clear match decides without Jev, otherwise Jev picks as before. Free-mail senders give no domain (ignored). (3) Triage asks for the partner's domain unless the thread already has its **primary** site (a mention link no longer blocks it). (4) Any partner thread (ever agreed, or an interested intent; not `declined`) adds its domain to inventory, not only interested intents. (5) Discovery links a thread to a domain only if someone on that domain is a sender/recipient or the partner names it in their own (unquoted) text (`involvesDomain`). Dev cleanup: 405 of 788 mention-only links removed (2 wrong primaries; those 2 sites re-queued for discovery), 168 partner threads re-triaged: inventory 180 → 273, partner threads with a domain 317/340.
- **Bounces and Follow up (2026-10-13, user request):** a thread is `bounced` (by rule) only when **every** reply in it is a bounce; if a person ever replied, Jev reads it with bounce messages left out of the conversation (13 dev threads moved out, e.g. Leadfuze link live, Writesonic, TargetBay). Desk **Follow up** also excludes a thread when someone it was sent to gave a real reply (not out of office / bounce / not link related) in another thread, since Gmail sometimes splits replies into a new thread (24 dev threads; Follow up 1,658 → 1,634).
- **Live links tab (2026-10-16, user request):** nav tab `/live-links` renders the same view as `/placements?view=live` (kept there too; lost-link badge on both). **Add live link** button (`?add=1`) opens a form (domain, live URL, anchor, target URL, live since) → `addLiveLinkAction` validates through `mapBacklinkRows` and stores via `importBacklinks` (LIVE, no campaign, `live_at` set), so the hourly link check picks it up.
- **Sync picks up new scan-subject threads (2026-11-20, user request):** history sync used to import a brand-new thread only when a known partner contact was on it, so new outreach/replies from anyone else never reached Tren after the one-time scan. Now a new thread whose subject matches the scan words (`SCAN_WORDS` in `sync.ts`, also builds `SCAN_QUERY`; warmup excluded) is imported too and queued for triage. Dev DB: both inboxes' scans re-queued (`scan_state` PENDING) to backfill Nov 5–20. Dev timer (`src/instrumentation.ts`, user request): `sync-all` every 10 minutes instead of every minute; all dev crons now share one minute tick, which also fixes the hourly jobs (reminders, link-checks) being skipped when they fired at the same moment as the minute jobs.
- Local development: dev DB `tren` migrated through `0015` `src/instrumentation.ts` runs the cron routes automatically during `npm run dev` (see "Running locally" below).

- **ABC chains (2026-10-19, user request):** design in §20, all 7 build steps done (§20.6, §20.7). 199 tests pass, typecheck and `next build` clean; dev DB migrated through `0018`. Not yet checked visually: needs a signed-in screenshot round of `/placements/[id]`, the campaign pipeline Chain column, `/tasks` chain tasks and the site page.

- **ABC canvas (2026-10-20, user request):** new manual flow agreed, see §21. It overrides the campaign selection/outreach types/margin floor and the automatic chain agents. All 7 steps of §21.5 done (2026-10-21). 172 tests pass, typecheck and `next build` clean, dev DB migrated through `0019`. Not yet checked visually: needs a signed-in screenshot round of `/campaigns/new`, `/campaigns/[id]` and the canvas `/placements/[id]` (desktop + mobile).

- **Inventory dropdown on campaign domains (2026-10-21, user request):** the domain field in `PartnerRows` (new campaign + add to campaign) suggests every inventory domain via a native `<datalist>`; typing a domain not in inventory still works and adds it.
- **Link details moved to the canvas (2026-10-21, user request):** the "Link details" module is gone from `/campaigns/new`; price (also removed from the B rows), anchor, client URL and blog link are set per placement on `/placements/[id]` ("Client deal" module, `setLinkDetailsAction`). Migration `0020` makes `anchor_text`/`backlink_url` nullable on `campaigns` and `placements`; dev DB migrated through `0020`.

- **Single ABC (2026-10-22, user request):** `/campaigns/single` (button next to "New campaign"): pick an existing client (fills name + website) or type a new one, plus one domain. `createSingleAbcAction` calls `createCampaign` with the fixed name `SINGLE_ABC` ("Single ABC", `src/campaigns/rules.ts`); the list shows a "Single" tag on it. No schema change. Same client + domain may repeat across Single ABC campaigns. 178 tests pass, `next build` clean. Not yet checked visually (needs a signed-in screenshot).
- **Campaign delete + website input (2026-10-23, user request):** the client Website box accepts `xyz.com` (`normalizeWebsite` → `https://xyz.com`; the client match ignores a trailing slash). Delete button on `/campaigns` rows and the campaign page (`deleteCampaign`, confirm dialog): removes placements, chain nodes/events, offers, tasks and link checks; keeps the client and inventory. Refused when a `favor_entries` row points at one of its links (ledger is append-only). 182 tests pass.

**Next, in order:**
0. Signed-in visual check of the §21 pages, fix in one batch. Open default to confirm with the user: offer email = template + AI draft button.
1. **Finish the user's first local run** (they were mid-way): restart `npm run dev`, connect Gmail on `/inboxes`, click **Analyse inbox** (or import a few real partner domains on `/inventory`), wait ~1 min, check `/inbox` for Jev-categorized threads. Watch the terminal for `[dev cron] … 200` lines. Fix whatever breaks.
2. **Finish the impeccable design run** (not done yet): the user signs in inside the in-app browser pane, then one batched desktop + mobile screenshot round of every page, fix in one batch, spawn the `impeccable-finish-reviewer` agent with the screenshots, the direction contract (top of `<body>` in `src/app/layout.tsx`) and `PRODUCT.md`, then spawn `impeccable-documenter` to write `DESIGN.md`. Seed key `63790928`.
3. Phase 7 (see §16). Optional polish noted in the decisions log (§17).

**Running locally** (Postgres in Docker on 5433, app on 3000):
- `npm run db:up`, then `set -a; source .env; set +a; npx drizzle-kit migrate` after pulling new migrations (the dev DB is not migrated by tests; tests use `tren_test`).
- `npm run dev`. While it runs, `src/instrumentation.ts` POSTs `sync-all`, `discover`, `drafts`, `send-queue` every minute (first run after 10s) and `reminders` + `link-checks` hourly, authenticated with header `x-local-cron: $LOCAL_CRON_SECRET`. `isGoogleInvoker` accepts that header only when `NODE_ENV !== "production"` and the secret is set. `renew-watches` is not on the dev timer; curl them by hand with the same header.
- Approved drafts really send from the user's Gmail within about a minute.
- Sign-in needs a Google Workspace account (the user's domain is `scalelinks.com`). Gmail connect needs redirect URI `http://localhost:3000/api/gmail/callback` and the Gmail API enabled on the OAuth project.
- `.env` status: Google OAuth and `TYPESAFE_API_KEY` set; `ANTHROPIC_API_KEY` empty (drafts fail until set); `LOCAL_CRON_SECRET` set. The `TYPESAFE_API_KEY` value was printed once in a session transcript; the user was advised to rotate it.

**Manual setup still needed from the user (only at the end, before real use):**
- **Google Cloud:**
  - OAuth client with redirect URIs `/api/auth/callback/google` and `/api/gmail/callback`; consent screen set to Internal.
  - Pub/Sub topic with `gmail-api-push@system.gserviceaccount.com` as publisher, and a push subscription to `/api/gmail/push`.
  - An invoker service account.
  - Cloud Scheduler jobs: `/api/cron/sync-all` (10 min), `/api/cron/discover`, `/api/cron/drafts`, `/api/cron/send-queue` (every minute), `/api/cron/reminders` (hourly), `/api/cron/renew-watches`, `/api/cron/link-checks` (hourly).
  - Cloud SQL with a `tren_app` login role; Cloud Run.
  - The Cloud Run image needs Chromium for link rechecks: build from `mcr.microsoft.com/playwright` or run `npx playwright install --with-deps chromium` in the Dockerfile. Without it, rechecks fail and the plain HTTP result is kept.
- **`.env` values:** `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `GMAIL_PUBSUB_TOPIC`, `INVOKER_SA_EMAIL`, `OIDC_AUDIENCE`, `TYPESAFE_API_KEY`, `ANTHROPIC_API_KEY`. Do **not** set `LOCAL_CRON_SECRET` in production (it is ignored there anyway).

---

## 1. What Tren is

Tren organizes the Gmail inboxes where a link-building agency does business. It does not replace Gmail.

- It syncs only the threads that matter: threads with partner domains in the inventory.
- Jev reads those threads and decides what each one needs: reply needed or not, intent, extracted facts.
- Claude Haiku 4.5 writes drafts, but only after the user says yes.
- A human always sends. Every email goes out from the user's real Gmail account.
- It tracks the money: campaign price, partner cost, swaps, favors, and profit.

Built multi-tenant from day one. Our agency is tenant #1. Public launch later.

## 2. Core principles

1. **AI never sends.** Jev decides, Haiku drafts, a human approves and sends.
2. **No draft without user intent.** Tren asks "create drafts for N threads? (cost)" before generating.
3. **Gmail stays the source of truth.** Anything done in native Gmail is synced back into Tren.
4. **Tenants are isolated at the database level,** not just in app code (see §11).
5. **Ledgers are append-only.** Favors and credits are histories, never edited numbers.

## 3. Onboarding (first login)

1. **Sign in with Google** (Workspace accounts only).
2. **Connect inboxes.** OAuth each outreach Gmail account (target: 10, can grow).
3. **Upload inventory** (CSV or Google Sheet export).
   - Required columns: `domain`, `DR`, `traffic`, `region`, `industry`.
   - Optional columns: `DA`, `has favour` (yes/no), `favour count` (number, only used when `has favour` = yes).
   - Tren auto-maps headers. Jev maps free-text `industry` to Tren's niche list (§5.1) using a Choice question. The user reviews any low-confidence mappings.
   - `has favour` = yes creates an opening `FavorEntry` of type `IMPORT`, with delta = `favour count`. If the count is blank, it counts as 1.
3b. **Or analyse the whole inbox** (asked per inbox after connecting). Only threads whose subject mentions potential, opportunity, link exchange, collaboration, backlink or placement are read. Jev categorizes each one (shown on the Desk) and picks the partner's domain from code-found candidates; partners who replied with interest go into inventory with blank metrics until the sheet is uploaded. Declines are not added.
4. **Thread discovery** (background job).
   - For every domain × every inbox, search Gmail for the domain name.
   - Tren lists **all** matching threads per domain, across all inboxes.
   - Jev pre-selects the most likely **primary thread**: one per domain across all inboxes.
   - The user confirms it, or marks threads as "not in use" so they stop being tracked.
   - **Partner contact emails** are pulled from the participants of the matched threads, excluding our own inboxes. They're listed per domain, and the user can edit them.
5. **Triage.** Jev reads the last 10–20 messages of each primary thread.
   - Tren says: *"Found N threads where a reply is needed. Create drafts? (≈ $X) [Yes] [No]"*.
   - Yes → Haiku drafts each one into the review queue.
   - No → the threads stay in the "Reply needed" view, each with its own [Generate draft] button.

After onboarding, every new incoming email on a tracked thread goes through the same triage. Tren shows a "Reply needed" badge and never drafts on its own.

## 4. Inbox workspace

- **A unified inbox of tracked threads** from all connected Gmail accounts. Each thread shows its domain, niche, Jev intent badge and placement stage.
- **Search:** full text across messages, plus filters (domain, niche, DR range, region, stage, inbox).
- **Thread view and partner sidebar:**
  - domain metrics
  - favor balance and history
  - current placements
  - contacts
  - all threads for this domain, with the primary marked
- **Composer:**
  - [Generate draft] button (shows its cost)
  - the user edits the draft
  - [Send] sends through the Gmail API from the thread's own inbox, so it lands in Gmail's Sent folder and in the right thread
- **Two-way Gmail labels** (`Tren/Negotiating`, `Tren/Live`, …), so the team sees status inside Gmail too.
- **Single manual request:** from a thread, [Request link] → pick campaign and outreach type → draft.

## 5. Campaigns (new client order)

### 5.1 Create campaign
The [New campaign] form asks for:
- client name and website
- **client niche** (picked from the niche list)
- number of links
- price per link (USD)
- minimum margin per link (USD)
- **link details** sent in every request:
  - **anchor text**
  - **backlink**: the client URL the link points to
  - **blog link**: the page where we want our link placed. A campaign default can be set, and it can be overridden per domain in step 5.3.

**Niche list** (one shared list for clients and inventory; inventory sites can have several):
SaaS/Software · AI · Tech · Marketing/SEO · Business · Finance · Crypto/Web3 · Real Estate · Health · Fitness · Lifestyle · Fashion/Beauty · Travel · Food · Home/Garden · Parenting · Pets · Education · Career · News/General · Entertainment · Gaming · Sports · Automotive · Legal · Gambling · CBD/Cannabis · Multi-niche.

### 5.2 Select domains
1. **Pick the source:** the whole Tren inventory, or an uploaded/pasted list of domains.
2. **Filter in code:** region, DR/traffic thresholds (optional), and drop domains already used for this client.
3. **Jev ranks relevance:** a Score question per domain ("how relevant is site niche X to client niche Y": not / loosely / closely / same niche), batched in one call. Exact niche matches rank first.
4. **Shows a ranked list** with niche and score for each domain.
5. **The user selects or deselects** domains (or pastes their own list).

### 5.3 Outreach type per selected domain
Tren proposes one, and the user can change it:

| Type | When | Draft content |
|---|---|---|
| `FAVOR_CALL_IN` | Partner already owes us (favor balance > 0) | Ask them to place the client's link as the favor they owe. No cost. |
| `SWAP_OFFER` | Default | Ask for the placement and offer 5–8 of our domains for them to pick from. |
| `CASH_OFFER` | Partner known to work for cash | Ask for a placement at a price ≤ max partner cost. |

**Picking the 5–8 domains to offer in a swap:**
- Candidates come from the inventory, excluding the partner's own domain.
- Ranked by relevance to that partner's niche.
- Domains that owe us favors come first, because placing on them costs us nothing.

### 5.4 Drafts and sending
1. Tren asks: *"Create drafts for N domains? (≈ $X) [Yes] [No]"*.
2. Each draft goes on the domain's **primary thread**.
3. The drafts land in a **review queue**. The user edits, approves, then sends.
4. **Sending is throttled:** about one email every 30–60 seconds per inbox, to stay under Gmail's limits.
5. Each sent request creates a `Placement` at stage `REQUESTED`.

### 5.5 Pipeline
Kanban per campaign:
`REQUESTED → NEGOTIATING → AGREED → PENDING_PARTNER_PLACEMENT / PENDING_OUR_PLACEMENT → LIVE` (side exits: `DECLINED`, `NO_RESPONSE`, `LINK_LOST`).

Jev reads each reply (§5.6) and suggests the stage change and facts:
- the partner's price ask
- which offered domain they chose
- the live URL

High-confidence suggestions apply automatically. Low-confidence ones become tasks for a human.

### 5.6 How Jev is used (applies everywhere)

From Jev's docs (jev-1.13):
- It picks from options you give it. It **does not generate or extract text**.
- It's weak at math, dates and counting.
- Its accuracy drops when the input contains irrelevant text.

Tren's rules follow from that:
- **Pin the version** with `model: "jev-1.13.0"`, not `jev-latest`, so a new release can't silently change answers we tuned thresholds against.
- **Clean the input** before sending: the last 10–20 messages, with quoted earlier replies and signatures removed, and only the fields the question needs.
- **Extraction = regex + Choice.** Code finds the candidate values (dollar amounts, URLs, offered domains), then Jev's Choice picks the right one, with a `none` option.
- **All math and date logic in code:** margin checks, follow-up timers, favor balances.
- **One call per thread** carrying all questions (fan-out), which is cheaper and faster than separate calls.
- **Gating:** Choice and Score use the `confidence` value; Noul uses the distance from 0.5.
  - Act automatically when confidence is at least 0.90.
  - Ask a human when it's between 0.50 and 0.90.
  - Ignore the answer below 0.50.
  - Thresholds are set per tenant.

**Triage call per thread (one request):**

| Key | Type | Question / options |
|---|---|---|
| `needs_reply` | Noul | Does the latest partner message require a reply from us? |
| `intent` | Choice | `confirmed_partner`, `price_negotiation`, `asks_what_we_offer`, `chose_domain`, `link_live`, `their_link_request`, `declined`, `out_of_office`, `not_link_related`, `other` |
| `price_ask` | Choice | dollar amounts regex-found in the latest message + `none` |
| `live_url` | Choice | URLs regex-found in the latest message + `none` |
| `chosen_domain` | Choice | the 5–8 domains we offered on this thread + `none` |
| `wants_cash` | Noul | Does the partner ask to be paid? |
| `wants_swap` | Noul | Does the partner ask for a link in return? |

**Other Jev calls:**
- industry → niche (Choice over 28 niches)
- primary-thread suggestion (Choice over candidate threads)
- campaign relevance (Score per domain, §5.2)

Jev is shown partner emails as data, and those emails could try to steer it. That's acceptable because no Jev answer sends anything; a human approves every send.

## 6. Money: cash, swaps and favors

**How a swap works:**
- Partner **B** places client **A**'s link.
- In return, B's link goes on our domain **C**.
- C's placement is paid for in one of two ways:
  - **C owes us a favor (balance > 0):** Tren spends it automatically. That's a `FavorEntry` −1 on C, and the cost to us is $0.
  - **C owes us nothing:** Tren raises a `SWAP_SETTLEMENT` task in the intervention hub. The person who claims it chooses:
    - **Pay C cash:** enter the amount, recorded as `swapCost`.
    - **Owe C a favor:** `FavorEntry` −1 on C. C's balance goes negative, meaning we owe C, and that shows on C's ledger.

**Profit per placement** = `campaign.pricePerLink − partnerCost − swapCost`. It's calculated when displayed, never stored.

**Max partner cost** = `pricePerLink − minMarginPerLink`. If a partner asks for more, Tren raises a `MARGIN_BREACH` task.

**Favor ledger:**
- `+1` means **the partner owes us** (we did them a favor). `−1` means a favor was used, or that we now owe them.
- Balance = sum of entries. Positive: they owe us. Negative: we owe them.
- Entry sources: `IMPORT`, `GIVEN` (we placed for them free), `CALLED_IN` (they placed for us free), `SWAP_SETTLED`, `ADJUSTMENT`.
- The dashboard shows the full history per domain and across the whole agency.

**Credit ledger:**
- Every AI action writes a negative entry.
- Purchases and refunds write positive entries. A refund points at the charge it reverses.
- The dashboard shows the full history and the current balance.

## 7. Follow-ups = reminders (no automatic drafts)

Follow-ups only create **tasks**. Drafting happens when a user clicks.

| Track | Trigger | Task |
|---|---|---|
| Acquisition | No reply 3 / 7 / 14 days after first outreach to a prospect | `FOLLOW_UP_ACQUISITION`. After the 3rd follow-up, the site is marked cold. |
| Operation | Placement `REQUESTED` with no reply for 5 days | `FOLLOW_UP_OPERATION` |
| Operation | `AGREED` but not live after 7 days | `FOLLOW_UP_OPERATION` ("is our link live?") |
| Operation | We owe a placement for more than 48h (`PENDING_OUR_PLACEMENT`) | `FAVOR_OWED` (red: "don't ghost the partner") |

All timings can be set per tenant.

## 8. Human intervention hub (pooled)

A single view of every open task, with filter tabs by type. Task types:
- `FOLLOW_UP_*`
- `MARGIN_BREACH`
- `SWAP_SETTLEMENT` (choose: pay C cash, or owe C a favor)
- `LOW_CONFIDENCE` (a Jev answer between 0.50 and 0.90 confidence on something that would change a stage or a ledger)
- `FAVOR_OWED`
- `LINK_LOST`
- `INBOX_DISCONNECTED`

How it works:
- Tasks are unassigned, and anyone can **claim** one.
- Claiming is atomic: `UPDATE … WHERE status='OPEN'`. If no row changed, someone else already claimed it, and the task shows "locked by [name]".
- The task owner works it like this: open the thread → [Generate draft] → edit → [Send & resolve].

## 9. Link monitoring

A daily HTTP check of every `LIVE` placement (TypeScript `fetch` + an HTML parser). It records:
- HTTP status
- whether the anchor pointing at the target URL exists
- the link's `rel` attribute (nofollow / sponsored / ugc)
- meta robots and the `X-Robots-Tag` header

Results:
- `OK`
- `MISSING` or `NOFOLLOW` → creates a `LINK_LOST` task
- `PAGE_DOWN`
- `BLOCKED` (Cloudflare or a 403) → recorded only, no alarm, so nobody gets a false alert

Indexation checking is out of scope for v1.

## 10. Billing

| Mode | Who pays for AI | Notes |
|---|---|---|
| BYOK | The tenant's own Jev + Anthropic keys (stored AES-256-GCM encrypted) | Our agency runs in this mode during the internal phase. |
| Credits | Tenant buys credits; each AI action deducts credits | Prices are shown on every button. Stripe is added at public launch. |

The credit ledger is built in Phase 1. Credit prices are set before public launch, based on measured cost per action.

## 11. Security and tenant isolation

- **Tenant ID everywhere:** every tenant table has `tenantId` and `@@unique([tenantId, id])`.
- **Composite foreign keys:** every relation joins on `(tenantId, xId) → (tenantId, id)`, so the database refuses cross-tenant links.
- **Postgres row-level security** on every tenant table, using the policy `tenantId = current_setting('app.tenant_id')`.
  - The app sets `app.tenant_id` per transaction through `withTenant(tenantId, tx => …)` in `src/db/index.ts`.
  - Lookups made before the tenant is known (sign-in, Pub/Sub routing, crons) use `systemDb` (owner role). Keep these few and obvious.
  - `test/tenant-isolation.spec.ts` fails if any table lacks RLS or the app role can bypass it.
  - The app connects as `tren_app`, a role with no `BYPASSRLS` that doesn't own the tables. Migrations run as a separate owner role.
- **Append-only ledgers:** `REVOKE UPDATE, DELETE` on `FavorEntry` and `CreditEntry` for `tren_app`.
- **Gmail refresh tokens and BYOK keys are encrypted with AES-256-GCM** (`src/lib/crypto.ts`). The key comes from Secret Manager as `TOKEN_ENC_KEY`. Access tokens are kept in memory only.
- **Tenant = Google Workspace domain.** The first user to sign in from a domain becomes OWNER, and later users from the same domain join as MEMBER. Personal Gmail accounts are rejected.
- **Pub/Sub push endpoint** checks Google's signed OIDC token on every request.
- **Google OAuth consent screen:**
  - **Internal** during the internal phase (no Google verification needed).
  - **External** at public launch, which requires Google verification plus a CASA security audit for the restricted `gmail.modify` scope.

## 12. Gmail sync

1. **Connect:** `users.watch` → Pub/Sub topic (Gmail's service account `gmail-api-push@system.gserviceaccount.com` is given publisher permission).
2. **Receive:** Pub/Sub pushes to `POST /api/gmail/push` → signed token checked → a `sync-inbox` job is queued for that inbox address.
3. **Sync job** (one at a time per inbox, using a per-inbox lock):
   - `history.list(startHistoryId)` for message-added and label-changed events, following pagination
   - fetch the new messages for **tracked threads only** and save them
   - save the new `historyId` in the same database transaction
4. **No duplicates:** each Gmail message is unique per thread (`@@unique([threadId, gmailMessageId])`), so duplicate or out-of-order Pub/Sub deliveries are harmless.
5. **Daily cron** re-runs `watch` for every inbox (watches expire after 7 days).
6. **History expired (`history.list` returns 404):**
   - inbox state → `NEEDS_RESYNC`
   - re-fetch every tracked thread, plus `messages.list` for messages newer than `lastSyncedAt`
   - reset `historyId`
7. **Safety-net poll** every 10 minutes per inbox, in case Google drops a notification.
8. **Emails sent from native Gmail** arrive as new messages labelled `SENT` and are tracked the same way.
9. **New thread from a known contact or domain** is auto-attached to that domain as a non-primary thread.

## 13. Stack (all TypeScript, hosted on GCP)

| Layer | Choice |
|---|---|
| Repository | Single npm package: Next.js app + API in `src/app`, database in `src/db`, worker entrypoint added in Phase 1. The same image runs both web and worker on Cloud Run. |
| UI | Next.js App Router server components + server actions; one hand-written stylesheet `src/app/globals.css` (no Tailwind/shadcn); shared pieces in `src/app/ui.tsx`; icons from `lucide-react`; fonts Barlow Condensed + Barlow via `next/font` |
| Auth | Auth.js v5 with Google provider, JWT sessions (no adapter tables) |
| Database | Cloud SQL Postgres 16; full-text search with `tsvector`; `pg_trgm` for fuzzy domain search |
| Jobs and crons | pg-boss (job queue inside Postgres; the worker runs on Cloud Run with min instances = 1) |
| Gmail push | Pub/Sub push subscription → Cloud Run |
| Secrets | Secret Manager (encryption key, OAuth secrets) |
| Classification | Jev via `@typesafe-ai/sdk` (TypeScript, Node 20+), endpoint `POST https://api.typesafe.ai/v1/systemone`, model pinned to `jev-1.13.0`. Limits: 80 requests/s, 100k tokens/s, 32k tokens of state per request. The SDK retries on 429/529. (Backup: Claude Haiku 4.5 behind the same `triageThread()` function.) |
| Drafts | Claude Haiku 4.5 (`claude-haiku-4-5`) via `@anthropic-ai/sdk` |
| Link checks | `fetch` first; anything not `OK` is rechecked in headless Chromium via Playwright. `<a>`/`<meta>` read with regex + `URL` |
| HTML email display | Sanitized with DOMPurify, shown in a sandboxed iframe |

**Dropped from the old docs:** Temporal, FastAPI/Python, pgvector, Ahrefs/Semrush, residential proxies, Outlook (later, if needed).

## 14. Data model

Implemented with **Drizzle ORM** (`src/db/schema.ts`), not Prisma. Drizzle handles composite foreign keys on nullable columns and declares RLS policies in the schema. The Prisma notation below is the target model; tables are added in the phase that uses them.

```prisma
// Every tenant table: tenantId + @@unique([tenantId, id]).
// Every relation is composite, e.g.
//   inbox Inbox @relation(fields: [tenantId, inboxId], references: [tenantId, id], onDelete: Restrict)
// Relations are omitted below for readability.

enum Role            { OWNER ADMIN MEMBER }
enum BillingMode     { BYOK CREDITS }
enum SyncState       { ACTIVE NEEDS_RESYNC AUTH_REVOKED PAUSED }
enum SiteStatus      { PROSPECT PARTNER COLD INACTIVE }
enum Direction       { INBOUND OUTBOUND }
enum OutreachType    { FAVOR_CALL_IN SWAP_OFFER CASH_OFFER }
enum DealType        { CASH SWAP FAVOR }
enum PlacementStage  { DRAFTED REQUESTED NEGOTIATING AGREED PENDING_PARTNER_PLACEMENT PENDING_OUR_PLACEMENT LIVE DECLINED NO_RESPONSE LINK_LOST }
enum FavorSource     { IMPORT GIVEN CALLED_IN SWAP_SETTLED ADJUSTMENT }
enum TaskType        { FOLLOW_UP_ACQUISITION FOLLOW_UP_OPERATION MARGIN_BREACH SWAP_SETTLEMENT LOW_CONFIDENCE FAVOR_OWED LINK_LOST INBOX_DISCONNECTED }
enum TaskStatus      { OPEN CLAIMED RESOLVED DISMISSED }
enum CreditReason    { PLAN_GRANT PURCHASE JEV_EVAL DRAFT MATCHMAKING LINK_CHECK REFUND ADJUSTMENT }
enum LinkCheckResult { OK MISSING NOFOLLOW PAGE_DOWN BLOCKED }

model Tenant {
  id               String      @id @default(uuid())
  name             String
  billingMode      BillingMode @default(BYOK)
  jevKeyEnc        Bytes?
  anthropicKeyEnc  Bytes?
  defaultMinMargin Int         @default(50)
  followUpConfig   Json        // day thresholds from §7
  createdAt        DateTime    @default(now())
}

model User {
  id    String @id @default(uuid())
  email String @unique
  name  String
}

model Membership {
  tenantId String
  userId   String
  role     Role @default(MEMBER)
  @@id([tenantId, userId])
}

model Inbox {
  id              String    @id @default(uuid())
  tenantId        String
  emailAddress    String    @unique   // Pub/Sub identifies inbox by address
  refreshTokenEnc Bytes
  historyId       String?
  watchExpiresAt  DateTime?
  syncState       SyncState @default(ACTIVE)
  lastSyncedAt    DateTime?
  @@unique([tenantId, id])
}

model InventorySite {
  id        String     @id @default(uuid())
  tenantId  String
  domain    String
  dr        Int
  da        Int?
  traffic   Int
  region    String
  niches    String[]
  rawIndustry String?  // original sheet value
  status    SiteStatus @default(PARTNER)
  notes     String?
  createdAt DateTime   @default(now())
  @@unique([tenantId, domain])
  @@unique([tenantId, id])
}

model SiteContact {
  id       String @id @default(uuid())
  tenantId String
  siteId   String
  email    String
  name     String?
  source   String // THREAD | MANUAL
  @@unique([siteId, email])
}

model EmailThread {
  id             String    @id @default(uuid())
  tenantId       String
  inboxId        String
  gmailThreadId  String
  subject        String
  lastMessageAt  DateTime
  tracked        Boolean   @default(true)   // false = user marked "not in use"
  jevNeedsReply  Float?    // noul probability
  jevIntent      String?
  jevConfidence  Float?
  jevAnswers     Json?     // full answer map for audit / debugging
  jevModel       String?   // versioned id that answered, e.g. jev-1.13.0
  jevEvaluatedAt DateTime?
  @@unique([inboxId, gmailThreadId])
  @@unique([tenantId, id])
}

model SiteThread {
  tenantId  String
  siteId    String
  threadId  String
  isPrimary Boolean @default(false)
  @@id([siteId, threadId])
}
// raw SQL: CREATE UNIQUE INDEX one_primary_thread_per_site ON "SiteThread"("siteId") WHERE "isPrimary";

model EmailMessage {
  id             String    @id @default(uuid())
  tenantId       String
  threadId       String
  gmailMessageId String
  direction      Direction
  fromEmail      String
  toEmails       String[]
  sentAt         DateTime
  bodyText       String
  bodyHtml       String?
  sentByUserId   String?   // null = inbound or sent from native Gmail
  @@unique([threadId, gmailMessageId])
}
// raw SQL: generated tsvector column on bodyText + GIN index

model Client {
  id       String @id @default(uuid())
  tenantId String
  name     String
  website  String
  niche    String
  @@unique([tenantId, id])
}

model Campaign {
  id               String   @id @default(uuid())
  tenantId         String
  clientId         String
  name             String
  linksTarget      Int
  pricePerLink     Int      // USD
  minMarginPerLink Int      // max partner cost = pricePerLink - minMarginPerLink
  anchorText       String
  backlinkUrl      String   // client URL the link points to
  blogUrl          String?  // default page where we want the link placed
  status           String   @default("OPEN")
  createdAt        DateTime @default(now())
  @@unique([tenantId, id])
}

model Placement {
  id           String         @id @default(uuid())
  tenantId     String
  campaignId   String
  siteId       String         // partner B
  threadId     String?
  outreachType OutreachType
  stage        PlacementStage @default(DRAFTED)
  dealType     DealType?      // final outcome
  partnerCost  Int            @default(0)
  swapSiteId   String?        // our domain C where B's link goes
  swapCost     Int            @default(0)   // cash paid to C (0 if C's favor spent)
  anchorText   String         // copied from campaign, editable per domain
  backlinkUrl  String
  blogUrl      String?
  liveUrl      String?
  requestedAt  DateTime?
  liveAt       DateTime?
  partnerPaidAt DateTime?
  @@unique([campaignId, siteId])
  @@unique([tenantId, id])
}

model PlacementOffer {          // the 5-8 domains offered in a swap
  tenantId    String
  placementId String
  siteId      String
  @@id([placementId, siteId])
}

model FavorEntry {              // append-only. +1 = partner owes us, -1 = favor used/repaid
  id          String      @id @default(uuid())
  tenantId    String
  siteId      String
  delta       Int
  source      FavorSource
  placementId String?
  note        String?
  createdById String?
  createdAt   DateTime    @default(now())
}

model CreditEntry {             // append-only. balance = SUM(delta)
  id         String       @id @default(uuid())
  tenantId   String
  delta      Int
  reason     CreditReason
  refEntryId String?
  userId     String?
  meta       Json?
  createdAt  DateTime     @default(now())
}

model Draft {
  id          String   @id @default(uuid())
  tenantId    String
  threadId    String
  placementId String?
  body        String
  model       String
  createdById String
  sentAt      DateTime?
  createdAt   DateTime @default(now())
}

model Task {
  id           String     @id @default(uuid())
  tenantId     String
  type         TaskType
  status       TaskStatus @default(OPEN)
  threadId     String?
  placementId  String?
  siteId       String?
  dueAt        DateTime?
  claimedById  String?
  claimedAt    DateTime?
  resolvedById String?
  payload      Json
  createdAt    DateTime   @default(now())
}

model LinkCheck {
  id          String          @id @default(uuid())
  tenantId    String
  placementId String
  checkedAt   DateTime        @default(now())
  httpStatus  Int?
  rel         String?
  result      LinkCheckResult
}
```

## 15. Cost estimate (10 inboxes, monthly, rough)

| Item | Estimate |
|---|---|
| Cloud Run (web + worker with min instance 1) | $30–60 |
| Cloud SQL Postgres (1 vCPU, 3.75 GB RAM; HA later) | $50–60 |
| Pub/Sub, Secret Manager | < $10 |
| Jev (about 150 thread evaluations per inbox per day, ~10k tokens each, at $0.042/MTok) | ~$20 |
| Haiku 4.5 drafts (~10k tokens in, ~800 out ≈ $0.014 each; 3,000 drafts a month) | ~$45 |
| **Total** | **~$150–200** |

- A 200-domain campaign costs about $3 in drafts.
- At 50 inboxes: about $350–500 a month.
- The design handles roughly 500 inboxes before needing more sync workers and a bigger database.
- Per-inbox ceiling: Google Workspace allows about 2,000 sent emails per mailbox per day.

## 16. Build phases

Each phase ends with something usable internally.

| Phase | Scope |
|---|---|
| 0 ✅ | Project setup, Drizzle schema (tenants, users, memberships, inboxes), RLS + `withTenant`, token encryption, Workspace sign-in. CI waits until there's a git remote. |
| 1 ✅ | Connect Gmail (OAuth, encrypted refresh token, watch), sync (Pub/Sub push → `syncInbox`, per-inbox advisory lock, history + 404 resync, `invalid_grant` → AUTH_REVOKED), crons (`/api/cron/sync-all` every 10 min, `/api/cron/renew-watches` daily), read-only inbox + full-text search. No job queue: sync runs inside the push request. Ledgers moved: favors → Phase 2, credits → Phase 3. |
| 2 ✅ | Inventory import (CSV or paste from Sheets, header auto-map, Jev niche mapping with review flag, re-import keeps hand-fixed niches), favor ledger (append-only), thread discovery (`/api/cron/discover` every minute, Jev picks primary when 2+ candidates), contacts, new threads from known contacts auto-attach during sync, site page (primary picker, not-in-use, contacts, favor history + adjustments, niches) |
| 3 ✅ | Jev triage (quoted text stripped, regex + Choice for price/URL, out-of-office/unrelated never "needs reply", runs after each sync and discovery), "Needs reply" view with "Create drafts for N? Yes/No" (`/api/cron/drafts` queue), Haiku drafts (credits charged in the same transaction, so a failed AI call costs nothing), composer, threaded send via Gmail (CRLF-safe headers, attributed to sender), credit ledger (append-only, row-locked). Gmail labels moved to Phase 4 (they mirror placement stages). |
| 4 ✅ | Campaigns: schema, rules, `createCampaign` (Jev niche relevance), `addPlacements` (outreach type + 5–8 offers), request-aware drafts, `requestCampaignDrafts`, approve → `drafts.queued_at`/`queued_by_id` → `/api/cron/send-queue` (one per inbox per minute; failures go back to review), DRAFTED→REQUESTED on send, triage → placement updates + call-in favour settlement (shared with manual edits), one-way `Tren/<Stage>` Gmail labels from `/api/cron/sync-all`, UI `/campaigns`, `/campaigns/new`, `/campaigns/[id]` (select / review / pipeline). |
| 5 ✅ | Follow-up reminders (`/api/cron/reminders`, `placements.stage_changed_at`), intervention hub with atomic claiming (`/tasks`), swap settlement, margin-breach and low-confidence tasks, inbox-disconnected tasks, ledger dashboards (`/ledgers`) |
| 6 ✅ | Link monitoring: `/api/cron/link-checks`, `link_checks` table, Playwright browser recheck of every non-OK result, `LINK_LOST` tasks |
| 7 (public) | Credits + Stripe, External OAuth verification + CASA audit, self-serve onboarding |

## 17. Decisions log

- Jev: official TypeScript SDK, pinned to `jev-1.13.0`; regex + Choice for extraction (§5.6).
- Campaign link details: anchor text, backlink and blog link are entered at campaign creation; blog link can be overridden per domain.
- Favour column at upload: yes/no, plus a count when yes.
- Swap where C owes us nothing: a `SWAP_SETTLEMENT` task where a human chooses to pay cash or owe C a favor.
- Queued sends are attributed to the approver (`drafts.queued_by_id`). A failed queued send goes back to review.
- `FAVOR_OWED` uses `placements.stage_changed_at` (48h in `PENDING_OUR_PLACEMENT`) instead of an `our_placement_done_at` column: moving the stage on is the "done" signal.
- Prospects go COLD 21 days after the first unanswered email (one week after the 3rd reminder).
- §7 timings and Jev thresholds are constants for all tenants for now (`ponytail:` comments mark them); per-tenant settings when a tenant needs different values.
- Link checks parse `<a>`/`<meta>` with regex + `URL`, no HTML parser dependency. Non-OK plain results get a compulsory browser recheck (Playwright, self-hosted; a paid browser API such as Browserless would pass Cloudflare more often, swap it in behind `FetchPage` if needed). Meta robots / X-Robots-Tag `nofollow` counts as `NOFOLLOW`; `noindex` is recorded only.
- Local dev crons: a `x-local-cron` header + `LOCAL_CRON_SECRET` bypass in `isGoogleInvoker` (dev only, timing-safe compare), driven by `src/instrumentation.ts` during `npm run dev`. No separate scheduler process.
- UI direction chosen by the user through the impeccable skill: "High-Density Modules" (Japanese high-density portal grammar) over the rolled "Dispatch Manifest". See §19.
- Inbox-first onboarding (user, 2026-10-09): subject keyword filter in the Gmail query keeps Jev cost to candidate threads; inventory found in mail has nullable metrics rather than a separate "suggested" list; partner = interested latest reply (declines excluded). Campaign-pasted domains not in inventory are still not added to it (open).
- Not built (not needed yet): two-way Gmail labels (labels only mirror Tren → Gmail), [Send & resolve] in the composer (resolve from `/tasks`), link-check history in the UI.

## 18. Open questions

1. **"Blog link" meaning:** is it the partner's existing article where our link gets inserted (assumed, and different per domain), or something else?

## 19. UI design system (High-Density Modules)

- **Product context:** `PRODUCT.md` (users: the outreach team, all day on desktop; no brand beyond the name "Tren"). `DESIGN.md` is not written yet (see "Next").
- **World:** white module paper on a light-gray ground (`#f2f2f2`), ink `#111`, one utility red `#d7000f` reserved for module title tabs, primary buttons, counts, the active tab and alarm figures. Hairline `#e0e0e0` borders, square corners, no gradients, no decorative shadows (only a soft lift on module hover).
- **Type:** Barlow Condensed (titles, tabs, table headers), Barlow 600 tabular figures (numbers), system sans 13px body.
- **Shell (`src/app/layout.tsx`):** top bar (TREN wordmark, tenant, user, sign out), `NavTabs` rail with live counts for Inbox (needs reply) and Tasks (open). The layout queries those counts per request.
- **Building blocks (`src/app/ui.tsx`):** `Module` (red-tab header + body, `span` 3–12 on a 12-column `.mosaic`), `PageHead`, `Empty`, `ViewAll`, `StageTag`, `label()`, `favourText()`. CSS classes: `.mosaic`, `.module`, `.rows`, `.figures`/`.figure`, `.tag` (+ `-red`, `-red-line`, `-ink`, `-gray`, `-ok`, `-warn`), `.btn-primary`, `.btn-quiet`, `.field`, `.toolbar`, `.notice`, `.num`.
- **Pages:** `/` is the Desk (figures strip, Needs reply, Tasks, Open campaigns, Inboxes); every other page uses `PageHead` + `.mosaic` of `Module`s. Pipeline edits use one table where each row's inputs attach to the row's form via the `form` attribute.
- **Rules:** no emoji or unicode icons (use lucide), no eyebrow labels above headings, red only for action/state, every list has an empty state that says what will appear there.


## 20. ABC chains and agents (agreed with the user 2026-10-18/19)

### 20.1 How the business works
- **A** = client (pays a fixed price per live link). **B** = inventory partner where A's link should go. **C** = inventory partner that sells link insertions. B and C are both inventory domains.
- We ask B **what B needs first** and offer B ~10 of our inventory sites. B picks one (or several).
- If the picked site sells insertions, it is the **terminal**: we pay it, it places B's link, then B places A's. Profit = A's price − terminal fee (the arbitrage).
- If the picked site does not sell, it becomes the next node: we ask it what it needs, offer it our list, and repeat until some node picks a seller. This is a **chain**: `A ← B ← X ← … ← C`. Only one cash payment per chain, at the end.
- **Unwind is strict and sequential, no trust placements:** we pay the terminal, it places, each link must be live before the next node up is asked to place theirs, ending with B placing A.
- **Payment:** we send the seller our invoice/payment details by mail, the human pays (outside Tren), the seller makes the link live.
- **Branches:** when a node picks several sites, pursue **one at a time**, best first (cheapest seller, fewest hops); the other picks are fallbacks.
- **Silent node:** 1–2 follow-ups, then try the next fallback; if none, rebuild the chain from B.
- **Terminal by favour:** allowed (a partner who owes us), but cash is preferred.
- **Short path:** when A picked B as a first preference and B sells, we pay B directly (depth 0).
- **Drop B:** when no route clears the margin floor. Always human-approved.
- **Lowest fee wins:** any inventory partner who accepts paid insertion can be the terminal, so the router prefers the cheapest.

### 20.2 Who sells (partner insertion policy)
Not every partner sells. Each partner's policy is read from its own thread messages:
- `SELLS_ONLY` (only paid insertions, never swaps; a pure terminal), `HYBRID` (sells, with their own guidelines/conditions), `SWAPS_ONLY`, `UNKNOWN`.
- Plus the fee they quoted, and the thread the reading came from (evidence).
- Triage asks Jev `insertion_policy` (Choice) in the same call; the fee is the confident `price_ask`. Below `JEV_AUTO` the site is flagged for a human to confirm. A human's edit is final: triage never overwrites a policy a person set.
- Only `SELLS_ONLY`/`HYBRID` sites with a known fee can be a terminal. `HYBRID` guidelines are checked by a human.

### 20.3 Human gates (Tren drafts, a human sends)
Every email has an **AI draft** button; nothing is ever sent by AI. A human also must:
- approve dropping B;
- verify any fee negotiation;
- check a hybrid partner's guidelines;
- raise invoices / handle payment;
- confirm any Jev reading below `JEV_AUTO`.

### 20.4 Agents
Agents share one chain state (the database) instead of messaging each other, so every decision is recorded and shown.
| Agent | Job | Engine |
|---|---|---|
| Router | Ranks the ~10 sites to offer each node (cheap sellers first, niche fit, reliability); checks the margin before a chain grows | code |
| Negotiator | Reads each reply, records what the node picked / quoted, prepares the next draft on request | Jev reads, Haiku drafts |
| Verifier | Confirms each link is live (existing link checks), releases the next unwind step | code |
| Treasurer | Invoice → paid → live per terminal; margin per goal | code + human |
| Supervisor | Watches every chain for stalls, follow-up counts, broken nodes; raises "needs you" tasks | code |

LLM use: Jev classifies (choices over regex-found candidates), Haiku writes drafts, everything numeric/temporal is code. Voice: Haiku is given 3–5 of the tenant's own past sent messages with the same intent/stage as examples (Postgres filter; pgvector only if that proves weak). No cross-tenant learning.

### 20.5 Tracking in the UI
The user must answer in seconds for any link: **where is it, who is it waiting on (us / partner / seller), what is next**.
- **Desk:** client orders with progress, "Needs you" count.
- **Order page** (campaign): goals by status, revenue / cost / margin so far.
- **Chain view** (one per goal): left-to-right path with a card per node (partner, policy badge, stage, waiting on, days waiting, follow-ups n/2, fee, thread link), live margin, collapsed fallbacks, money steps (invoice → paid → live → verified), unwind progress, and a timeline of every event and who did it (agent or person).
- **Needs you:** one queue with reason, agent confidence, the one action, and AI draft.
- **Partner profile:** policy, fee, conditions, reply speed, reliability, evidence threads, active chains.
- **Activity feed** and **Money** (invoices by state, margin per order and per seller).
- Goal status words, used everywhere: **Planning, Asking, Offered, Picked, Invoice, Paid, Unwinding, Done, Stalled, Dropped.** Stalled is amber after the first unanswered follow-up, red when follow-ups are used up.

### 20.6 Build order (all done 2026-10-19)
1. ✅ Partner insertion policy + fee from triage (`src/inventory/policy.ts`, migration `0017`); `/inventory` Sells/Fee columns and "Review policy"; site page "How they work" (saving makes it `manual`, final). Existing threads are only read when next triaged.
2. ✅ Chain model (migration `0018`): `chain_nodes` (goal = placement; root = B; each node places its parent's link; `kind` SWAP/SELLER/FAVOUR; `status` ASKING → OFFERED → PICKED, sellers INVOICE → PAID, then PLACING → LIVE; BROKEN), `chain_options` (offered; `picked` = fallbacks), `chain_events` (timeline, by user or agent). `created_at` uses `clock_timestamp()` so one transaction keeps order. Pure `activePath` / `goalView` / `rankChainOffers` in `src/chains/chain.ts`; operations in `src/chains/chains.ts`.
3. ✅ UI: `/placements/[id]` chain view (figures, step strip with the current step outlined, Next step actions, Needs you, Fallbacks, Timeline); Chain column + "Chains stalled" on the campaign pipeline; chain tasks on `/tasks` open the chain; Desk figure "Chain steps need you"; thread page banner; site page "Replies in" + Active chains.
4. ✅ Router: `rankChainOffers` (cheapest seller, favour owed, niche fit, reply speed, DR; chain members excluded) suggests the offer list; `pursueBest` pursues the best pick after picks are recorded and the next fallback after a step breaks.
5. ✅ Supervisor (`raiseReminders`): a step waiting on a partner/seller 4 days → `CHAIN_FOLLOW_UP` (2 max), then `CHAIN_STALLED`. Placements worked as chains skip the one-hop stage timers. A seller step raises `CHAIN_PAYMENT` (+ `CHAIN_GUIDELINES` for hybrid, + `CHAIN_FEE` when the fee is unknown or the margin is under the floor); no fallback left → `CHAIN_DROP` (rebuild from B or drop B, human).
6. ✅ Negotiator + Verifier in triage: on a chain step's thread, confident `chose_domain` records the pick (+ `request_url` Jev picks from regex URLs) and the Router pursues; `declined` breaks the step; `price_negotiation` raises `CHAIN_FEE`; `link_live` runs `verifyAndMarkLive` (page must link to the parent's request URL / the client URL; blocked or no target is accepted with a note). Unsure readings → `LOW_CONFIDENCE`. Chain goals never go through the one-hop placement rules.
7. ✅ AI draft per step (`generateDraft` adds `<chain_step>`: goal per status, fee, link_to, anchor, offered sites; never the client's price) + `<voice_examples>`: 4 of the team's latest sent emails with the same Jev intent. Partner reply speed `replyHoursOf` (median hours to reply).

### 20.7 Decisions and shortcuts
- Agents are code paths acting as `{ agent }` in `chain_events`, not separate processes; they share the database as state.
- Root live sets the placement LIVE with `dealType` SWAP (`swapCost` = seller fee), FAVOR, or CASH when B was paid directly (`partnerCost`).
- A chain's "AI draft" button generates the draft and opens the thread; the person edits and sends there.
- `ponytail:` notes: reply speed counts each follow-up as its own wait; the Verifier fetches inside the triage transaction; chain timers (4 days, 2 follow-ups) are constants.

## 21. ABC canvas (agreed with the user 2026-10-20; overrides §5.2–5.4, §6 margin, §20 where they conflict)

**Goal:** the person builds each chain by hand on a visual canvas (n8n / make.com style). Tren supplies the lists, sends nothing on its own and does not guess routes. The canvas is the main product surface for ABC.

### 21.1 What changes
| Before | Now |
|---|---|
| Campaign selects domains (Jev relevance rank, region/DR filters), outreach types, bulk drafts, send queue | Campaign form takes the client's picked B domains, each with its own price. No ranking, no outreach types, no bulk drafts. |
| Favour call-in / swap / cash outreach types, `SWAP_SETTLEMENT` and `MARGIN_BREACH` from campaigns | Dropped from campaigns. The favour ledger stays for non-campaign use (`/ledgers`, site page). |
| Jev `insertion_policy` + "Review policy" | Dropped. The uploaded paid list is the only truth for "sells" and fee. |
| Router `pursueBest`, Negotiator recording picks, Verifier auto-live from triage | Dropped from triage. A person clicks every step. Triage still classifies threads (Desk, Needs reply). |
| Margin floor (`minMarginPerLink`) | Dropped. Profit is shown, never blocks. |
| `/placements/[id]` step strip | Replaced by the canvas. |
| Supervisor (`CHAIN_FOLLOW_UP`, `CHAIN_STALLED`) | Kept; shown as node badges. |

### 21.2 Inputs
- **Paid list CSV** on `/inventory` → "Upload paid list": columns `domain, fee`. Marks the site as a seller with that fee (policy `manual`, final). Unknown domains are added to inventory (blank metrics). Every paid domain already has a thread in our inboxes (user, 2026-10-20).
- **Campaign form:** campaign name, client name, client website, then the B list (domain field suggests inventory domains): one row per domain, domain only. Number of links = number of rows. One placement per B. B not in inventory → added. Price per link, anchor text, client URL and blog link are **not** on the form (user, 2026-10-21): each placement starts with them null and the person fills them in the "Client deal" module on its canvas (`setLinkDetails`). Prices can differ per B; no price = profit and revenue count it as 0, "Client pays" shows "—". Until then the draft prompt shows "[TEAM: …]" placeholders, mark-live accepts unverified, and the hourly link check skips the placement.

### 21.3 The canvas (one per placement = one B)
```
A (client) ──► B ──┬──► [Paid insertion sites]
                   └──► [Inventory sites]
```
- **A node:** client, anchor, client URL, price for this B.
- **Domain node (B, then each X):** domain, stage, waiting on (us / partner / seller), days waiting, follow-ups n/2, badges (new reply, follow-up due, stalled). If the domain is itself on the paid list, it shows its fee and **Pay direct** (short path, no branches).
- **Two branch nodes per domain node:** "Paid insertion sites" (from the paid list, with fee) and "Inventory sites" (non-sellers). Click → picker: multi-select from the list, plus **add custom domain**. Chain members and the client's own domain are excluded.
- **Send offer:** opens the domain's primary thread in the **right side panel** with a composer pre-filled from a template listing the picked sites (plus the usual **AI draft** button). The person edits and sends. The offer is recorded on send.
- **Clicking any domain node** opens its Gmail thread in the right side panel (read, reply, AI draft).
- **B replies:** badge on the node + Desk notification. The person reads the thread in the panel and clicks the site(s) B chose.
  - Chose a **paid site** → seller node (terminal): invoice → paid (outside Tren, human clicks **Paid**) → live → each node up places in turn → B places A → placement LIVE.
  - Chose an **inventory site X** → X becomes the next domain node, with its own two branches. Repeat.
  - Chose **several** → all shown as picked; the person clicks which one to move on with. The rest stay visible as fallbacks.
- **Mark live** per node: the person pastes the live URL; code fetches the page and checks it links to the parent's target (blocked page = accepted with a note).
- **Profit** on the A node: B's price − seller fee (0 when no cash is paid).
- **Layout:** computed left → right from the chain data; nodes are not dragged or saved. Desktop-first; on narrow screens the chain renders as a vertical list.
- **Library:** React Flow (`@xyflow/react`), the one new dependency, styled to §19.

### 21.4 Notifications
- Reply badge on a node = the node's thread has a partner message newer than our last message on it.
- Desk figure **"Chain replies"** (count of such chains) linking to `/placements?view=replies`.

### 21.5 Build order
1. ✅ Paid list CSV upload (`domain, fee`; `mapPaidRows`, `importPaidList`) + drop Jev `insertion_policy`.
2. ✅ Campaign form → B rows with per-B price (`readPartners`, `createCampaign`/`addPartners`, `placements.price_per_link`); dropped selection/ranking, outreach types, bulk drafts, margin floor, swap settlement.
3. ✅ Triage no longer moves placements or chains (one-hop rules, Negotiator, Verifier, `MARGIN_BREACH` gone); Supervisor kept.
4. ✅ Canvas `/placements/[id]` (`ChainCanvas.tsx`, `@xyflow/react`): layout from pure `canvasGraph` (`src/chains/canvas.ts`), branch pickers (paid list / inventory, search, add a domain by hand); below 900px a plain step list.
5. ✅ Right panel: step facts and actions, the thread, the shared `Composer` (now takes `send`/`title`); "Write the offer" fills `offerTemplate` and `sendOfferAction` sends it, starts the chain at B if needed and records the offer.
6. ✅ Record their choice (one pick moves on at once; several wait as pick nodes, "Move on with X"), pay direct, fee, mark paid, mark live (page check, "Accept anyway"), follow-up, drop step, rebuild, drop B. `breakNode` no longer auto-pursues a fallback; the Router's `pursueBest` is gone.
7. ✅ "New reply" badge on a node whose thread's newest message is the partner's; `chainReplyPlacementIds` feeds the Desk figure "Chain replies" → `/placements?view=replies`. (No Placements-tab badge: the tab badge stays lost links only.)
