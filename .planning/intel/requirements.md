# Requirements (PRD intel)

Source PRD: /Users/anujrawat/code/AnujWorkspace/ABC/PRODUCT.md (classified PRD, confidence low; runner-up DOC). The source has no user stories or acceptance criteria, so every `acceptance` field is absent. Statements are taken from the source as written.

Note: /Users/anujrawat/code/AnujWorkspace/ABC/SPEC.md also contains product-behavior statements (onboarding, inbox workspace, campaigns, ABC canvas). Those are recorded in `constraints.md`, not here, because SPEC is not a PRD.

## REQ-platform-web
- source: /Users/anujrawat/code/AnujWorkspace/ABC/PRODUCT.md (Platform)
- description: Tren is a web product, used on desktop for hours a day.
- acceptance: (absent)
- scope: platform

## REQ-primary-users
- source: /Users/anujrawat/code/AnujWorkspace/ABC/PRODUCT.md (Users)
- description: Primary users are the internal outreach team of a link-building agency (Scalelinks is tenant #1). They triage partner email, prepare campaign requests, approve drafts, move placements through the pipeline and clear tasks. Managers use the same screens to check pipeline, profit and ledgers.
- acceptance: (absent)
- scope: users, outreach team, managers

## REQ-gmail-inbox-layer
- source: /Users/anujrawat/code/AnujWorkspace/ABC/PRODUCT.md (Product Purpose, Positioning, Operating Context)
- description: Tren organizes the Gmail inboxes where the agency does business. It syncs only threads with partner domains, lets Jev classify them, and lets Claude Haiku draft replies on request. It is a layer on the team's real inboxes, not a Gmail replacement and not a CRM. Gmail stays the source of truth; every send goes out from a real inbox, throttled.
- acceptance: (absent) Stated success measure: the team handles more partners and campaigns per day without losing track of who owes what.
- scope: Gmail inboxes, partner threads, Jev classification, Claude Haiku drafts

## REQ-money-tracking
- source: /Users/anujrawat/code/AnujWorkspace/ABC/PRODUCT.md (Product Purpose, Positioning, Principle 3)
- description: Tren tracks campaign price, partner cost, swaps, favours and profit, and knows link-exchange economics (swaps, favour ledgers, margin per link). Costs, margins and favours are shown, never hidden.
- acceptance: (absent)
- scope: campaign pipeline, favour ledger, swaps, margin per link

## REQ-human-sends
- source: /Users/anujrawat/code/AnujWorkspace/ABC/PRODUCT.md (Positioning, Capabilities and Constraints, Principle 2)
- description: AI never sends. A human approves every email, and the UI makes it obvious that the human is the one who sends.
- acceptance: (absent)
- scope: sending, drafts, approval

## REQ-multi-tenant-workspace-signin
- source: /Users/anujrawat/code/AnujWorkspace/ABC/PRODUCT.md (Capabilities and Constraints)
- description: Multi-tenant, one tenant per Google Workspace domain. Google Workspace sign-in only.
- acceptance: (absent)
- scope: multi-tenant, Google Workspace sign-in

## REQ-credits-ui-conditional
- source: /Users/anujrawat/code/AnujWorkspace/ABC/PRODUCT.md (Capabilities and Constraints)
- description: The credits/billing UI shows costs only when a tenant is in CREDITS mode.
- acceptance: (absent)
- scope: credits billing UI

## REQ-tech-stack-nextjs
- source: /Users/anujrawat/code/AnujWorkspace/ABC/PRODUCT.md (Capabilities and Constraints)
- description: Next.js App Router, server components and server actions; no client state library.
- acceptance: (absent)
- scope: front-end architecture

## REQ-daily-rhythm-and-density
- source: /Users/anujrawat/code/AnujWorkspace/ABC/PRODUCT.md (Operating Context, Principle 1)
- description: Daily rhythm is Needs reply, drafts review, campaign pipeline, task hub. The UI is data-dense (tables of domains with DR, traffic, region, niches; threads; placements; ledger entries) and optimizes for speed and scanability.
- acceptance: (absent)
- scope: UX, workflow, data density

## REQ-gmail-source-of-truth
- source: /Users/anujrawat/code/AnujWorkspace/ABC/PRODUCT.md (Principle 4)
- description: Gmail is the source of truth; Tren mirrors it and never contradicts it.
- acceptance: (absent)
- scope: Gmail sync

## REQ-brand-and-evidence
- source: /Users/anujrawat/code/AnujWorkspace/ABC/PRODUCT.md (Brand Commitments, Evidence on Hand)
- description: Name is Tren. No logo, colours or typefaces fixed (per PRODUCT.md; see INGEST-CONFLICTS.md INFO entry, SPEC section 19 fixes them). No customers, testimonials or metrics exist to show in the UI; none may be invented.
- acceptance: (absent)
- scope: brand, UI content
