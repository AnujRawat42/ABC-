CREATE TYPE "public"."campaign_status" AS ENUM('OPEN', 'DONE');--> statement-breakpoint
CREATE TYPE "public"."deal_type" AS ENUM('CASH', 'SWAP', 'FAVOR');--> statement-breakpoint
CREATE TYPE "public"."outreach_type" AS ENUM('FAVOR_CALL_IN', 'SWAP_OFFER', 'CASH_OFFER');--> statement-breakpoint
CREATE TYPE "public"."placement_stage" AS ENUM('DRAFTED', 'REQUESTED', 'NEGOTIATING', 'AGREED', 'PENDING_PARTNER_PLACEMENT', 'PENDING_OUR_PLACEMENT', 'LIVE', 'DECLINED', 'NO_RESPONSE', 'LINK_LOST');--> statement-breakpoint
CREATE TABLE "campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"name" text NOT NULL,
	"links_target" integer NOT NULL,
	"price_per_link" integer NOT NULL,
	"min_margin_per_link" integer NOT NULL,
	"anchor_text" text NOT NULL,
	"backlink_url" text NOT NULL,
	"blog_url" text,
	"niche_relevance" jsonb NOT NULL,
	"status" "campaign_status" DEFAULT 'OPEN' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "campaigns_tenantId_id_unique" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "campaigns" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "clients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"website" text NOT NULL,
	"niche" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clients_tenantId_id_unique" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "clients" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "placement_offers" (
	"tenant_id" uuid NOT NULL,
	"placement_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	CONSTRAINT "placement_offers_placement_id_site_id_pk" PRIMARY KEY("placement_id","site_id")
);
--> statement-breakpoint
ALTER TABLE "placement_offers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "placements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"campaign_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"thread_id" uuid,
	"outreach_type" "outreach_type" NOT NULL,
	"stage" "placement_stage" DEFAULT 'DRAFTED' NOT NULL,
	"deal_type" "deal_type",
	"partner_cost" integer DEFAULT 0 NOT NULL,
	"swap_site_id" uuid,
	"swap_cost" integer DEFAULT 0 NOT NULL,
	"anchor_text" text NOT NULL,
	"backlink_url" text NOT NULL,
	"blog_url" text,
	"live_url" text,
	"labeled_stage" "placement_stage",
	"requested_at" timestamp with time zone,
	"live_at" timestamp with time zone,
	"partner_paid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "placements_campaignId_siteId_unique" UNIQUE("campaign_id","site_id"),
	CONSTRAINT "placements_tenantId_id_unique" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "placements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "drafts" ADD COLUMN "queued_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "favor_entries" ADD COLUMN "placement_id" uuid;--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_tenant_id_client_id_clients_tenant_id_id_fk" FOREIGN KEY ("tenant_id","client_id") REFERENCES "public"."clients"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clients" ADD CONSTRAINT "clients_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "placement_offers" ADD CONSTRAINT "placement_offers_tenant_id_placement_id_placements_tenant_id_id_fk" FOREIGN KEY ("tenant_id","placement_id") REFERENCES "public"."placements"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "placement_offers" ADD CONSTRAINT "placement_offers_tenant_id_site_id_inventory_sites_tenant_id_id_fk" FOREIGN KEY ("tenant_id","site_id") REFERENCES "public"."inventory_sites"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "placements" ADD CONSTRAINT "placements_tenant_id_campaign_id_campaigns_tenant_id_id_fk" FOREIGN KEY ("tenant_id","campaign_id") REFERENCES "public"."campaigns"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "placements" ADD CONSTRAINT "placements_tenant_id_site_id_inventory_sites_tenant_id_id_fk" FOREIGN KEY ("tenant_id","site_id") REFERENCES "public"."inventory_sites"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "placements" ADD CONSTRAINT "placements_tenant_id_thread_id_email_threads_tenant_id_id_fk" FOREIGN KEY ("tenant_id","thread_id") REFERENCES "public"."email_threads"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "placements" ADD CONSTRAINT "placements_tenant_id_swap_site_id_inventory_sites_tenant_id_id_fk" FOREIGN KEY ("tenant_id","swap_site_id") REFERENCES "public"."inventory_sites"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "placements_thread_id_index" ON "placements" USING btree ("thread_id");--> statement-breakpoint
ALTER TABLE "favor_entries" ADD CONSTRAINT "favor_entries_tenant_id_placement_id_placements_tenant_id_id_fk" FOREIGN KEY ("tenant_id","placement_id") REFERENCES "public"."placements"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "favor_entries" ADD CONSTRAINT "favor_entries_placementId_source_unique" UNIQUE("placement_id","source");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "campaigns" AS PERMISSIVE FOR ALL TO "tren_app" USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "clients" AS PERMISSIVE FOR ALL TO "tren_app" USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "placement_offers" AS PERMISSIVE FOR ALL TO "tren_app" USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "placements" AS PERMISSIVE FOR ALL TO "tren_app" USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);