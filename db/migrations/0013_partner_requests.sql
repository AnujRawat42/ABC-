CREATE TYPE "public"."partner_request_stage" AS ENUM('ASKED', 'AGREED', 'PLACED', 'DECLINED');--> statement-breakpoint
ALTER TYPE "public"."task_type" ADD VALUE 'FAVOR_SUGGESTED';--> statement-breakpoint
CREATE TABLE "partner_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"thread_id" uuid,
	"stage" "partner_request_stage" DEFAULT 'ASKED' NOT NULL,
	"stage_changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partner_requests_tenantId_id_unique" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "partner_requests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "partner_requests" ADD CONSTRAINT "partner_requests_tenant_id_site_id_inventory_sites_tenant_id_id_fk" FOREIGN KEY ("tenant_id","site_id") REFERENCES "public"."inventory_sites"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_requests" ADD CONSTRAINT "partner_requests_tenant_id_thread_id_email_threads_tenant_id_id_fk" FOREIGN KEY ("tenant_id","thread_id") REFERENCES "public"."email_threads"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "one_open_request_per_thread" ON "partner_requests" USING btree ("thread_id") WHERE "partner_requests"."stage" in ('ASKED', 'AGREED');--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "partner_requests" AS PERMISSIVE FOR ALL TO "tren_app" USING ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = nullif(current_setting('app.tenant_id', true), '')::uuid);