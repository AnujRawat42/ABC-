---
last_mapped_commit: 0035a6f8eddbae76b4c6723e3ba1eff03b8c406e
last_mapped_at: 2026-10-22
---
# Codebase Concerns

**Analysis Date:** 2026-10-22

## Tech Debt

**Gmail send is not idempotent across the DB write:**
- Issue: `sendReply` sends the message through the Gmail API first, then writes the stored message, draft `sentAt`, and placement stage in a separate `withTenant` transaction. A failure after `users.messages.send` leaves the email sent but unrecorded, and the caller reports an error.
- Files: `src/drafts/draft.ts` (`sendReply`, `sendQueuedDrafts`), `src/app/inbox/actions.ts` (`sendReplyAction`), `src/app/placements/actions.ts` (`sendOfferAction`)
- Impact: A retry (manual resend from the composer, or the queued-send cron, which resets `queuedAt` to null on any error) can deliver a duplicate email to a partner. `sendOfferAction` also sends first and then runs `chainStep` in its own transaction, so a failure there leaves the chain out of step with the mailbox.
- Fix approach: Record a "sending" marker in the DB before calling Gmail (claim the draft row with a conditional update), store the Gmail message id on success, and make the retry path reconcile by looking up the sent message in Gmail before resending. At minimum, do not reset `queuedAt` after a send that may have succeeded.

**Gmail calls run inside the sync transaction:**
- Issue: `syncInbox` makes Gmail API calls inside `systemDb.transaction` while holding `pg_advisory_xact_lock(hashtext(inbox.id))`, so the DB transaction stays open for the whole remote round trip. This is acknowledged with a `ponytail:` comment.
- Files: `src/gmail/sync.ts` (around lines 194-222)
- Impact: Long-open transactions and held locks during slow or rate-limited Gmail calls. Concurrent Pub/Sub deliveries for the same inbox queue behind the lock.
- Fix approach: Fetch history and messages outside the transaction, then open a short transaction to write messages and advance `historyId`. Keep the lock only around the write.

**Triage runs on one transaction:**
- Issue: `triagePendingThreads` runs all threads of a batch in one transaction. Jev calls run concurrently (`JEV_CONCURRENCY` = 8 via `forEachConcurrently` in `src/jev.ts`), but every thread's queries queue on one connection (`src/triage/triage.ts` around line 47). `src/chains/chains.ts` (around line 268) also fetches pages inside a transaction.
- Impact: One slow Jev call or a rollback discards the whole batch's work. Batch throughput is capped by one connection.
- Fix approach: Commit per thread (as the Gmail quota fix already did for scan and discovery) and keep Jev calls outside the transaction.

**Hard-coded timings and settings:**
- Issue: Operational timings are constants shared by all tenants (`src/tasks/tasks.ts` §7 timings), the day boundary uses the server time zone (`src/app/day.ts`), and the free-mail list is fixed (`src/triage/text.ts`).
- Files: `src/tasks/tasks.ts`, `src/app/day.ts`, `src/triage/text.ts`
- Impact: A team that spans time zones or wants different follow-up timings needs a code change.
- Fix approach: Move to a tenant settings column when a tenant asks for it (already the stated plan).

**Pinned Jev model with tuned thresholds:**
- Issue: `JEV_MODEL` is pinned to `jev-1.13.0` and the thresholds (`JEV_AUTO` 0.9, `JEV_REVIEW` 0.5) are tuned against it. SPEC.md records that 1.14 needs re-tuning before upgrade.
- Files: `src/jev.ts`, `src/triage/triage.ts`, `src/chains/chains.ts`
- Impact: Staying on an old model is intentional, but the model will eventually be retired and the re-tune is unscheduled work.
- Fix approach: Keep a fixture set of labelled threads in `test/` so the re-tune is a measured change, not a manual pass.

