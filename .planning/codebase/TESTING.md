---
last_mapped_commit: 0035a6f8eddbae76b4c6723e3ba1eff03b8c406e
last_mapped_at: 2026-10-22
---
# Testing Patterns

**Analysis Date:** 2026-10-22

## Test Framework

**Runner:**
- Vitest 5 (`"vitest": "^5.0.3"` in `package.json`)
- Config: `vitest.config.ts`
  - `test.globalSetup: "./test/migrate.ts"` runs migrations against the `tren_test` database before the suite.
  - Sets `DATABASE_URL` and `APP_DATABASE_URL` to the local Docker Postgres on port 5433 (`tren_owner` and `tren_app` roles on `tren_test`).
  - Alias `@` → `./src`, matching `tsconfig.json` paths.

**Assertion Library:**
- Vitest built-in `expect`. No Jest-DOM, no Testing Library, no snapshot files.

**Run Commands:**

```bash
npm test                    # Run all tests once (vitest run). Needs Postgres up.
npx vitest                  # Watch mode (default vitest behaviour, not wired to an npm script)
npx vitest run src/jev.spec.ts   # Run one file
npm run typecheck           # tsc --noEmit; tests are type-checked too (tsconfig includes **/*.ts)
npm run db:up               # Start local Postgres in Docker (port 5433) before running tests
```

**Coverage:**
- No coverage tool or script is configured (no `@vitest/coverage-*` in `package.json`, no `coverage` block in `vitest.config.ts`).

**Prerequisite:** the integration tests need the Docker Postgres from `docker-compose.yml`. Run `npm run db:up` first, or the global setup fails.

## Test File Organization

**Location:**
- Pure-logic unit tests: colocated `*.spec.ts` next to the source file, 12 files under `src/`. Examples:
  - `src/jev.spec.ts` (tests `forEachConcurrently`)
  - `src/gmail/compose.spec.ts` (tests `buildReplyMime`)
  - `src/gmail/parse.spec.ts`, `src/inventory/csv.spec.ts`, `src/triage/text.spec.ts`, `src/campaigns/rules.spec.ts`, `src/chains/chain.spec.ts`, `src/chains/canvas.spec.ts`, `src/monitoring/link-check.spec.ts`, `src/lib/crypto.spec.ts`, `src/lib/google-invoker.spec.ts`, `src/app/day.spec.ts`
- Database and Gmail flow tests: `test/*.spec.ts`, 19 files. Examples:
  - `test/tenant-isolation.spec.ts`, `test/favours.spec.ts`, `test/triage.spec.ts`, `test/gmail-sync.spec.ts`, `test/discover.spec.ts`, `test/send-queue.spec.ts`, `test/tasks.spec.ts`, `test/chains.spec.ts`, `test/operations.spec.ts`, `test/link-monitor.spec.ts`

**Shared test helpers (in `test/`):**
- `test/seed.ts`: `seedTenant()` creates a tenant with a random `*.test` domain, an OWNER user, and one inbox. Returns `{ tenantId, userId, inboxId, inboxEmail }`.
- `test/fake-gmail.ts`: `msg(id, threadId, at, { from, to, subject, body, labels })` builds a Gmail message; `fakeGmail()` is an in-memory Gmail with `deliver`, `quotaLeft`, `revoked`, `historyExpired`, and the list/get/history/labels calls Tren uses.
- `test/fake-jev.ts`: `fakeJev((question, state, key) => answer)` returns an `AskJev` that answers each question from a callback. Answer shapes: `{ choice, confidence }`, `{ score, confidence }`, `{ noul }`.
- `test/migrate.ts`: global setup that applies `db/migrations`.

**Naming:**
- Spec files named after the feature: `*.spec.ts`. Test titles are full sentences describing behaviour: `"a tenant cannot write rows for another tenant"`, `"setting a balance appends the difference and skips no-ops"`.

**Structure:**

```
src/<area>/<module>.ts
src/<area>/<module>.spec.ts        # pure logic, colocated, no DB
test/<feature>.spec.ts             # DB / Gmail / Jev flows, uses seed + fakes
test/seed.ts  test/fake-*.ts  test/migrate.ts
```

## Test Structure

**Suite Organization:**
Pure-logic spec, flat `test()` calls, `describe` only when there are several behaviours (`src/inventory/csv.spec.ts`):

