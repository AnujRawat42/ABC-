import { sql } from "drizzle-orm";
import {
  customType,
  date,
  foreignKey,
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgPolicy,
  pgRole,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });
const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

export const appRole = pgRole("tren_app").existing();

const currentTenant = sql`nullif(current_setting('app.tenant_id', true), '')::uuid`;

// Every tenant-owned table gets this policy. test/tenant-isolation.spec.ts fails if one is missed.
const tenantIsolation = (column: "id" | "tenant_id" = "tenant_id") => {
  const check = sql`${sql.identifier(column)} = ${currentTenant}`;
  return pgPolicy("tenant_isolation", { for: "all", to: appRole, using: check, withCheck: check });
};

export const roleEnum = pgEnum("role", ["OWNER", "ADMIN", "MEMBER"]);
export const billingModeEnum = pgEnum("billing_mode", ["BYOK", "CREDITS"]);
export const syncStateEnum = pgEnum("sync_state", ["ACTIVE", "NEEDS_RESYNC", "AUTH_REVOKED", "PAUSED"]);
// Whole-inbox analysis offered after connecting: NOT_ASKED until the user answers.
export const inboxScanStateEnum = pgEnum("inbox_scan_state", ["NOT_ASKED", "PENDING", "DONE", "SKIPPED"]);
export const directionEnum = pgEnum("direction", ["INBOUND", "OUTBOUND"]);
export const siteStatusEnum = pgEnum("site_status", ["PROSPECT", "PARTNER", "COLD", "INACTIVE"]);
// How a partner works, read from its threads (§20.2). Only SELLS_ONLY / HYBRID with a fee can end a chain.
export const insertionPolicyEnum = pgEnum("insertion_policy", ["UNKNOWN", "SELLS_ONLY", "HYBRID", "SWAPS_ONLY"]);
export const policySourceEnum = pgEnum("policy_source", ["jev", "manual"]);
export const discoveryStateEnum = pgEnum("discovery_state", ["PENDING", "DONE"]);
export const contactSourceEnum = pgEnum("contact_source", ["THREAD", "MANUAL"]);
export const favorSourceEnum = pgEnum("favor_source", ["IMPORT", "GIVEN", "CALLED_IN", "SWAP_SETTLED", "ADJUSTMENT"]);
export const creditReasonEnum = pgEnum("credit_reason", ["PLAN_GRANT", "PURCHASE", "DRAFT", "MATCHMAKING", "LINK_CHECK", "REFUND", "ADJUSTMENT"]);
export const outreachTypeEnum = pgEnum("outreach_type", ["FAVOR_CALL_IN", "SWAP_OFFER", "CASH_OFFER"]);
export const dealTypeEnum = pgEnum("deal_type", ["CASH", "SWAP", "FAVOR"]);
export const placementStageEnum = pgEnum("placement_stage", [
  "DRAFTED",
  "REQUESTED",
  "NEGOTIATING",
  "AGREED",
  "PENDING_PARTNER_PLACEMENT",
  "PENDING_OUR_PLACEMENT",
  "LIVE",
  "DECLINED",
  "NO_RESPONSE",
  "LINK_LOST",
]);
export const campaignStatusEnum = pgEnum("campaign_status", ["OPEN", "DONE"]);
export const taskTypeEnum = pgEnum("task_type", [
  "FOLLOW_UP_ACQUISITION",
  "FOLLOW_UP_OPERATION",
  "MARGIN_BREACH",
  "SWAP_SETTLEMENT",
  "LOW_CONFIDENCE",
  "FAVOR_OWED",
  "LINK_LOST",
  "INBOX_DISCONNECTED",
  "FAVOR_SUGGESTED",
  "CHAIN_FOLLOW_UP",
  "CHAIN_STALLED",
  "CHAIN_PAYMENT",
  "CHAIN_GUIDELINES",
  "CHAIN_FEE",
  "CHAIN_DROP",
]);
export const chainNodeKindEnum = pgEnum("chain_node_kind", ["SWAP", "SELLER", "FAVOUR"]);
export const chainNodeStatusEnum = pgEnum("chain_node_status", ["ASKING", "OFFERED", "PICKED", "INVOICE", "PAID", "PLACING", "LIVE", "BROKEN"]);
// A partner asking for THEIR link on one of our sites.
export const partnerRequestStageEnum = pgEnum("partner_request_stage", ["ASKED", "AGREED", "PLACED", "DECLINED"]);
export const linkCheckResultEnum = pgEnum("link_check_result", ["OK", "MISSING", "NOFOLLOW", "PAGE_DOWN", "BLOCKED"]);
export const taskStatusEnum = pgEnum("task_status", ["OPEN", "CLAIMED", "RESOLVED", "DISMISSED"]);

