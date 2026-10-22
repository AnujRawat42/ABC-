CREATE TYPE "public"."chain_node_kind" AS ENUM('SWAP', 'SELLER', 'FAVOUR');--> statement-breakpoint
CREATE TYPE "public"."chain_node_status" AS ENUM('ASKING', 'OFFERED', 'PICKED', 'INVOICE', 'PAID', 'PLACING', 'LIVE', 'BROKEN');--> statement-breakpoint
ALTER TYPE "public"."task_type" ADD VALUE 'CHAIN_FOLLOW_UP';--> statement-breakpoint
ALTER TYPE "public"."task_type" ADD VALUE 'CHAIN_STALLED';--> statement-breakpoint
ALTER TYPE "public"."task_type" ADD VALUE 'CHAIN_PAYMENT';--> statement-breakpoint
ALTER TYPE "public"."task_type" ADD VALUE 'CHAIN_GUIDELINES';--> statement-breakpoint
ALTER TYPE "public"."task_type" ADD VALUE 'CHAIN_FEE';--> statement-breakpoint
ALTER TYPE "public"."task_type" ADD VALUE 'CHAIN_DROP';--> statement-breakpoint
CREATE TABLE "chain_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"placement_id" uuid NOT NULL,
	"node_id" uuid,
	"by_user_id" uuid,
	"agent" text,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "chain_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "chain_nodes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"placement_id" uuid NOT NULL,
	"parent_id" uuid,
	"site_id" uuid NOT NULL,
	"thread_id" uuid,
	"kind" "chain_node_kind" NOT NULL,
	"status" "chain_node_status" NOT NULL,
	"fee" integer,
	"request_url" text,
	"request_anchor" text,
	"live_url" text,
	"follow_ups" integer DEFAULT 0 NOT NULL,
	"status_changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "chain_nodes_tenantId_id_unique" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "chain_nodes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "chain_options" (
	"tenant_id" uuid NOT NULL,
	"node_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"picked" boolean DEFAULT false NOT NULL,
	CONSTRAINT "chain_options_node_id_site_id_pk" PRIMARY KEY("node_id","site_id")
);
--> statement-breakpoint
ALTER TABLE "chain_options" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "chain_events" ADD CONSTRAINT "chain_events_by_user_id_users_id_fk" FOREIGN KEY ("by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chain_events" ADD CONSTRAINT "chain_events_tenant_id_placement_id_placements_tenant_id_id_fk" FOREIGN KEY ("tenant_id","placement_id") REFERENCES "public"."placements"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chain_events" ADD CONSTRAINT "chain_events_tenant_id_node_id_chain_nodes_tenant_id_id_fk" FOREIGN KEY ("tenant_id","node_id") REFERENCES "public"."chain_nodes"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chain_nodes" ADD CONSTRAINT "chain_nodes_tenant_id_placement_id_placements_tenant_id_id_fk" FOREIGN KEY ("tenant_id","placement_id") REFERENCES "public"."placements"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chain_nodes" ADD CONSTRAINT "chain_nodes_tenant_id_parent_id_chain_nodes_tenant_id_id_fk" FOREIGN KEY ("tenant_id","parent_id") REFERENCES "public"."chain_nodes"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chain_nodes" ADD CONSTRAINT "chain_nodes_tenant_id_site_id_inventory_sites_tenant_id_id_fk" FOREIGN KEY ("tenant_id","site_id") REFERENCES "public"."inventory_sites"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chain_nodes" ADD CONSTRAINT "chain_nodes_tenant_id_thread_id_email_threads_tenant_id_id_fk" FOREIGN KEY ("tenant_id","thread_id") REFERENCES "public"."email_threads"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chain_options" ADD CONSTRAINT "chain_options_tenant_id_node_id_chain_nodes_tenant_id_id_fk" FOREIGN KEY ("tenant_id","node_id") REFERENCES "public"."chain_nodes"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chain_options" ADD CONSTRAINT "chain_options_tenant_id_site_id_inventory_sites_tenant_id_id_fk" FOREIGN KEY ("tenant_id","site_id") REFERENCES "public"."inventory_sites"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chain_events_placement_id_created_at_index" ON "chain_events" USING btree ("placement_id","created_at");--> statement-breakpoint
CREATE INDEX "chain_nodes_placement_id_index" ON "chain_nodes" USING btree ("placement_id");--> statement-breakpoint
CREATE INDEX "chain_nodes_thread_id_index" ON "chain_nodes" USING btree ("thread_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "chain_events" AS PERMISSIVE FOR ALL TO "tren_app" USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "chain_nodes" AS PERMISSIVE FOR ALL TO "tren_app" USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "chain_options" AS PERMISSIVE FOR ALL TO "tren_app" USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);