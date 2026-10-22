CREATE TYPE "public"."contact_source" AS ENUM('THREAD', 'MANUAL');--> statement-breakpoint
CREATE TYPE "public"."discovery_state" AS ENUM('PENDING', 'DONE');--> statement-breakpoint
CREATE TYPE "public"."favor_source" AS ENUM('IMPORT', 'GIVEN', 'CALLED_IN', 'SWAP_SETTLED', 'ADJUSTMENT');--> statement-breakpoint
CREATE TYPE "public"."site_status" AS ENUM('PROSPECT', 'PARTNER', 'COLD', 'INACTIVE');--> statement-breakpoint
CREATE TABLE "favor_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"delta" integer NOT NULL,
	"source" "favor_source" NOT NULL,
	"note" text,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "favor_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "inventory_sites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"domain" text NOT NULL,
	"dr" integer NOT NULL,
	"da" integer,
	"traffic" integer NOT NULL,
	"region" text NOT NULL,
	"raw_industry" text NOT NULL,
	"niches" text[] DEFAULT '{}' NOT NULL,
	"niche_needs_review" boolean DEFAULT false NOT NULL,
	"status" "site_status" DEFAULT 'PARTNER' NOT NULL,
	"notes" text,
	"discovery_state" "discovery_state" DEFAULT 'PENDING' NOT NULL,
	"thread_needs_review" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_sites_tenantId_domain_unique" UNIQUE("tenant_id","domain"),
	CONSTRAINT "inventory_sites_tenantId_id_unique" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "inventory_sites" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "site_contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"email" text NOT NULL,
	"source" "contact_source" NOT NULL,
	CONSTRAINT "site_contacts_siteId_email_unique" UNIQUE("site_id","email")
);
--> statement-breakpoint
ALTER TABLE "site_contacts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "site_threads" (
	"tenant_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	CONSTRAINT "site_threads_site_id_thread_id_pk" PRIMARY KEY("site_id","thread_id")
);
--> statement-breakpoint
ALTER TABLE "site_threads" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "email_threads" ADD COLUMN "tracked" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "favor_entries" ADD CONSTRAINT "favor_entries_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "favor_entries" ADD CONSTRAINT "favor_entries_tenant_id_site_id_inventory_sites_tenant_id_id_fk" FOREIGN KEY ("tenant_id","site_id") REFERENCES "public"."inventory_sites"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_sites" ADD CONSTRAINT "inventory_sites_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_contacts" ADD CONSTRAINT "site_contacts_tenant_id_site_id_inventory_sites_tenant_id_id_fk" FOREIGN KEY ("tenant_id","site_id") REFERENCES "public"."inventory_sites"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_threads" ADD CONSTRAINT "site_threads_tenant_id_site_id_inventory_sites_tenant_id_id_fk" FOREIGN KEY ("tenant_id","site_id") REFERENCES "public"."inventory_sites"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_threads" ADD CONSTRAINT "site_threads_tenant_id_thread_id_email_threads_tenant_id_id_fk" FOREIGN KEY ("tenant_id","thread_id") REFERENCES "public"."email_threads"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "favor_entries_site_id_index" ON "favor_entries" USING btree ("site_id");--> statement-breakpoint
CREATE UNIQUE INDEX "one_primary_thread_per_site" ON "site_threads" USING btree ("site_id") WHERE "site_threads"."is_primary";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "favor_entries" AS PERMISSIVE FOR ALL TO "tren_app" USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "inventory_sites" AS PERMISSIVE FOR ALL TO "tren_app" USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "site_contacts" AS PERMISSIVE FOR ALL TO "tren_app" USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "site_threads" AS PERMISSIVE FOR ALL TO "tren_app" USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);