export const tenants = pgTable(
  "tenants",
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    googleDomain: text().notNull().unique(),
    billingMode: billingModeEnum().notNull().default("BYOK"),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  () => [tenantIsolation("id")],
);

export const users = pgTable(
  "users",
  {
    id: uuid().primaryKey().defaultRandom(),
    email: text().notNull().unique(),
    name: text().notNull(),
  },
  (t) => [
    pgPolicy("same_tenant_users", {
      for: "select",
      to: appRole,
      using: sql`exists (select 1 from memberships m where m.user_id = ${t.id} and m.tenant_id = ${currentTenant})`,
    }),
  ],
);

export const memberships = pgTable(
  "memberships",
  {
    tenantId: uuid().notNull().references(() => tenants.id),
    userId: uuid().notNull().references(() => users.id),
    role: roleEnum().notNull().default("MEMBER"),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.userId] }), tenantIsolation()],
);

export const inboxes = pgTable(
  "inboxes",
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid().notNull().references(() => tenants.id),
    // Globally unique: Gmail Pub/Sub notifications identify the inbox by address only.
    emailAddress: text().notNull().unique(),
    refreshTokenEnc: bytea().notNull(),
    historyId: text(),
    watchExpiresAt: timestamp({ withTimezone: true }),
    syncState: syncStateEnum().notNull().default("ACTIVE"),
    lastSyncedAt: timestamp({ withTimezone: true }),
    scanState: inboxScanStateEnum().notNull().default("NOT_ASKED"),
    scanPageToken: text(), // Gmail page to resume the scan from
  },
  (t) => [unique().on(t.tenantId, t.id), tenantIsolation()],
);

// Child tables reference parents by (tenant_id, id), so the database itself refuses cross-tenant links.
export const emailThreads = pgTable(
  "email_threads",
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid().notNull(),
    inboxId: uuid().notNull(),
    gmailThreadId: text().notNull(),
    subject: text().notNull(),
    lastMessageAt: timestamp({ withTimezone: true }).notNull(),
    // false = user marked "not in use"; sync stops storing its messages.
    tracked: boolean().notNull().default(true),
    // Set when a new inbound message lands; cleared once Jev has evaluated the thread.
    triagePending: boolean().notNull().default(false),
    needsReply: boolean().notNull().default(false),
    jevIntent: text(),
    jevConfidence: real(),
    jevAnswers: jsonb(),
    jevModel: text(),
    jevEvaluatedAt: timestamp({ withTimezone: true }),
    // First time Jev read that the partner agreed to work with us; never cleared, so a later question doesn't un-confirm them.
    partnerConfirmedAt: timestamp({ withTimezone: true }),
    // Bulk "create drafts" queue, worked by /api/cron/drafts.
    draftRequested: boolean().notNull().default(false),
  },
  (t) => [
    unique().on(t.inboxId, t.gmailThreadId),
    unique().on(t.tenantId, t.id),
    foreignKey({ columns: [t.tenantId, t.inboxId], foreignColumns: [inboxes.tenantId, inboxes.id] }),
    tenantIsolation(),
  ],
);

export const emailMessages = pgTable(
  "email_messages",
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid().notNull(),
    threadId: uuid().notNull(),
    gmailMessageId: text().notNull(),
    direction: directionEnum().notNull(),
    fromEmail: text().notNull(),
    toEmails: text().array().notNull(),
    subject: text().notNull(),
    sentAt: timestamp({ withTimezone: true }).notNull(),
    bodyText: text().notNull(),
    bodyHtml: text(),
    // RFC 822 Message-ID, needed for In-Reply-To/References when replying.
    rfcMessageId: text(),
    // Set when sent from Tren; null = inbound, or sent from native Gmail.
    sentByUserId: uuid().references(() => users.id),
    search: tsvector().generatedAlwaysAs(
      sql`to_tsvector('simple', subject || ' ' || from_email || ' ' || body_text)`,
    ),
  },
  (t) => [
    unique().on(t.threadId, t.gmailMessageId),
    foreignKey({ columns: [t.tenantId, t.threadId], foreignColumns: [emailThreads.tenantId, emailThreads.id] }),
    index().using("gin", t.search),
    tenantIsolation(),
  ],
);

