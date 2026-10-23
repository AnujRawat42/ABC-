---
last_mapped_commit: 0035a6f8eddbae76b4c6723e3ba1eff03b8c406e
last_mapped_at: 2026-10-22
---
# Codebase Structure

**Analysis Date:** 2026-10-22

## Directory Layout

```
ABC/                          # repo root (Tren app)
├── src/                      # application code (Next.js + domain modules)
│   ├── app/                  # App Router: pages, server actions, route handlers, UI helpers
│   │   └── api/              # route handlers: auth, gmail (connect/callback/push), cron/*
│   ├── auth/                 # NextAuth config, tenant join by Workspace domain
│   ├── billing/              # credit ledger charges (credits.ts)
│   ├── campaigns/            # campaign creation, pure rules, partner add
│   ├── chains/               # ABC chain model, canvas view model, DB steps
│   ├── db/                   # Drizzle schema, connections, withTenant
│   ├── drafts/               # Haiku drafting, approve, queued send
│   ├── gmail/                # Gmail sync, scan, compose, parse, labels
│   ├── inventory/            # inventory CSV import, discovery, niches, favours, policy
│   ├── instrumentation.ts    # dev-only cron timer (Next.js hook)
│   ├── jev.ts                # Jev (TypeSafe) adapter and thresholds
│   ├── lib/                  # crypto, Google OIDC invoker check
│   ├── monitoring/           # link check and page fetch
│   ├── operations/           # daily operations (links live per day)
│   ├── tasks/                # task hub, reminders, favour suggestions
│   └── triage/               # thread triage with Jev, text cleaning
├── test/                     # integration tests + fakes + seed + migrate helper
├── db/
│   ├── init.sql              # Postgres bootstrap run by docker-compose
│   ├── fix-teammates-bounces.sql  # one-off dev data fix (see SPEC.md)
│   └── migrations/           # drizzle-kit output: 0000_*.sql … 0020_*.sql, meta/ snapshots
├── .claude/launch.json       # local launch configuration
├── .impeccable/              # design-skill working files (questions log)
├── .planning/codebase/       # generated codebase maps (this folder)
├── SPEC.md                   # product and technical spec, source of truth for status
├── CLAUDE.md                 # agent instructions for this repo
├── PRODUCT.md                # product facts for the design skill
├── docker-compose.yml        # local Postgres 16 on port 5433
├── drizzle.config.ts         # drizzle-kit config (schema → db/migrations)
├── vitest.config.ts          # test runner config
├── tsconfig.json             # TypeScript config (path alias `@/` → `src/`)
├── next-env.d.ts             # generated Next.js types (git-ignored)
└── package.json              # scripts: dev, build, test, typecheck, db:up, db:migrate
```

Ignored by git (`.gitignore`): `node_modules/`, `.next/`, `.env`, `next-env.d.ts`, `*.tsbuildinfo`.

## Directory Purposes

**`src/app/`:**
- Purpose: Every route, the root layout, and all server actions.
- Contains: `page.tsx` and `layout.tsx` (server components), `actions.ts` (`"use server"` mutations), `*.tsx` client components co-located with the page that uses them, `threads.ts` (keyset paging for thread lists), `day.ts` (+ `day.spec.ts`, day-filter parsing), `ui.tsx` (shared primitives), `globals.css` (the only stylesheet, no Tailwind).
- Key files: `src/app/layout.tsx` (shell), `src/app/NavTabs.tsx` (tab rail), `src/app/page.tsx` (Desk), `src/app/ui.tsx`, `src/app/globals.css`.

**`src/app/api/`:**
- Purpose: Route handlers for machine callers.
- Contains: `auth/[...nextauth]/route.ts`, `gmail/{connect,callback,push}/route.ts`, `cron/{discover,drafts,link-checks,reminders,renew-watches,send-queue,sync-all}/route.ts`.
- Key files: `src/app/api/gmail/push/route.ts`, `src/app/api/cron/sync-all/route.ts`.

