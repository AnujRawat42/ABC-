## Conflict Detection Report

Mode: new. Docs ingested: 2 (1 PRD, 1 SPEC). No ADRs, so no locked decisions. No cross-ref cycles (SPEC.md references PRODUCT.md; PRODUCT.md references nothing).

### BLOCKERS (0)

(none)

### WARNINGS (0)

(none)

### INFO (6)

[INFO] Auto-resolved: SPEC > PRD on brand, colours and typefaces
  Note: /Users/anujrawat/code/AnujWorkspace/ABC/PRODUCT.md ("Brand Commitments") says no logo, colours or typefaces are fixed yet; /Users/anujrawat/code/AnujWorkspace/ABC/SPEC.md section 19 fixes the palette (#f2f2f2 ground, #111 ink, #d7000f red) and fonts (Barlow Condensed + Barlow). SPEC wins by precedence; PRODUCT.md line is likely stale. Both are kept in intel (requirements.md REQ-brand-and-evidence, constraints.md UI design system).

[INFO] Auto-resolved: SPEC > PRD on inbox scope
  Note: /Users/anujrawat/code/AnujWorkspace/ABC/PRODUCT.md says Tren "syncs only threads with partner domains"; /Users/anujrawat/code/AnujWorkspace/ABC/SPEC.md (status log, inbox-first onboarding 2026-10-09) also scans threads whose subject matches potential / opportunity / link exchange / collaboration / backlink / placement and adds interested partners to inventory with blank metrics. SPEC wins; the scan is the current behavior, sync of tracked threads is unchanged.

[INFO] Auto-resolved within SPEC: section 21 overrides earlier sections
  Note: /Users/anujrawat/code/AnujWorkspace/ABC/SPEC.md section 21 states it overrides sections 5.2-5.4, the section 6 margin rules and section 20 where they conflict (campaign domain ranking, outreach types, bulk drafts, margin floor, swap settlement, MARGIN_BREACH, Jev insertion_policy, auto Router/Negotiator/Verifier). The later, explicit override wins; overridden items are marked SUPERSEDED in constraints.md. The roadmapper should plan against section 21 for the campaign and chain flow.

[INFO] Auto-resolved within SPEC: link-check cadence
  Note: /Users/anujrawat/code/AnujWorkspace/ABC/SPEC.md section 9 says "daily" link checks; the status log (Desk figures entry and "Link checks hourly" entry) and section 16 cron list say hourly. The later status entries win: hourly.

[INFO] Auto-resolved within SPEC: Gmail labels and job queue
  Note: /Users/anujrawat/code/AnujWorkspace/ABC/SPEC.md section 4 specifies two-way Gmail labels, but section 17 records them as not built (labels mirror Tren to Gmail only). Section 13 lists pg-boss for jobs, but the Phase 1 row in section 16 says no job queue (sync runs inside the push request; crons call /api/cron/* routes). Implemented state (later entries) wins; confirm before planning any pg-boss work.

[INFO] Low-confidence classification accepted
  Note: /Users/anujrawat/code/AnujWorkspace/ABC/PRODUCT.md was classified PRD with confidence low (runner-up DOC; no user stories or acceptance criteria). It is not UNKNOWN, so it was synthesized as PRD; all acceptance fields are absent. /Users/anujrawat/code/AnujWorkspace/ABC/SPEC.md was classified SPEC at medium confidence and also contains product requirements, which were recorded as constraints.
