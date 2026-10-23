---
last_mapped_commit: 0035a6f8eddbae76b4c6723e3ba1eff03b8c406e
last_mapped_at: 2026-10-22
---
# External Integrations

**Analysis Date:** 2026-10-22

## APIs & External Services

**Gmail API (Google Workspace):**
- Purpose: read, label, and send mail in each connected outreach inbox; the source of truth for threads
- SDK/Client: `@googleapis/gmail` (`src/gmail/sync.ts`, `src/gmail/scan.ts`, `src/gmail/labels.ts`, `src/gmail/compose.ts`)
- Scope: `https://www.googleapis.com/auth/gmail.modify` (`GMAIL_SCOPE` in `src/gmail/sync.ts`)
- Auth: per-inbox OAuth refresh token, requested with `access_type: "offline"`, `prompt: "consent"` (`src/app/api/gmail/connect/route.ts`); tokens stored encrypted (see Data Storage)
- Quota handling: `GmailBudget` per cron run, `GMAIL_CALLS_PER_RUN` = 600 thread calls per inbox; 429 and 403 rate/quota errors are treated as a pause (`isGmailQuotaError`)
- Reads only threads matching partner domains or scan subjects; warmup mail excluded via query (`NO_WARMUP`)

**Gmail Push (Google Cloud Pub/Sub):**
- Purpose: real-time notification of new Gmail history per mailbox
- Topic: `GMAIL_PUBSUB_TOPIC` (format `projects/<gcp-project>/topics/<topic>`); Gmail publisher service account `gmail-api-push@system.gserviceaccount.com` (manual setup)
- Receiver: `src/app/api/gmail/push/route.ts` - verifies the OIDC token, returns non-2xx to make Pub/Sub redeliver
- Watch renewal: `src/app/api/cron/renew-watches/route.ts` (not on the local dev timer)
- Safety poll: `sync-all` cron still syncs when push is unavailable (local dev leaves `GMAIL_PUBSUB_TOPIC` empty)

**Jev (TypeSafe AI classification):**
- Purpose: classifies threads and picks among code-found candidates (intent, reply-needed, partner domain, favour events, niche mapping). Jev never sends mail and never generates text.
- SDK: `@typesafe-ai/sdk` (`TypeSafeClient`, `systemOne` call) in `src/jev.ts`
- Model: pinned `jev-1.13.0` (`JEV_MODEL`); upgrade to 1.14 requires threshold re-tuning
- Concurrency: `JEV_CONCURRENCY` = 8 via `forEachConcurrently`
- Auth: `TYPESAFE_API_KEY` (env)
- Test fake: `test/fake-jev.ts`; unit spec `src/jev.spec.ts`

**Anthropic Claude API:**
- Purpose: drafts reply emails only, after a human confirms cost (never sends)
- SDK: `@anthropic-ai/sdk` (`src/drafts/draft.ts`, `anthropic.messages.create`, client created lazily)
- Model: `claude-haiku-4-5` (`DRAFT_MODEL`)
- Auth: `ANTHROPIC_API_KEY` (env, read by the SDK default)
- Cost is charged to the tenant's credit ledger in the same transaction as the draft (`src/billing/credits.ts`)