**`src/app/<route>/`:**
- Purpose: One folder per user-facing route, with dynamic segments in brackets.
- Routes present: `/` (Desk), `/inbox` and `/inbox/[id]`, `/inboxes`, `/inventory` and `/inventory/[id]`, `/campaigns`, `/campaigns/new`, `/campaigns/[id]`, `/placements` and `/placements/[id]`, `/live-links`, `/tasks`, `/ledgers`.
- Co-location: Each page folder holds that page's client components and actions where they are page-specific, e.g. `src/app/campaigns/new/CampaignForm.tsx`, `src/app/inventory/ImportForm.tsx`, `src/app/live-links/AddLiveLinkForm.tsx`, `src/app/inbox/[id]/Composer.tsx`, `src/app/inbox/[id]/MessageBody.tsx`.
- Note: `src/app/campaigns/actions.ts`, `src/app/inbox/actions.ts`, `src/app/inboxes/actions.ts`, `src/app/inventory/actions.ts`, `src/app/placements/actions.ts`, `src/app/tasks/actions.ts` each hold one area's mutations. The root `src/app/actions.ts` holds the Desk's mutations.

**`src/triage/`:**
- Purpose: Turn inbound threads into intent, task and stage decisions.
- Contains: `triage.ts` (Jev call, gating, writes), `text.ts` (strips quoted history and signatures; `text.spec.ts` alongside).

**`src/gmail/`:**
- Purpose: Everything that touches the Gmail API except sending through the draft pipeline.
- Contains: `sync.ts` (client factory, watch, import, `GmailBudget`), `scan.ts` (inbox subject scan, `SCAN_QUERY`), `compose.ts` (MIME build; `compose.spec.ts`), `parse.ts` (headers and bodies; `parse.spec.ts`), `labels.ts` (`Tren/<Stage>` labels, one-way).

**`src/drafts/`:**
- Purpose: Haiku draft generation, human approval, throttled sending.
- Contains: `draft.ts` (`generateDraft`, `approveDraft`, `sendReply`, `sendQueuedDrafts`, `DRAFT_MODEL`).

**`src/inventory/`:**
- Purpose: Partner sites (the "inventory") and how they are found and classified.
- Contains: `csv.ts` (`normalizeDomain`, parsing; `csv.spec.ts`), `import.ts` (`addDomainsToInventory`), `discover.ts` (`involvesDomain`, `discoverSiteThreads`), `niches.ts` (the 28-niche list), `favours.ts` (favour ledger writes), `policy.ts` (`InsertionPolicy` type only).

**`src/campaigns/`:**
- Purpose: Client orders (campaigns) and their rules.
- Contains: `campaigns.ts` (DB writes, `favorBalanceOf` SQL fragment, `applyPlacementUpdate`), `rules.ts` (pure stage and margin rules; `rules.spec.ts`).

**`src/chains/`:**
- Purpose: ABC chain model (SPEC §20–21).
- Contains: `chain.ts` (pure chain logic; `chain.spec.ts`), `canvas.ts` (pure view model for the canvas; `canvas.spec.ts`), `chains.ts` (DB steps: `startChain`, `recordOffers`, `pursuePick`, `markPaid`, `markLive`, `breakNode`, `setFee`, `dropGoal`, `routeSites`).

**`src/tasks/`:**
- Purpose: The human intervention hub.
- Contains: `tasks.ts` (`raiseTask` with `dedupe_key`, `claimTask`, `closeTask`, `raiseReminders`, `acceptFavourSuggestion`, `setPartnerRequestStage`).

**`src/monitoring/`:**
- Purpose: Live-link checks.
- Contains: `link-check.ts` (pure verdict logic, `LinkCheckResult` type; `link-check.spec.ts`), `monitor.ts` (HTTP and Playwright fetchers, `checkLiveLinks`, `LOST_LINKS_COUNT`).

**`src/billing/`, `src/operations/`:**
- `billing/credits.ts`: `CREDIT_COST`, `chargeCredits`, `InsufficientCreditsError`.
- `operations/operations.ts`: `recordLinksLive`, `linksLiveInMonth` for the Desk module.

