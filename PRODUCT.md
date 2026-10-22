# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
The internal outreach team of a link-building agency (Scalelinks is tenant #1). They work Tren on desktop for hours a day: triaging partner email, preparing campaign requests, approving drafts, moving placements through the pipeline and clearing tasks. Managers use the same screens to check pipeline, profit and ledgers.

## Product Purpose
Tren organizes the Gmail inboxes where the agency does business. It syncs only threads with partner domains, lets Jev classify them, lets Claude Haiku draft replies on request, and tracks the money: campaign price, partner cost, swaps, favours and profit. Success is the team handling more partners and campaigns per day without losing track of who owes what.

## Positioning
Not a Gmail replacement and not a CRM: a layer on the team's real inboxes that knows link-exchange economics (swaps, favour ledgers, margin per link) and never sends email without a human.

## Operating Context
- Gmail stays the source of truth; every send goes out from a real inbox, throttled.
- Daily rhythm: Needs reply → drafts review → campaign pipeline → task hub.
- Data-dense: tables of domains (DR, traffic, region, niches), threads, placements, ledger entries.

## Capabilities and Constraints
- Next.js App Router, server components and server actions; no client state library.
- Multi-tenant (one tenant per Google Workspace domain); Google Workspace sign-in only.
- AI never sends; a human approves every email.
- Credits/billing UI shows costs only when a tenant is in CREDITS mode.

## Brand Commitments
Name: Tren. No logo, colours or typefaces fixed yet.

## Evidence on Hand
No customers, testimonials or metrics to show in the UI; do not invent any.

## Product Principles
1. Speed and scanability for people who live in the tool all day.
2. The human is always the one who sends; the UI makes that obvious.
3. Money is explicit: costs, margins and favours are shown, never hidden.
4. Gmail is the source of truth; Tren mirrors it, never contradicts it.