export const inventorySites = pgTable(
  "inventory_sites",
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid().notNull().references(() => tenants.id),
    domain: text().notNull(),
    // Null = found in an inbox scan; the inventory sheet fills them in.
    dr: integer(),
    da: integer(),
    traffic: integer(),
    region: text(),
    rawIndustry: text(),
    niches: text().array().notNull().default(sql`'{}'`),
    nicheNeedsReview: boolean().notNull().default(false),
    status: siteStatusEnum().notNull().default("PARTNER"),
    notes: text(),
    discoveryState: discoveryStateEnum().notNull().default("PENDING"),
    threadNeedsReview: boolean().notNull().default(false),
    insertionPolicy: insertionPolicyEnum().notNull().default("UNKNOWN"),
    insertionFee: integer(), // USD they charge us for a paid insertion
    policySource: policySourceEnum(), // manual = a person set it; triage never overwrites
    policyThreadId: uuid(), // the thread the reading came from
    policyNeedsReview: boolean().notNull().default(false),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique().on(t.tenantId, t.domain),
    unique().on(t.tenantId, t.id),
    foreignKey({ columns: [t.tenantId, t.policyThreadId], foreignColumns: [emailThreads.tenantId, emailThreads.id] }),
    tenantIsolation(),
  ],
);

// Every Gmail thread found for a domain, across all inboxes. Exactly one may be primary per domain.
export const siteThreads = pgTable(
  "site_threads",
  {
    tenantId: uuid().notNull(),
    siteId: uuid().notNull(),
    threadId: uuid().notNull(),
    isPrimary: boolean().notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.siteId, t.threadId] }),
    uniqueIndex("one_primary_thread_per_site").on(t.siteId).where(sql`${t.isPrimary}`),
    foreignKey({ columns: [t.tenantId, t.siteId], foreignColumns: [inventorySites.tenantId, inventorySites.id] }),
    foreignKey({ columns: [t.tenantId, t.threadId], foreignColumns: [emailThreads.tenantId, emailThreads.id] }),
    tenantIsolation(),
  ],
);

export const siteContacts = pgTable(
  "site_contacts",
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid().notNull(),
    siteId: uuid().notNull(),
    email: text().notNull(),
    source: contactSourceEnum().notNull(),
  },
  (t) => [
    unique().on(t.siteId, t.email),
    foreignKey({ columns: [t.tenantId, t.siteId], foreignColumns: [inventorySites.tenantId, inventorySites.id] }),
    tenantIsolation(),
  ],
);

export const clients = pgTable(
  "clients",
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid().notNull().references(() => tenants.id),
    name: text().notNull(),
    website: text().notNull(),
    niche: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.tenantId, t.id), tenantIsolation()],
);

export const campaigns = pgTable(
  "campaigns",
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid().notNull(),
    clientId: uuid().notNull(),
    name: text().notNull(),
    anchorText: text(), // legacy campaign-wide link; since §21 the link is set per placement on the canvas
    backlinkUrl: text(),
    blogUrl: text(),
    status: campaignStatusEnum().notNull().default("OPEN"),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    foreignKey({ columns: [t.tenantId, t.clientId], foreignColumns: [clients.tenantId, clients.id] }),
    tenantIsolation(),
  ],
);

// One partner domain inside one campaign, or (campaign null) a live link imported from the agency's backlinks sheet.
export const placements = pgTable(
  "placements",
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid().notNull(),
    campaignId: uuid(),
    siteId: uuid().notNull(), // partner B
    threadId: uuid(), // B's primary thread at the time of the request
    outreachType: outreachTypeEnum(), // legacy one-hop campaigns only; null since the ABC canvas (§21)
    pricePerLink: integer(), // USD the client pays for this link (per B); null for sheet imports
    stage: placementStageEnum().notNull().default("DRAFTED"),
    dealType: dealTypeEnum(),
    partnerCost: integer().notNull().default(0), // USD we pay B
    swapSiteId: uuid(), // our domain C where B's link goes
    swapCost: integer().notNull().default(0), // USD paid to C (0 when C's favour is spent)
    anchorText: text(), // null until filled in on the canvas
    backlinkUrl: text(),
    changedFromUrl: text(), // sheet target replaced by the link actually found on the page
    blogUrl: text(),
    liveUrl: text(),
    labeledStage: placementStageEnum(), // last stage mirrored to a Gmail label
    stageChangedAt: timestamp({ withTimezone: true }).notNull().defaultNow(), // drives follow-up reminders
    requestedAt: timestamp({ withTimezone: true }),
    liveAt: timestamp({ withTimezone: true }),
    partnerPaidAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique().on(t.campaignId, t.siteId),
    unique().on(t.tenantId, t.id),
    uniqueIndex("one_imported_link").on(t.tenantId, t.liveUrl, t.backlinkUrl).where(sql`${t.campaignId} is null`),
    foreignKey({ columns: [t.tenantId, t.campaignId], foreignColumns: [campaigns.tenantId, campaigns.id] }),
    foreignKey({ columns: [t.tenantId, t.siteId], foreignColumns: [inventorySites.tenantId, inventorySites.id] }),
    foreignKey({ columns: [t.tenantId, t.threadId], foreignColumns: [emailThreads.tenantId, emailThreads.id] }),
    foreignKey({ columns: [t.tenantId, t.swapSiteId], foreignColumns: [inventorySites.tenantId, inventorySites.id] }),
    index().on(t.threadId),
    tenantIsolation(),
  ],
);