**Ponytail-marked simplifications with known ceilings:**
- Issue: Several deliberate shortcuts are documented in code: fixed-interval dev cron (`src/instrumentation.ts`), sequential cron fan-out (`src/app/api/cron/sync-all/route.ts`, `src/app/api/cron/discover/route.ts`), one row-by-row upsert per inventory import row (`src/inventory/import.ts`), regex link checks instead of a DOM parser (`src/monitoring/link-check.ts`), one browser per recheck (`src/monitoring/monitor.ts`), and one suggestion per thread per direction (`src/triage/triage.ts`).
- Impact: Each has a stated upgrade trigger. They become debt if the trigger is reached without anyone noticing.
- Fix approach: Run `/ponytail-debt` periodically to harvest these markers into a ledger.

## Known Bugs

**Push endpoint throws on a malformed body:**
- Symptoms: A request that passes the invoker check but has a non-JSON body, or a `message.data` that is not valid JSON, makes `req.json()` or `JSON.parse` throw. The route then returns a 500, which causes Pub/Sub to redeliver indefinitely.
- Files: `src/app/api/gmail/push/route.ts`
- Trigger: Malformed or unexpected Pub/Sub payload. Authenticated Google traffic makes this rare, but a misconfigured subscription would loop.
- Workaround: None in code. Return 204 for unparseable payloads and log them.

**Dev cron secret bypasses auth whenever NODE_ENV is not `production`:**
- Symptoms: If a staging or preview deployment runs with `NODE_ENV` other than `production` and `LOCAL_CRON_SECRET` is set, anyone holding that secret can invoke cron and push routes without a Google token.
- Files: `src/lib/google-invoker.ts`, `src/instrumentation.ts`
- Trigger: Non-production deployment with `LOCAL_CRON_SECRET` set.
- Workaround: Keep `NODE_ENV=production` on every hosted environment and do not set `LOCAL_CRON_SECRET` there.

**Triage can silently stall on a failing thread:**
- Symptoms: Triage errors are caught and logged (`console.error("triage failed", ...)`), and the thread stays `triagePending`. Nothing alerts a human if the same thread fails on every run.
- Files: `src/app/api/gmail/push/route.ts`, `src/app/api/cron/sync-all/route.ts`
- Trigger: A message shape Jev or the parser cannot handle.
- Workaround: Check for threads still pending in the database.

## Security Considerations

**Partner-supplied URLs fetched server-side (SSRF surface):**
- Risk: Link-check URLs come from partner sites, imported sheets, and manual entry (`placements.live_url`, `placements.backlink_url`). `fetchPageOverHttp` follows redirects with no host or IP check, and `fetchPageInBrowser` launches Chromium on the same URLs. A URL pointing at a private address, localhost, or a cloud metadata endpoint would be fetched from the server.
- Files: `src/monitoring/monitor.ts` (`fetchPageOverHttp`, `fetchPageInBrowser`), `src/monitoring/link-check.ts`, `src/app/placements/actions.ts` (`setLinkDetailsAction`), `src/app/inventory` and `src/app/live-links/AddLiveLinkForm.tsx` import paths
- Current mitigation: Input is checked with `URL.canParse` only (`src/app/placements/actions.ts`). No allow-list or private-address filter.
- Recommendations: Allow only `http`/`https`, resolve the host and reject private, loopback, and link-local addresses (including on each redirect hop), and cap redirects. Run Chromium with network restrictions or in a separate low-privilege environment.

**Gmail HTML rendered in an iframe:**
- Risk: Partner email HTML is rendered in `srcDoc` (`src/app/inbox/[id]/MessageBody.tsx`).
- Files: `src/app/inbox/[id]/MessageBody.tsx`
- Current mitigation: Sandbox without `allow-scripts`, CSP that blocks scripts, links open in a new tab. `allow-same-origin` is set so the frame can be sized and quoted text toggled.
- Recommendations: `allow-same-origin` combined with an HTML `srcDoc` is the sensitive combination. Keep scripts blocked, and add a test that the CSP string is present in `frame()`.