```typescript
import { describe, expect, test } from "vitest";
import { mapBacklinkRows, mapInventoryRows, mapPaidRows, normalizeDomain, parseTable } from "./csv";

describe("parseTable", () => {
  test("CSV with quotes, escaped quotes, embedded commas and newlines", () => {
    expect(parseTable('a,b,c\r\n"x, y","say ""hi""","multi\nline"\n\n1,2,3\n')).toEqual([
      ["a", "b", "c"],
      ["x, y", 'say "hi"', "multi\nline"],
      ["1", "2", "3"],
    ]);
  });
});
```

DB integration spec, one `describe` per feature, each test seeds its own tenant (`test/favours.spec.ts`):

```typescript
describe("manual favours by domain", () => {
  test("adds to the balance, case-insensitive, and reports unknown domains", async () => {
    const { tenantId, userId } = await seedTenant();
    await withTenant(tenantId, (tx) => tx.insert(inventorySites).values({ tenantId, domain: "acme.com" }));

    expect(await addFavoursForDomain(tenantId, userId, " ACME.com ", 3, null)).toBe(true);
    ...
    expect(await withTenant(tenantId, (tx) => tx.select({ b: favorBalanceOf }).from(inventorySites))).toEqual([{ b: 2 }]);
  });
});
```

**Patterns:**
- Isolation between tests comes from fresh tenants (`seedTenant()` with a random domain), not from truncating tables. Do not share tenants between tests.
- Setup is inline at the top of each test. `beforeEach`/`afterEach` are almost unused: only `afterEach(() => vi.unstubAllEnvs())` in `src/lib/google-invoker.spec.ts`.
- Assert the whole structure in one expectation where possible (project rule T-6). Pattern used across the suite: `expect({ headers, body }).toEqual({ headers: [...], body: "..." })` and `expect({ peak, done }).toEqual({ peak: 3, done: [...] })`. `toEqual` (105 uses) and `toMatchObject` (16) dominate; `toBe` (21) is used for scalars and booleans.
- Use `toThrow()` / `rejects.toThrow()` for expected failures (11 `rejects`, 11 `toThrow`). Use a message match when the message matters: `rejects.toThrow("boom")`.

## Mocking

**Framework:** None as a library. External services are replaced by hand-written fakes passed as parameters. `vi.stubEnv` is used for environment variables.

**Patterns:**
- Inject the fake through the function's parameter, not through `vi.mock`:
  ```typescript
  const jev = fakeJev((question, state) => {
    const i = Number(question.match(/labels\[(\d+)\]/)![1]);
    const [choice, confidence] = NICHE_FOR[(state as { labels: string[] }).labels[i]!]!;
    return { choice, confidence };
  });
  await triagePendingThreads(tenantId, jev);
  ```
- Gmail is faked with `fakeGmail()`, which returns an object shaped like the `gmail_v1` client. Use `mailbox.deliver(msg(...))` to simulate new mail, `mailbox.revoked = true` for `invalid_grant`, `mailbox.quotaLeft = n` for 429 behaviour, `mailbox.historyExpired = true` for the 404 resync path.
- Environment: `vi.stubEnv("LOCAL_CRON_SECRET", "...")` and `vi.unstubAllEnvs()` in `afterEach`.
- `vi.mock`, `vi.fn`, and `vi.spyOn` are not used in this repo. Keep it that way unless a fake is impossible.

**What to Mock:**
- Jev (`AskJev`): always through `fakeJev`. The real `askJev` calls the TypeSafe API and must not run in tests.
- Gmail API: always through `fakeGmail`. Tests never call Google.
- Time-sensitive logic: pass `at` / timestamps as arguments (see `msg(id, threadId, at)`) instead of mocking clocks.
- Environment-dependent gates: stub the env var.

**What NOT to Mock:**
- Postgres. Integration tests run real SQL against `tren_test`, including RLS and the append-only ledger grants (`test/tenant-isolation.spec.ts`, `test/inventory-import.spec.ts`).
- The tenant-scoping layer (`withTenant`). Tests go through it, so RLS is exercised.
- Pure functions (CSV parsing, MIME building, `forEachConcurrently`). Test them directly.

## Fixtures and Factories

**Test Data:**
- `seedTenant()` in `test/seed.ts` is the one tenant factory. It inserts via `systemDb` (owner role) so fixtures can exist before RLS applies.
- Row helpers are local to the spec, e.g. `const row = (domain, rawIndustry, favourCount = 0, dr = 50): InventoryRow => ({ ... })` in `test/inventory-import.spec.ts`.
- Gmail messages come from `msg()` in `test/fake-gmail.ts`; bodies are base64url-encoded automatically.
- Lookup tables used by fakes are declared as `const` at the top of the spec (`NICHE_FOR` in `test/inventory-import.spec.ts`).