// Partner B asked us to place their link. Opened by triage, moved on by a human; placing it free gives B a favour (+1).
export const partnerRequests = pgTable(
  "partner_requests",
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid().notNull(),
    siteId: uuid().notNull(), // partner B
    threadId: uuid(),
    stage: partnerRequestStageEnum().notNull().default("ASKED"),
    stageChangedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    // One open request per thread, so re-triage doesn't open it twice.
    uniqueIndex("one_open_request_per_thread").on(t.threadId).where(sql`${t.stage} in ('ASKED', 'AGREED')`),
    foreignKey({ columns: [t.tenantId, t.siteId], foreignColumns: [inventorySites.tenantId, inventorySites.id] }),
    foreignKey({ columns: [t.tenantId, t.threadId], foreignColumns: [emailThreads.tenantId, emailThreads.id] }),
    tenantIsolation(),
  ],
);

// ABC chain (§20): each node is a partner that places its parent's link; the root (B, parent null) places the client's.
export const chainNodes = pgTable(
  "chain_nodes",
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid().notNull(),
    placementId: uuid().notNull(), // the goal: client link on B
    parentId: uuid(),
    siteId: uuid().notNull(),
    threadId: uuid(), // the site's primary thread when the node was added
    kind: chainNodeKindEnum().notNull(),
    status: chainNodeStatusEnum().notNull(),
    fee: integer(), // USD, sellers only
    requestUrl: text(), // the URL this node wants linked on the site it picked
    requestAnchor: text(),
    liveUrl: text(), // where this node placed its parent's link
    followUps: integer().notNull().default(0),
    statusChangedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp({ withTimezone: true }).notNull().default(sql`clock_timestamp()`), // distinct within one transaction: orders the chain
  },
  (t) => [
    unique().on(t.tenantId, t.id),
    foreignKey({ columns: [t.tenantId, t.placementId], foreignColumns: [placements.tenantId, placements.id] }),
    foreignKey({ columns: [t.tenantId, t.parentId], foreignColumns: [t.tenantId, t.id] }),
    foreignKey({ columns: [t.tenantId, t.siteId], foreignColumns: [inventorySites.tenantId, inventorySites.id] }),
    foreignKey({ columns: [t.tenantId, t.threadId], foreignColumns: [emailThreads.tenantId, emailThreads.id] }),
    index().on(t.placementId),
    index().on(t.threadId),
    tenantIsolation(),
  ],
);

// Sites offered to a node; picked = the node chose it. Picked but not pursued = fallbacks.
export const chainOptions = pgTable(
  "chain_options",
  {
    tenantId: uuid().notNull(),
    nodeId: uuid().notNull(),
    siteId: uuid().notNull(),
    picked: boolean().notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.nodeId, t.siteId] }),
    foreignKey({ columns: [t.tenantId, t.nodeId], foreignColumns: [chainNodes.tenantId, chainNodes.id] }),
    foreignKey({ columns: [t.tenantId, t.siteId], foreignColumns: [inventorySites.tenantId, inventorySites.id] }),
    tenantIsolation(),
  ],
);

// Timeline of every chain decision: by a person (byUserId) or an agent (agent).
export const chainEvents = pgTable(
  "chain_events",
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid().notNull(),
    placementId: uuid().notNull(),
    nodeId: uuid(),
    byUserId: uuid().references(() => users.id),
    agent: text(),
    text: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().default(sql`clock_timestamp()`), // distinct within one transaction: orders the chain
  },
  (t) => [
    foreignKey({ columns: [t.tenantId, t.placementId], foreignColumns: [placements.tenantId, placements.id] }),
    foreignKey({ columns: [t.tenantId, t.nodeId], foreignColumns: [chainNodes.tenantId, chainNodes.id] }),
    index().on(t.placementId, t.createdAt),
    tenantIsolation(),
  ],
);