**`src/auth/`:**
- Contains: `index.ts` (NextAuth config, `requireMember`), `join-tenant.ts` (`joinTenantByDomain`, first Workspace user becomes OWNER).

**`src/db/`:**
- Contains: `schema.ts` (all tables and enums), `index.ts` (`systemDb`, `withTenant`, `Brand` types).

**`src/lib/`:**
- Contains: `crypto.ts` (+ `crypto.spec.ts`, refresh-token encryption), `google-invoker.ts` (+ `google-invoker.spec.ts`, OIDC and `x-local-cron` check).

**`src/jev.ts`:**
- Single file for the Jev adapter (model pin, thresholds, concurrency helper). Co-located `src/jev.spec.ts`.

**`test/`:**
- Purpose: Integration and cross-cutting tests that touch the database or Gmail flows.
- Contains: `*.spec.ts` per feature (e.g. `test/tenant-isolation.spec.ts`, `test/triage.spec.ts`, `test/chains.spec.ts`, `test/send-queue.spec.ts`), fakes `test/fake-gmail.ts` and `test/fake-jev.ts`, `test/seed.ts`, `test/migrate.ts`.

**`db/migrations/`:**
- Purpose: Generated SQL migrations and snapshots. Do not hand-edit generated files.
- Contains: `0000_init.sql` through `0020_link_details_on_canvas.sql`, `meta/_journal.json`, `meta/NNNN_snapshot.json`.
- Grants and ledger enforcement: `0001_app_role_grants.sql`, `0004_favor_ledger_append_only.sql`, `0006_credit_ledger_append_only.sql`.

## Key File Locations

**Entry Points:**
- `src/app/layout.tsx`: root layout and shell for every page.
- `src/app/page.tsx`: Desk, the home route.
- `src/instrumentation.ts`: dev cron timer.
- `src/app/api/gmail/push/route.ts`: Gmail push receiver.

**Configuration:**
- `tsconfig.json`: path alias `@/*` (imports such as `@/db` and `@/auth` resolve into `src/`).
- `vitest.config.ts`: test runner settings.
- `drizzle.config.ts`: migrations output and dialect.
- `docker-compose.yml`: local Postgres.
- `.env.example`: variable names only. `.env` exists locally and must not be read into docs.

**Core Logic:**
- `src/db/schema.ts`: data model.
- `src/jev.ts`: AI classification boundary.
- `src/triage/triage.ts`: inbound decision logic.
- `src/drafts/draft.ts`: drafting and sending.
- `src/chains/chains.ts`: chain state changes.

**Testing:**
- Colocated pure tests: `src/**/*.spec.ts`.
- Integration tests: `test/*.spec.ts`.
- Test doubles: `test/fake-gmail.ts`, `test/fake-jev.ts`.

## Naming Conventions

**Files:**
- Modules and utilities: lowercase kebab-case or single word, e.g. `link-check.ts`, `google-invoker.ts`, `fix-teammates-bounces.sql`, `draft.ts`.
- React components: PascalCase `.tsx` next to their page, e.g. `ChainCanvas.tsx`, `CampaignForm.tsx`, `MessageBody.tsx`.
- Next.js conventions: `page.tsx`, `layout.tsx`, `route.ts`, `actions.ts`; dynamic segments as `[id]`, catch-all `[...nextauth]`.
- Tests: `<name>.spec.ts`, colocated for pure logic (e.g. `src/chains/chain.spec.ts`) or under `test/` for integration (e.g. `test/chains.spec.ts`).
- Migrations: `NNNN_<snake_or_kebab_name>.sql` produced by `npx drizzle-kit generate --name <x>`.

**Directories:**
- Domain folders under `src/` are lowercase single words (`gmail`, `chains`, `tasks`).
- Route folders mirror URL paths in kebab-case (`live-links`, `connected inboxes` is `inboxes`).