**Location:**
- Shared fixtures and fakes: `test/seed.ts`, `test/fake-gmail.ts`, `test/fake-jev.ts`.
- Local fixtures: at the top of the spec file that uses them.
- SQL seed data: none in the test path. `db/init.sql` is the dev database bootstrap, not a test fixture.

## Coverage

**Requirements:** None enforced. No threshold in config or CI.

**View Coverage:**

```bash
npx vitest run --coverage   # Not configured: needs @vitest/coverage-v8 added first
```

**Current state:** 199 tests across the suite (per the latest status note in `SPEC.md`). Coverage by area:
- Well covered: tenant isolation, Gmail sync and discovery, triage, favours, tasks, campaigns, chains, link monitoring, inventory import, send queue.
- Thin or absent: React components and pages in `src/app/**/*.tsx` (no component tests), server actions in `src/app/*/actions.ts` (exercised only through their underlying modules), `src/instrumentation.ts`, `src/auth/index.ts` (Google sign-in flow), and the Next.js route handlers in `src/app/api/**` (only `isGoogleInvoker` is unit-tested).

## Test Types

**Unit Tests:**
- Scope: a single pure function in a colocated `*.spec.ts`. No DB, no network, no fakes beyond inline data.
- Use them for parsers, mappers, formatting, rules, and algorithms (`src/triage/text.spec.ts`, `src/campaigns/rules.spec.ts`, `src/gmail/parse.spec.ts`).
- Unit-test complex algorithms thoroughly (project rule T-5).

**Integration Tests:**
- Scope: a feature flow through real Postgres with `seedTenant()`, `withTenant()`, and the `fakeGmail` / `fakeJev` fakes. Lives in `test/`.
- Required for any API change or DB/RLS change (project rule T-2). Add or extend a `test/*.spec.ts`.
- Keep pure logic out of these files: pull it into a `src/**/*.ts` module and unit-test it there (project rule T-3).

**E2E Tests:**
- Not used. No Playwright test suite is committed. (`playwright` is a runtime dependency for link rechecks in `src/monitoring/`, not a test runner.)

## Common Patterns

**Async Testing:**

```typescript
test("a failure stops new items, waits for running ones, then rethrows", async () => {
  const started: number[] = [];
  let running = 0;
  const result = forEachConcurrently([1, 2, 3, 4, 5], 2, async (n) => {
    started.push(n);
    running++;
    await tick();
    running--;
    if (n === 1) throw new Error("boom");
  });
  await expect(result).rejects.toThrow("boom");
  ...
});
```

Await the promise returned by the function under test; for failures, hold the promise and assert with `expect(promise).rejects`.

**Error Testing:**

```typescript
await expect(
  withTenant(a.tenantId, (tx) =>
    tx.insert(inboxes).values({ tenantId: b.tenantId, emailAddress: `${randomUUID()}@x.test`, refreshTokenEnc: Buffer.from("x") }),
  ),
).rejects.toThrow();
```

Use this shape to prove a database rule holds (RLS, append-only ledger, composite FK). Check the state after the failure too, when the rollback matters.

**Ledger / append-only checks:**

```typescript
await expect(withTenant(tenantId, (tx) => tx.update(favorEntries).set({ delta: 100 }))).rejects.toThrow();
await expect(withTenant(tenantId, (tx) => tx.delete(favorEntries))).rejects.toThrow();
```

(`test/inventory-import.spec.ts`)

**Tenant isolation:**
- Every new tenant table needs a test in `test/tenant-isolation.spec.ts` (the suite fails if `tenant_id`, the RLS policy, or composite foreign keys are missing). Seed two tenants, write as one, read or modify as the other, and assert nothing leaks.

**Idempotency:**
- Re-running an import or a cron must not duplicate rows. Test by calling the function twice and asserting one row (`test/tasks.spec.ts` for `dedupe_key`, `test/inventory-import.spec.ts` for re-uploads, partial unique index `one_imported_link`).

## Writing a New Test: Checklist

1. Pure function → `src/<area>/<name>.spec.ts` beside the source. Use `describe` + `test` with sentence titles.
2. DB or flow → `test/<feature>.spec.ts`. Start with `seedTenant()`, call through `withTenant` where tenant data is read or written.
3. Jev involved → `fakeJev(...)` passed as the `ask` parameter. Gmail involved → `fakeGmail()` plus `msg()`.
4. Write the failing test first (TDD: stub, then failing test, then implementation). Confirm it fails for the right reason.
5. Assert the whole result with one `toEqual` / `toMatchObject` where possible.
6. Run `npm test` and `npm run typecheck`. Both must pass before the work is done.

---

*Testing analysis: 2026-10-22*
