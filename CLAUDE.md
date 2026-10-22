# CLAUDE.md — Tren

This folder is **Tren**, a multi-tenant SaaS for link-building agencies. It is **not** the LLM wiki: ignore the parent `../CLAUDE.md` (its `raw/` / `wiki/` rules do not apply here).

## Start here

1. Read `SPEC.md` first: the whole product and technical spec.
2. Continue from its **"Current status / next steps"** section at the top. Pick up the exact next task listed there.
3. Keep that section and the phase table in §16 up to date as you finish work.

## How to work

- **TDD:** stub → failing test → implement. Confirm the test fails before writing the code.
  - Pure logic: colocated `*.spec.ts` next to the source file.
  - Database or Gmail flows: integration tests in `test/`, using the fakes in `test/fake-gmail.ts` and `test/fake-jev.ts`, plus `test/seed.ts`.
- **Run:**
  ```bash
  npm run db:up      # local Postgres in Docker (port 5433); tests use the tren_test database
  npm test
  npm run typecheck
  npm run dev        # app on :3000; also runs the cron routes every minute (src/instrumentation.ts)
  ```
- **Dev database:** tests migrate `tren_test` themselves, but the dev DB `tren` does not. After adding a migration run `set -a; source .env; set +a; npx drizzle-kit migrate`, or pages fail with "relation/column does not exist".
- **Crons locally:** routes in `src/app/api/cron/*` accept header `x-local-cron: $LOCAL_CRON_SECRET` outside production. `npm run dev` already calls them on a timer; never ask the user to curl them by hand.
- **Load the `karpathy-guidelines` and `ponytail:ponytail` skills at the start of any coding work and follow them strictly** (the user asked for this explicitly): state assumptions, simplest working code, no speculative abstractions, surgical changes, verify with tests. Mark deliberate shortcuts with a `ponytail:` comment.
- **UI work:** use the `impeccable` skill. The visual world is fixed (SPEC.md §19, `PRODUCT.md`): extend it, don't redesign it. Reuse `src/app/ui.tsx` and the classes in `src/app/globals.css`; no Tailwind, no emoji icons (use `lucide-react`).
- **Never print secrets.** When checking `.env`, show only key names (macOS `sed` has no `\+`; use `cut -d= -f1`).
- **Only ask the user when a manual step truly blocks progress** (for example Google Cloud setup or API keys). Otherwise keep going.

## Hard rules

- **Every tenant table has `tenant_id` + the `tenantIsolation()` RLS policy, and composite `(tenant_id, x_id)` foreign keys.** `test/tenant-isolation.spec.ts` fails if a table is missing them.
- **Tenant queries go through `withTenant(tenantId, tx => …)`.** `systemDb` (owner role, bypasses RLS) is only for lookups made before the tenant is known: sign-in, Pub/Sub routing, crons.
- **Ledgers are append-only:** `favor_entries` and `credit_entries` have UPDATE and DELETE revoked for the app role.
- **AI never sends email.** Jev (`src/jev.ts`, pinned to `jev-1.13.0`) only classifies. Code finds candidate values with regex and Jev picks among them; Jev never extracts or generates text. Haiku (`claude-haiku-4-5`) drafts. A human sends.
- **Migrations:** `npx drizzle-kit generate --name <x>` (load `.env` first). Check that unique constraints come before the foreign keys that depend on them; drizzle-kit has put them in the wrong order before.