// The 5-8 of our domains offered to a partner in a swap.
export const placementOffers = pgTable(
  "placement_offers",
  {
    tenantId: uuid().notNull(),
    placementId: uuid().notNull(),
    siteId: uuid().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.placementId, t.siteId] }),
    foreignKey({ columns: [t.tenantId, t.placementId], foreignColumns: [placements.tenantId, placements.id] }),
    foreignKey({ columns: [t.tenantId, t.siteId], foreignColumns: [inventorySites.tenantId, inventorySites.id] }),
    tenantIsolation(),
  ],
);

// Append-only (UPDATE/DELETE revoked for the app role). +1 = partner owes us, -1 = favor used / we owe them.
export const favorEntries = pgTable(
  "favor_entries",
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid().notNull(),
    siteId: uuid().notNull(),
    delta: integer().notNull(),
    source: favorSourceEnum().notNull(),
    placementId: uuid(),
    note: text(),
    createdById: uuid().references(() => users.id),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId, t.siteId], foreignColumns: [inventorySites.tenantId, inventorySites.id] }),
    foreignKey({ columns: [t.tenantId, t.placementId], foreignColumns: [placements.tenantId, placements.id] }),
    // A placement settles each kind of favour at most once.
    unique().on(t.placementId, t.source),
    index().on(t.siteId),
    tenantIsolation(),
  ],
);

export const drafts = pgTable(
  "drafts",
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid().notNull(),
    threadId: uuid().notNull(),
    body: text().notNull(),
    model: text().notNull(),
    createdById: uuid().references(() => users.id), // null = bulk request
    queuedAt: timestamp({ withTimezone: true }), // approved for the throttled send queue
    queuedById: uuid().references(() => users.id), // the approver; the queued send is attributed to them
    sentAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId, t.threadId], foreignColumns: [emailThreads.tenantId, emailThreads.id] }),
    index().on(t.threadId),
    tenantIsolation(),
  ],
);

// Append-only (UPDATE/DELETE revoked for the app role). Balance = sum(delta). A refund points at the charge it reverses.
export const creditEntries = pgTable(
  "credit_entries",
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid().notNull().references(() => tenants.id),
    delta: integer().notNull(),
    reason: creditReasonEnum().notNull(),
    refEntryId: uuid(),
    userId: uuid().references(() => users.id),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.refEntryId], foreignColumns: [t.id] }),
    unique().on(t.refEntryId), // a charge can be refunded once
    index().on(t.tenantId),
    tenantIsolation(),
  ],
);

// Intervention hub. dedupeKey makes raising a task idempotent: crons and triage can raise the same task repeatedly.
export const tasks = pgTable(
  "tasks",
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid().notNull().references(() => tenants.id),
    type: taskTypeEnum().notNull(),
    status: taskStatusEnum().notNull().default("OPEN"),
    dedupeKey: text().notNull(),
    threadId: uuid(),
    placementId: uuid(),
    siteId: uuid(),
    inboxId: uuid(),
    payload: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    claimedById: uuid().references(() => users.id),
    claimedAt: timestamp({ withTimezone: true }),
    resolvedById: uuid().references(() => users.id),
    resolvedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique().on(t.tenantId, t.dedupeKey),
    foreignKey({ columns: [t.tenantId, t.threadId], foreignColumns: [emailThreads.tenantId, emailThreads.id] }),
    foreignKey({ columns: [t.tenantId, t.placementId], foreignColumns: [placements.tenantId, placements.id] }),
    foreignKey({ columns: [t.tenantId, t.siteId], foreignColumns: [inventorySites.tenantId, inventorySites.id] }),
    foreignKey({ columns: [t.tenantId, t.inboxId], foreignColumns: [inboxes.tenantId, inboxes.id] }),
    index().on(t.tenantId, t.status),
    tenantIsolation(),
  ],
);

// Daily HTTP check of every LIVE placement.
export const linkChecks = pgTable(
  "link_checks",
  {
    id: uuid().primaryKey().defaultRandom(),
    tenantId: uuid().notNull().references(() => tenants.id),
    placementId: uuid().notNull(),
    checkedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    httpStatus: integer(),
    rel: text(),
    robots: text(), // meta robots + X-Robots-Tag
    result: linkCheckResultEnum().notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId, t.placementId], foreignColumns: [placements.tenantId, placements.id] }),
    index().on(t.placementId, t.checkedAt),
    tenantIsolation(),
  ],
);

// Links the team reports as gone live each day, typed in on the Desk; the month chart reads it.
export const dailyOperations = pgTable(
  "daily_operations",
  {
    tenantId: uuid().notNull().references(() => tenants.id),
    day: date().notNull(),
    linksLive: integer().notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.day] }), tenantIsolation()],
);