**Tenant creation trusts the first sign-in:**
- Risk: The first user of any Workspace domain becomes OWNER of that tenant. Anyone who can sign in with a `hd` claim for a domain that has not yet signed in gets the owner role for it.
- Files: `src/auth/join-tenant.ts`, `src/auth/index.ts`
- Current mitigation: Only verified Workspace accounts are accepted (`hd` present and `email_verified`).
- Recommendations: Require an explicit invite or admin approval for the OWNER role, or confirm the first user with the team before activating a tenant.

**Refresh tokens are encrypted, but the key source is environment-only:**
- Risk: `TOKEN_ENC_KEY` is read from the environment on every call (`src/lib/crypto.ts`). Anyone with read access to the process environment can decrypt all stored Gmail refresh tokens. There is no key versioning, so rotating the key requires re-encrypting every row.
- Files: `src/lib/crypto.ts`, `src/db/schema.ts` (`refreshTokenEnc`)
- Current mitigation: AES-256-GCM with a random IV and auth tag. SPEC.md says the key comes from Secret Manager.
- Recommendations: Add a key id to the blob layout so rotation can run in the background, and keep the key out of any developer `.env` on shared machines.

**Secret exposed in a session transcript:**
- Risk: SPEC.md (section "Current status") records that the `TYPESAFE_API_KEY` value was printed once in a session transcript. The user was advised to rotate it, but the code does not record that rotation happened.
- Files: `SPEC.md`, local `.env` (not read for this map; the key name is set)
- Current mitigation: `.env` is git-ignored (`.gitignore`).
- Recommendations: Confirm the rotation is done, then remove the note or replace it with a dated "rotated" line.

**Operator-only database role for crons and sign-in:**
- Risk: `systemDb` connects as the owner role and bypasses row-level security. It is used in `src/auth/join-tenant.ts`, every cron route, `src/drafts/draft.ts` (`sendQueuedDrafts`), `src/gmail/sync.ts`, `src/gmail/labels.ts`, and `src/monitoring/monitor.ts`. Any bug that passes a wrong tenant id here has no database backstop.
- Files: `src/db/index.ts`, the files above
- Current mitigation: `test/tenant-isolation.spec.ts` checks RLS coverage. SPEC.md asks that these uses stay few and obvious.
- Recommendations: Move the cron fan-out queries into a narrow `SECURITY DEFINER` function or a dedicated role that only reads `inboxes` identifiers, and keep per-tenant writes on `withTenant`.

**Migration `0001` grants table DML to the app role on all tables:**
- Risk: `db/migrations/0001_app_role_grants.sql` grants `SELECT, INSERT, UPDATE, DELETE ON ALL TABLES` and sets default privileges to the same. Ledger revokes in `0004` and `0006` have to be kept in step with any new append-only table.
- Files: `db/migrations/0001_app_role_grants.sql`, `db/migrations/0004_favor_ledger_append_only.sql`, `db/migrations/0006_credit_ledger_append_only.sql`
- Current mitigation: `test/tenant-isolation.spec.ts` checks the RLS side.
- Recommendations: Add an assertion that `favor_entries` and `credit_entries` reject UPDATE and DELETE for `tren_app`, and that new tables default to no privileges.

**Tracked tooling file in the repo:**
- Risk: `.impeccable/questions/df2e5862.log` is committed. It is a tool log that may contain prompts or context.
- Files: `.impeccable/questions/df2e5862.log`
- Current mitigation: None. The file is listed in `git ls-files`.
- Recommendations: Review its contents, add `.impeccable/` to `.gitignore` if it is a local log, and remove it from the index.

## Performance Bottlenecks

**Sequential cron fan-out:**
- Problem: `sync-all` syncs every active inbox in one request, one after another, then triages each tenant.
- Files: `src/app/api/cron/sync-all/route.ts`, `src/app/api/cron/discover/route.ts`
- Cause: One request handles every tenant and inbox.
- Improvement path: Fan out one Pub/Sub or task message per inbox, as the `ponytail:` comment proposes.

