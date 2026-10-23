---
last_mapped_commit: 0035a6f8eddbae76b4c6723e3ba1eff03b8c406e
last_mapped_at: 2026-10-22
---
<!-- refreshed: 2026-10-22 -->

# Architecture

**Analysis Date:** 2026-10-22

## System Overview

```text
┌──────────────────────────────────────────────────────────────────────┐
│                 Next.js App Router UI (React Server Components)      │
│  `src/app/**/page.tsx`  `src/app/layout.tsx` (shell, NavTabs)        │
│  Server actions: `src/app/**/actions.ts`   Client islands: `*.tsx`   │
└───────────┬───────────────────────────────────────┬──────────────────┘
            │ requireMember() / withTenant()        │ fetch POST + x-local-cron / OIDC
            ▼                                       ▼
┌──────────────────────────────┐      ┌──────────────────────────────────┐
│ Domain modules (pure + DB)   │      │ Machine entry points             │
│ `src/triage` `src/drafts`    │◄─────│ `src/app/api/gmail/push`         │
│ `src/gmail` `src/inventory`  │      │ `src/app/api/cron/*` (7 jobs)    │
│ `src/chains` `src/campaigns` │      │ `src/instrumentation.ts` (dev)   │
│ `src/tasks` `src/monitoring` │      └──────────────────────────────────┘
│ `src/billing` `src/operations`│
└──────┬───────────────┬───────┘
       │               │ external calls
       ▼               ▼
┌──────────────────┐  ┌────────────────────────────────────────────────┐
│ Postgres (RLS)   │  │ Jev `src/jev.ts` (TypeSafe SDK, classify only) │
│ `src/db/schema.ts`│ │ Haiku `src/drafts/draft.ts` (Anthropic SDK)    │
│ `db/migrations/` │  │ Gmail API `src/gmail/sync.ts` (googleapis)     │
└──────────────────┘  │ Playwright `src/monitoring/monitor.ts`         │
                      └────────────────────────────────────────────────┘
```

## Pattern Overview

**Overall:** Modular monolith. One Next.js 16 app (App Router, React 19) with server-rendered pages, server actions and route handlers. Domain logic lives in plain TypeScript folders under `src/` (not inside the route tree) and is called from both UI actions and cron/webhook routes.

**Key Characteristics:**
- Multi-tenant at the database layer: every tenant table carries `tenant_id` and an RLS policy; app code opens a transaction through `withTenant` that sets `app.tenant_id` (`src/db/index.ts`).
- Two database handles: `systemDb` (owner role, bypasses RLS, used only before the tenant is known) and `appDb` (restricted `tren_app` role, used via `withTenant`). Both are created in `src/db/index.ts`.
- AI is classification-only: Jev (`src/jev.ts`) picks among code-generated options and never sends. Haiku (`src/drafts/draft.ts`) drafts only on explicit user action. A human sends every email.
- Ledgers are append-only (`favor_entries`, `credit_entries`: UPDATE/DELETE revoked for the app role, per `db/migrations/0004_*` and `0006_*`).
- Background work is poll-based crons plus one Gmail Pub/Sub push; there is no queue or worker process.
- Pure logic is split from I/O: many modules export pure functions with colocated `*.spec.ts` (e.g. `src/chains/chain.ts`, `src/campaigns/rules.ts`, `src/triage/text.ts`) and the DB/API-touching wrappers sit next to them (e.g. `src/chains/chains.ts`).

## Layers

**Presentation (routes and components):**
- Purpose: Render the "High-Density Modules" desk and every workflow page; trigger mutations.
- Location: `src/app/`
- Contains: `page.tsx` server components, `actions.ts` server-action files (`"use server"`), client components (`NavTabs.tsx`, `Composer.tsx`, `ChainCanvas.tsx`, `CampaignForm.tsx`, `ImportForm.tsx`), shared UI primitives in `src/app/ui.tsx`, styles in `src/app/globals.css`, read-model helpers in `src/app/threads.ts` and `src/app/day.ts`.
- Depends on: `@/auth`, `@/db`, domain modules under `src/`.
- Used by: The browser only.

**Route handlers (machine entry points):**
- Purpose: Accept calls from Google (Pub/Sub, Cloud Scheduler) and the dev timer, then run one domain job.
- Location: `src/app/api/`
- Contains: `gmail/push/route.ts`, `gmail/connect/route.ts`, `gmail/callback/route.ts`, `auth/[...nextauth]/route.ts`, and `cron/{sync-all,discover,drafts,send-queue,reminders,link-checks,renew-watches}/route.ts`.
- Depends on: `@/lib/google-invoker` (auth check), `@/db` (`systemDb` for cross-tenant fan-out), domain modules.
- Used by: Google Cloud Pub/Sub, Cloud Scheduler, `src/instrumentation.ts` in local dev.

**Domain modules:**
- Purpose: Business rules and integrations.
- Location: `src/gmail/` (sync, scan, compose, parse, labels), `src/triage/` (Jev triage of threads), `src/drafts/` (Haiku drafts and send), `src/inventory/` (CSV import, discovery of partner threads, niches, favours, insertion policy), `src/campaigns/` (campaign creation, rules, partner add), `src/chains/` (ABC chain model, canvas view model, DB steps), `src/tasks/` (task hub, reminders, favour suggestions, partner-request stages), `src/monitoring/` (link checks), `src/billing/credits.ts`, `src/operations/operations.ts`, `src/auth/` (NextAuth + tenant join), `src/lib/` (crypto, Google invoker).
- Depends on: `@/db`, `@/jev`, external SDKs.
- Used by: Server actions and route handlers.

**Data access and schema:**
- Purpose: Single source of table definitions and connection handles.
- Location: `src/db/schema.ts` (Drizzle table definitions for 23 tables, from `tenants` through `daily_operations`), `src/db/index.ts` (connections, `withTenant`), `db/migrations/` (generated SQL, `0000`–`0020`), `db/init.sql` (Postgres init script for Docker), `drizzle.config.ts`.
- Depends on: Postgres 16 (`docker-compose.yml`).

**External adapters:**
- `src/jev.ts`: TypeSafe SDK client, pinned model `jev-1.13.0`, thresholds `JEV_AUTO = 0.9`, `JEV_REVIEW = 0.5`, concurrency helper `forEachConcurrently`.
- `src/drafts/draft.ts`: Anthropic SDK call with `DRAFT_MODEL = "claude-haiku-4-5"`, injected as a `Complete` function so tests can swap it.
- `src/gmail/sync.ts`: `googleapis` Gmail client factory (`gmailForInbox`), watch registration, thread import, `GmailBudget` per cron run (`GMAIL_CALLS_PER_RUN = 600`).
- `src/monitoring/monitor.ts`: plain HTTP fetch, then Playwright Chromium for rechecks.

## Data Flow

### Primary Request Path (inbound email to triage)

1. Gmail publishes a change to Pub/Sub; the push subscription POSTs to `src/app/api/gmail/push/route.ts`, which verifies the caller with `isGoogleInvoker` (`src/lib/google-invoker.ts`).
2. `syncInbox(emailAddress)` in `src/gmail/sync.ts` resolves the tenant with `systemDb`, then imports changed threads inside `withTenant`, storing messages with direction and bounce detection.
3. `triagePendingThreads(tenantId)` in `src/triage/triage.ts` picks threads flagged `triagePending`, builds cleaned text with `src/triage/text.ts`, and asks Jev one multi-question call per thread through `askJev` (`src/jev.ts`), fanned out with `forEachConcurrently`.
4. Answers are gated by confidence: at or above `JEV_AUTO` it applies directly; between `JEV_REVIEW` and `JEV_AUTO` it raises a `LOW_CONFIDENCE` task via `raiseTask` (`src/tasks/tasks.ts`); below it ignores the answer.
5. The Desk and Inbox pages read the result via `src/app/threads.ts` keyset paging.

### Draft and Send Path (human-initiated)

1. The user clicks Generate draft in `src/app/inbox/[id]/Composer.tsx`; the action calls `generateDraft` in `src/drafts/draft.ts`, which charges credits (`chargeCredits` in `src/billing/credits.ts`, `CREDIT_COST.DRAFT = 5`) in the same transaction as the draft insert.
2. The user edits and approves (`approveDraft`), which queues the draft.
3. `src/app/api/cron/send-queue/route.ts` calls `sendQueuedDrafts` (`src/drafts/draft.ts`) every minute, sending through the originating inbox's Gmail client with throttling.

### Campaign to Chain Path

1. `src/app/campaigns/actions.ts` calls `createCampaign` (`src/campaigns/campaigns.ts`) and `addPartners`.
2. Placements are created per partner; `src/app/placements/actions.ts` drives ABC chain steps through `chainStep`, which runs one `src/chains/chains.ts` function inside `withTenant` and revalidates `/placements/[id]`.
3. `src/chains/canvas.ts` builds the view model that `src/app/placements/[id]/ChainCanvas.tsx` renders.

### Link Monitoring Path

1. `src/app/api/cron/link-checks/route.ts` runs `checkLiveLinks` (`src/monitoring/monitor.ts`) hourly.
2. Plain HTTP result via `fetchPageOverHttp`; any non-`OK` result is rechecked with `fetchPageInBrowser` (Playwright). The browser verdict is stored in `link_checks`.
3. `MISSING` or `NOFOLLOW` raises one `LINK_LOST` task per lost streak.

**State Management:**
- Server state is the Postgres database; each request re-reads inside `withTenant`. There is no client store.
- Auth state is a NextAuth JWT (`session.strategy = "jwt"`) carrying `member` (`tenantId`, `userId`, `role`), set in `src/auth/index.ts` via `joinTenantByDomain` (`src/auth/join-tenant.ts`).
- Mutations call `revalidatePath` after writing.

## Key Abstractions

**`withTenant` transaction:**
- Purpose: Scopes every tenant query under RLS.
- Examples: `src/db/index.ts`, used across `src/app/**/actions.ts` and `src/tasks/tasks.ts`.
- Pattern: `withTenant(tenantId, tx => ...)`. Never query tenant tables through `systemDb` after the tenant is known.

**`Brand` ID types:**
- Purpose: Stop tenant and user IDs being mixed up.
- Examples: `TenantId` and `UserId` in `src/db/index.ts`.
- Pattern: `Brand<string, "TenantId">`; `TenantTx` is the typed transaction handle.

**`Actor` for chain steps:**
- Purpose: Record who took a chain step (a human or an automated agent label).
- Examples: `src/chains/chains.ts` (`Actor = { userId } | { agent: "Router" | "Negotiator" | "Verifier" | "Treasurer" | "Supervisor" }`).
- Pattern: Passed into every mutating chain function; the human path is what the UI uses.

**Pure rules vs. DB wrappers:**
- Purpose: Keep rules testable without a database.
- Examples: `src/chains/chain.ts` and `src/chains/canvas.ts` (pure), `src/chains/chains.ts` (DB); `src/campaigns/rules.ts` (pure), `src/campaigns/campaigns.ts` (DB).
- Pattern: Pure file colocated `*.spec.ts`; integration behavior tested under `test/`.

**Injectable externals:**
- Purpose: Substitute fakes in tests.
- Examples: `AskJev` (`src/jev.ts`) defaulted in `triagePendingThreads(tenantId, ask = askJev)`; `Complete` (`src/drafts/draft.ts`); `GmailFactory` (`src/gmail/sync.ts`); `FetchPage` (`src/monitoring/monitor.ts`).
- Pattern: Last-parameter default arguments; fakes live in `test/fake-jev.ts` and `test/fake-gmail.ts`.

## Entry Points

**Web app root:**
- Location: `src/app/layout.tsx`
- Triggers: Every page render. Loads session, tenant name, and nav counts (needs-reply, open tasks, lost links).
- Responsibilities: Shell, top bar, `NavTabs`, design contract template.

**Desk (home):**
- Location: `src/app/page.tsx`
- Triggers: `GET /`.
- Responsibilities: Figures strip, category board, day filter (`src/app/day.ts`), operations module.

**Gmail push:**
- Location: `src/app/api/gmail/push/route.ts`
- Triggers: Google Pub/Sub push.
- Responsibilities: Sync one inbox, triage its tenant's pending threads. Returns 204 even on triage failure so Pub/Sub does not redeliver.

**Cron jobs:**
- Location: `src/app/api/cron/*/route.ts`
- Triggers: Cloud Scheduler (production) or `src/instrumentation.ts` (dev: every minute for `sync-all`, `discover`, `drafts`, `send-queue`; hourly for `reminders`, `link-checks`).
- Responsibilities: `sync-all` (safety-net sync and triage across all inboxes), `discover` (thread discovery per domain and inbox-scan pages), `drafts` (queued drafting), `send-queue` (throttled sends), `reminders` (task raising), `link-checks` (monitoring), `renew-watches` (Gmail watch renewal, not on the dev timer).

**Auth:**
- Location: `src/auth/index.ts`, `src/app/api/auth/[...nextauth]/route.ts`
- Triggers: Google sign-in. Workspace accounts only (`hd` claim and verified email required).

**Gmail connect:**
- Location: `src/app/api/gmail/connect/route.ts`, `src/app/api/gmail/callback/route.ts`
- Triggers: "Connect inbox" on `/inboxes`.
- Responsibilities: OAuth for `gmail.modify`, token encryption through `src/lib/crypto.ts`.

## Architectural Constraints

- **Threading:** Single Node.js process per deployment. Long work runs inside a request or cron call with a 50-second run budget for scan and triage loops (per `src/gmail/scan.ts` and triage notes in `SPEC.md`). Concurrency is in-process only, capped by `JEV_CONCURRENCY = 8`.
- **Global state:** Module-level singletons: the Jev client (`let client` in `src/jev.ts`), the Google OAuth verifier (`src/lib/google-invoker.ts`), `systemDb` and `appDb` connections (`src/db/index.ts`), and the dev cron timers (`src/instrumentation.ts`, with a `busy` flag).
- **Circular imports:** None detected. Domain modules under `src/` must not import from `src/app/`; the reverse is fine.
- **Locking:** Task claiming is an atomic `UPDATE ... WHERE status = 'OPEN'` (`claimTask` in `src/tasks/tasks.ts`); no in-process locks.
- **Deployment coupling:** Dev cron relies on `NODE_ENV !== "production"` and `LOCAL_CRON_SECRET`; `isGoogleInvoker` must never accept the header in production.

## Anti-Patterns

### Querying tenant tables through `systemDb` after the tenant is known

**What happens:** Some route handlers (e.g. `src/app/api/cron/sync-all/route.ts`) use `systemDb` to fan out across tenants, then call tenant functions with a `TenantId`.
**Why it's wrong:** Bypasses RLS for anything done outside `withTenant`; a missed scope would leak across tenants. The app role cannot see rows without `app.tenant_id` set.
**Do this instead:** Resolve the tenant with `systemDb` only, then do all tenant reads and writes inside `withTenant(tenantId, tx => ...)`, as `syncInbox` and `triagePendingThreads` do.

### Long business logic inside a server action file

**What happens:** Some `actions.ts` files hold more than validation and redirects (e.g. `src/app/placements/actions.ts` wires many chain steps through a generic `chainStep` helper).
**Why it's wrong:** Logic that lives in the route tree cannot be reused by cron jobs and is harder to test.
**Do this instead:** Put the rule in a domain module (`src/chains/chains.ts`) and keep the action to `requireMember`, one call, and `revalidatePath`.

## Error Handling

**Strategy:** Fail closed in auth, fail soft in background work, surface user-facing messages from actions.

**Patterns:**
- Auth routes return `401` without a body (`src/app/api/gmail/push/route.ts`, all cron routes).
- Pub/Sub push returns `204` even when triage fails, so the next sync retries and Pub/Sub does not redeliver (`src/app/api/gmail/push/route.ts`).
- Per-thread isolation in discovery and scan: each thread commits on its own, quota errors pause instead of fail (`isGmailQuotaError`, `GmailQuotaPause` in `src/gmail/sync.ts`).
- Chain step actions catch errors and return `{ error }` (`chainStep` in `src/app/placements/actions.ts`).
- Concurrency helper stops launching new work on first failure and lets in-flight calls finish before rethrowing (`forEachConcurrently` in `src/jev.ts`).

## Cross-Cutting Concerns

**Logging:** `console.log` and `console.error` only; no logging library. Dev cron lines are prefixed `[dev cron]` (`src/instrumentation.ts`).
**Validation:** Hand-written checks at boundaries (`Number.isInteger`, `normalizeDomain` in `src/inventory/csv.ts`, `mapBacklinkRows` for pasted sheets). No schema validation library detected.
**Authentication:** NextAuth Google provider for users (`src/auth/index.ts`); OIDC bearer or `x-local-cron` header for machine calls (`src/lib/google-invoker.ts`).
**Encryption:** Gmail refresh tokens encrypted at rest (`src/lib/crypto.ts`).

---

*Architecture analysis: 2026-10-22*