**Code identifiers (for placement and reuse):**
- Functions: `camelCase`; server actions end with `Action` (e.g. `recordLinksLiveAction`, `addFavourAction`, `setPartnerRequestStageAction`, `setLinkDetailsAction` in `src/app/placements/actions.ts`).
- Types: `PascalCase` with `type` aliases (e.g. `TenantTx`, `GmailBudget`, `CampaignInput`).
- Constants: `SCREAMING_SNAKE_CASE` (`JEV_AUTO`, `DRAFT_MODEL`, `CREDIT_COST`, `GMAIL_CALLS_PER_RUN`).
- Database columns: `snake_case` (Drizzle `casing: "snake_case"`), tables plural snake (`email_threads`, `favor_entries`).

## Where to Add New Code

**New user-facing page:**
- Route: `src/app/<route>/page.tsx`.
- Client pieces and mutations: `src/app/<route>/` (co-located `*.tsx` and `actions.ts`). Put shared bits in `src/app/ui.tsx`.
- Nav entry: add to `TABS` in `src/app/NavTabs.tsx`.
- Styles: reuse classes in `src/app/globals.css`; no Tailwind.

**New mutation (server action):**
- Action: `src/app/<area>/actions.ts`, with `"use server"`, `requireMember()` then `withTenant(member.tenantId, ...)`.
- Business rule: in the matching domain folder (e.g. `src/chains/chains.ts` for chain steps). Keep the action thin.

**New domain logic:**
- Pure rule: `src/<domain>/<name>.ts` with a colocated `<name>.spec.ts`.
- Needs the database: a wrapper in the same domain folder that takes `TenantTx`, plus an integration test in `test/<domain>.spec.ts`.

**New table or column:**
- Edit `src/db/schema.ts`, then `set -a; source .env; set +a; npx drizzle-kit generate --name <x>` (per CLAUDE.md). Check unique constraints come before dependent foreign keys in the generated SQL.
- Any new tenant table needs `tenant_id`, the `tenantIsolation()` RLS policy and composite `(tenant_id, x_id)` foreign keys; `test/tenant-isolation.spec.ts` fails otherwise.
- Apply to the dev DB with `npx drizzle-kit migrate` after adding a migration.

**New external integration or AI question:**
- Jev question: extend the triage call in `src/triage/triage.ts` (one call per thread) and keep options code-generated. Thresholds stay in `src/jev.ts`.
- Other providers: a new adapter file in the owning domain folder, injected as a defaulted parameter so tests can use a fake.

**New cron job:**
- Route: `src/app/api/cron/<job>/route.ts`, starting with `if (!(await isGoogleInvoker(req))) return new Response(null, { status: 401 })`.
- Dev timer: add the job name to `EVERY_MINUTE` or `EVERY_HOUR` in `src/instrumentation.ts`.

**New utility:**
- Shared, cross-domain helpers: `src/lib/<name>.ts`. Domain-specific helpers stay in their domain folder.

**New test:**
- Pure: `src/<domain>/<name>.spec.ts`.
- Database, Gmail or cross-tenant: `test/<name>.spec.ts`, using `test/seed.ts`, `test/fake-gmail.ts`, `test/fake-jev.ts`.

## Special Directories

**`db/migrations/`:**
- Purpose: Drizzle migration history.
- Generated: Yes by drizzle-kit. Hand-edited statements exist in `0001_app_role_grants.sql` and the ledger migrations (`0004`, `0006`).
- Committed: Yes.

**`.next/`:**
- Purpose: Next.js build output.
- Generated: Yes. Committed: No (git-ignored).

**`node_modules/`:**
- Purpose: Dependencies.
- Generated: Yes. Committed: No.

**`.planning/codebase/`:**
- Purpose: Codebase maps for AI-assisted planning.
- Generated: Yes (this analysis). Committed: Left to the user.

**`.impeccable/`:**
- Purpose: Working files for the design skill (`questions/*.log`).
- Generated: Yes. Committed: Yes (`.impeccable/questions/df2e5862.log` is tracked).

**`.env`:**
- Purpose: Local secrets and configuration. Never read or quoted into docs. Only `.env.example` documents variable names.
- Committed: No (git-ignored).

---

*Structure analysis: 2026-10-22*