**Link checks open one browser per recheck:**
- Problem: Each failing plain check launches a new Chromium (`chromium.launch()` in `fetchPageInBrowser`).
- Files: `src/monitoring/monitor.ts`
- Cause: No browser reuse between rechecks.
- Improvement path: Share one browser per cron run, and cap concurrency.

**Inventory imports issue one round trip per row:**
- Problem: `src/inventory/import.ts` upserts row by row.
- Files: `src/inventory/import.ts`
- Cause: Simple per-row logic.
- Improvement path: Batch with a multi-row `insert ... on conflict`, once imports reach a few thousand rows.

**Lists are paged by keyset but Desk category counts are full aggregates:**
- Problem: The Desk category board runs `GROUP BY` over every tracked thread on each page load (SPEC.md, Desk rework).
- Files: `src/app/page.tsx`, `src/app/threads.ts`
- Cause: Counts are computed live.
- Improvement path: Index `email_threads` on the grouping columns, or cache the counts per tenant with a short TTL.

## Fragile Areas

**Triage and chain logic depends on Jev output shape:**
- Files: `src/triage/triage.ts`, `src/triage/text.ts`, `src/chains/chains.ts`, `src/jev.ts`
- Why fragile: Intent, confidence, and `ever_agreed` drive task creation, partner status, and the favour ledger. Many rules are layered on top of one classification call (bounce handling, sticky partner flag, subject-brand matching, offered-domain exclusion).
- Safe modification: Change one rule at a time, and run `test/triage.spec.ts`, `test/chains.spec.ts`, and `test/drafts.spec.ts`. Do not change `JEV_MODEL` without re-tuning thresholds.
- Test coverage: Unit tests cover the pure rules. No test pins the real Jev response shape against a recorded fixture; `test/fake-jev.ts` is hand-written.

**Chain canvas is one large client component:**
- Files: `src/app/placements/[id]/ChainCanvas.tsx` (552 lines), `src/chains/canvas.ts`
- Why fragile: Layout, server actions, and state for the full chain live in one file. SPEC.md says the canvas was not yet checked visually.
- Safe modification: Keep server-side transitions in `src/chains/canvas.ts` and tested. Test node transitions through `src/chains/canvas.spec.ts` before touching the component.
- Test coverage: The pure canvas logic has a spec. The component has none.

**Global module-level singletons:**
- Files: `src/jev.ts` (`client`), `src/lib/google-invoker.ts` (`verifier`), `src/db/index.ts` (`systemDb`, `appDb`), `src/instrumentation.ts` (`busy` flag)
- Why fragile: Connection pools and clients are created at import time from environment variables. A missing `APP_DATABASE_URL` or `DATABASE_URL` fails at module load, not at first use.
- Safe modification: Keep env reads in these modules. Do not add a second pool for the same role.
- Test coverage: Not directly tested.

**Auto-commit of "Desk" counts depends on server time zone:**
- Files: `src/app/day.ts`, `src/app/page.tsx`
- Why fragile: "Today" is the server's local day. A deployment in UTC shows a different day than the team.
- Safe modification: Pass the time zone explicitly or store a tenant zone (see Tech Debt).

## Scaling Limits

**Single-process cron and dev timer:**
- Current capacity: One cron run at a time, with a 50-second run budget for scan and triage loops; `GMAIL_CALLS_PER_RUN` = 600 thread calls per inbox per run.
- Limit: A large tenant with many inboxes can exceed the cron timeout, leaving work for the next minute. Gmail quota is about 15,000 units per mailbox per minute and is shared by scan and discovery.
- Scaling path: Per-inbox fan-out with the existing `GmailBudget` moved into a queue, and metadata-first fetches (SPEC.md lists this as "Not done: fix 5").

**Jev throughput:**
- Current capacity: `JEV_CONCURRENCY` = 8 concurrent calls; the SDK retries 429s; provider limit is 80 requests/s per org.
- Limit: Large imports (hundreds of threads) take minutes and hold a transaction open for the duration (see Tech Debt).
- Scaling path: Commit per thread and raise concurrency after confirming the org limit.

