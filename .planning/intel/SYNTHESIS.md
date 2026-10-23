# Synthesis Summary

Mode: new. Entry point for gsd-roadmapper.

## Doc counts by type
- ADR: 0
- SPEC: 1 (/Users/anujrawat/code/AnujWorkspace/ABC/SPEC.md, confidence medium)
- PRD: 1 (/Users/anujrawat/code/AnujWorkspace/ABC/PRODUCT.md, confidence low)
- DOC: 0
- UNKNOWN: 0

## Decisions locked
0. No ADRs. SPEC section 17 decisions log is preserved in constraints.md (unlocked).

## Requirements extracted (11)
REQ-platform-web, REQ-primary-users, REQ-gmail-inbox-layer, REQ-money-tracking, REQ-human-sends, REQ-multi-tenant-workspace-signin, REQ-credits-ui-conditional, REQ-tech-stack-nextjs, REQ-daily-rhythm-and-density, REQ-gmail-source-of-truth, REQ-brand-and-evidence. All from PRODUCT.md; acceptance criteria absent in source.

## Constraints (23 entries)
- api-contract: 1 (Jev API)
- schema: 1 (data model)
- nfr: 4 (tenant isolation/security, billing, cost/capacity, UI design system)
- protocol: 17 (status, phases, principles, Gmail sync, Jev rules, stack, onboarding, inbox workspace, triage/Desk, campaigns/money, follow-ups/hub, link monitoring, local dev, ABC chains, ABC canvas, other surfaces, decisions log)

Note: SPEC.md is a living document with a status log. SPEC section 21 (ABC canvas) overrides parts of sections 5, 6 and 20; plan against section 21. Phases 0-6 and the section 21 build are reported done; Phase 7 (public launch: credits + Stripe, External OAuth + CASA audit, self-serve onboarding) and the "Next, in order" list (visual check of section 21 pages, first local run, impeccable design run) are what remains.

## Context topics
0

## Conflicts
0 blockers, 0 competing variants, 6 auto-resolved/info. Detail: /Users/anujrawat/code/AnujWorkspace/ABC/.planning/INGEST-CONFLICTS.md

## Intel files
- /Users/anujrawat/code/AnujWorkspace/ABC/.planning/intel/decisions.md
- /Users/anujrawat/code/AnujWorkspace/ABC/.planning/intel/requirements.md
- /Users/anujrawat/code/AnujWorkspace/ABC/.planning/intel/constraints.md
- /Users/anujrawat/code/AnujWorkspace/ABC/.planning/intel/context.md
- Classifications: /Users/anujrawat/code/AnujWorkspace/ABC/.planning/intel/classifications/ (files carry placeholder hash names per classifier notes: PRODUCT-b7294af8.json, SPEC-184eb0ed.json)