**Google Workspace OAuth / Identity (Sign-in):**
- Purpose: sign-in restricted to Workspace accounts (`hd` claim and `email_verified` required in `src/auth/index.ts`)
- Provider: next-auth Google provider (`src/auth/index.ts`); callback `/api/auth/callback/google`
- Auth env: `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `AUTH_SECRET`, `AUTH_URL`

**Public web pages (outbound HTTP):**
- Link monitoring: plain `fetch` of each partner page checks the backlink (`src/monitoring/link-check.ts`); any non-`OK` result is rechecked in headless Chromium via Playwright (`src/monitoring/monitor.ts`), which runs JavaScript and waits out Cloudflare-style challenges. The browser verdict is stored.
- Results: `OK`, `MISSING`, `NOFOLLOW`, `BLOCKED` in the `link_checks` table

## Data Storage

**Databases:**
- PostgreSQL 16 (local, `docker-compose.yml`); Cloud SQL for PostgreSQL in production (planned)
  - Owner connection: `DATABASE_URL` (`systemDb` in `src/db/index.ts`)
  - App connection: `APP_DATABASE_URL` (tenant queries via `withTenant()`, RLS enforced)
  - Test database: `tren_test` on the same local server (`vitest.config.ts`)
  - Client: drizzle-orm with `postgres` (postgres.js) driver
  - Migrations: `db/migrations/` via drizzle-kit (`npm run db:migrate`, `npx drizzle-kit generate --name <x>`)
  - Bootstrap roles/extensions: `db/init.sql` (mounted into the Docker container)

**File Storage:**
- Local filesystem only for source CSVs and sheet uploads (parsed in memory: `src/inventory/csv.ts`); no object storage SDK in use

**Caching:**
- None detected (no Redis or in-memory cache layer)

**Encryption at rest (application level):**
- Gmail OAuth tokens and other secrets encrypted with AES-256-GCM (`src/lib/crypto.ts`), key `TOKEN_ENC_KEY` (32 random bytes, base64)

## Authentication & Identity

**Auth Provider:**
- Google Workspace via next-auth v5 (`src/auth/index.ts`)
  - Implementation: JWT session strategy; first user of a domain becomes OWNER; member role copied into the session (`session` callback)
  - Tenant join flow: `src/auth/join-tenant.ts`
  - Route protection: server components call the auth helper, which redirects to `/` when there is no session (`src/auth/index.ts`)

**Cron and webhook caller authentication:**
- `isGoogleInvoker` in `src/lib/google-invoker.ts`: accepts a Google-signed OIDC bearer token whose email equals `INVOKER_SA_EMAIL` and whose audience is `OIDC_AUDIENCE`
- Local-only bypass: header `x-local-cron` matched against `LOCAL_CRON_SECRET`, honored only when `NODE_ENV !== "production"`

## Monitoring & Observability

**Error Tracking:**
- None detected (no Sentry or similar SDK)

**Logs:**
- `console` output from route handlers and the dev cron timer (`src/instrumentation.ts`, `[dev cron] ... 200` lines)
- Operational state visible in-app: `tasks` table (`INBOX_DISCONNECTED`, `LINK_LOST`, `MARGIN_BREACH`, and others) and `link_checks`

## CI/CD & Deployment

**Hosting:**
- Planned: Google Cloud Run (per `SPEC.md`); no deployment config in the repo (no Dockerfile, no `cloudbuild.yaml`, no `app.yaml`)

**Schedulers (planned production):**
- Google Cloud Scheduler calls each cron route with an OIDC token:
  - `/api/cron/sync-all` every 10 minutes
  - `/api/cron/discover`, `/api/cron/drafts`, `/api/cron/send-queue` every minute
  - `/api/cron/reminders`, `/api/cron/link-checks` hourly
  - `/api/cron/renew-watches` (Gmail watch renewal)
- Local dev timer: `src/instrumentation.ts` POSTs `sync-all`, `discover`, `drafts`, `send-queue` every minute and `reminders`, `link-checks` hourly (first run after 10 seconds), using `x-local-cron`. `renew-watches` is run by hand.

**CI Pipeline:**
- None detected (no `.github/` directory, no other CI config)

## Environment Configuration

**Required env vars (names only; values live in `.env`, never in the repo):**
- `DATABASE_URL` - owner Postgres connection (migrations, system lookups)
- `APP_DATABASE_URL` - app-role Postgres connection (tenant queries, RLS)
- `TOKEN_ENC_KEY` - AES-256-GCM key for stored tokens
- `AUTH_SECRET` - next-auth secret
- `AUTH_GOOGLE_ID` - Google OAuth client ID
- `AUTH_GOOGLE_SECRET` - Google OAuth client secret
- `AUTH_URL` - public base URL for auth callbacks
- `GMAIL_PUBSUB_TOPIC` - Pub/Sub topic for Gmail push (empty locally)
- `INVOKER_SA_EMAIL` - service account email allowed to call cron and push routes
- `OIDC_AUDIENCE` - audience expected on OIDC tokens
- `TYPESAFE_API_KEY` - Jev API key
- `ANTHROPIC_API_KEY` - Claude API key (drafts)

**Optional / dev-only:**
- `LOCAL_CRON_SECRET` - local cron bypass secret (ignored in production)
- `PORT` - dev server port used by the cron timer (default 3000)
- `NODE_ENV` - gates the local bypass and dev timer

**Secrets location:**
- Local: `.env` (gitignored; template `.env.example`)
- Production: not yet defined in the repo; expected to be managed in Google Cloud (Secret Manager or Cloud Run environment). Per-tenant BYOK keys for Jev and Claude are deferred to public launch.

## Webhooks & Callbacks

**Incoming:**
- `/api/gmail/push` - Gmail Pub/Sub push (OIDC-verified; non-2xx triggers redelivery)
- `/api/gmail/callback` - Gmail OAuth callback (redirect URI `http://localhost:3000/api/gmail/callback` locally)
- `/api/auth/callback/google` - Google sign-in callback (handled by next-auth `src/app/api/auth/[...nextauth]/route.ts`)
- `/api/cron/sync-all`, `/api/cron/discover`, `/api/cron/drafts`, `/api/cron/send-queue`, `/api/cron/reminders`, `/api/cron/link-checks`, `/api/cron/renew-watches` - scheduler-invoked POST routes (OIDC or local header)

**Outgoing:**
- Gmail API calls (list, get, modify labels, send) to `gmail.googleapis.com`
- Jev calls via `@typesafe-ai/sdk`
- Anthropic Messages API calls (drafts)
- Plain HTTP fetches and headless Chromium visits to partner sites (link checks)
- No outgoing webhooks to third-party systems detected

---

*Integration audit: 2026-10-22*