**Task and ledger tables grow without archive:**
- Current capacity: No retention or archival in the schema. `favor_entries`, `credit_entries`, `link_checks`, `email_messages` grow with every check and message.
- Limit: `link_checks` is written daily per live link and never pruned.
- Scaling path: Partition or prune `link_checks` by age, keeping the latest per placement.

## Dependencies at Risk

**`next-auth` is a beta:**
- Risk: `next-auth` is pinned to `^5.0.0-beta.32` (`package.json`).
- Impact: Breaking changes can land in a minor beta version. Sign-in and the session `member` shape depend on its callback API (`src/auth/index.ts`).
- Migration plan: Pin the exact beta version in the lockfile (it is already in `package-lock.json`), and move to a stable release when one ships.

**`@typesafe-ai/sdk` is pre-1.0:**
- Risk: `^0.6.0`. Its retry and limit behaviour is relied on for Jev throughput.
- Impact: Upgrades may change error types that the triage code catches.
- Migration plan: Keep the pinned version, and add a contract test around `askJev` in `src/jev.ts`.

**Playwright browser binary:**
- Risk: `playwright` requires a downloaded Chromium at runtime, and `chromium.launch()` runs in the cron path.
- Impact: A missing or outdated browser binary in production makes every browser recheck fail. `fetchPageInBrowser` throws when the browser cannot start, which surfaces as a cron failure.
- Migration plan: Bake the browser install into the deployment image and check it at startup.

## Missing Critical Features

**No public-launch hardening (Phase 7):**
- Problem: SPEC.md lists Phase 7 (public launch) as the only remaining phase. It depends on Google OAuth verification and a CASA security audit for the restricted `gmail.modify` scope.
- Blocks: Opening sign-in to users outside the internal Workspace.

**No audit log for sends or stage changes:**
- Problem: Outgoing messages record `sentByUserId`, but there is no append-only record of who approved, edited, or sent a draft, or who moved a placement stage.
- Blocks: Investigating a disputed send or a favour entry without reading application logs.

**No operator alerting:**
- Problem: Cron failures are written with `console.error` and read from the terminal or the host's logs. There is no alert when a cron stops running.
- Blocks: Knowing the mailbox sync or send queue has stopped for hours.

## Test Coverage Gaps

**Gmail send and recovery paths:**
- What's not tested: A failure between `users.messages.send` and the DB write in `sendReply`, and a double-submit of the same reply.
- Files: `src/drafts/draft.ts`, `src/app/inbox/actions.ts`, `src/app/placements/actions.ts`
- Risk: Duplicate partner emails that no test would catch.
- Priority: High

**Push endpoint error handling:**
- What's not tested: Malformed bodies and payloads without `emailAddress` on `POST /api/gmail/push`.
- Files: `src/app/api/gmail/push/route.ts`
- Risk: Infinite Pub/Sub redelivery (see Known Bugs).
- Priority: High

**Outbound fetch restrictions:**
- What's not tested: Link-check URLs that point at private addresses, localhost, or redirect to them.
- Files: `src/monitoring/monitor.ts`, `test/link-monitor.spec.ts`
- Risk: Server-side request forgery from partner-supplied URLs.
- Priority: High

**Real Jev responses:**
- What's not tested: The classification pipeline against recorded real Jev responses. Tests use `test/fake-jev.ts`.
- Files: `src/jev.ts`, `test/fake-jev.ts`, `src/triage/triage.ts`
- Risk: A response shape change or a threshold drift goes unnoticed until the team sees wrong categories.
- Priority: Medium

**React components:**
- What's not tested: Most `src/app/**/*.tsx` pages and client components. Only `test/thread-list.spec.ts` covers a component.
- Files: `src/app/placements/[id]/ChainCanvas.tsx`, `src/app/inbox/[id]/MessageBody.tsx`, `src/app/campaigns/new/CampaignForm.tsx`
- Risk: Layout and interaction regressions. SPEC.md notes the canvas and campaign pages still need a visual check.
- Priority: Medium

---

*Concerns audit: 2026-10-22*
