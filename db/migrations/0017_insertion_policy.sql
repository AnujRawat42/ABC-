CREATE TYPE "public"."insertion_policy" AS ENUM('UNKNOWN', 'SELLS_ONLY', 'HYBRID', 'SWAPS_ONLY');--> statement-breakpoint
CREATE TYPE "public"."policy_source" AS ENUM('jev', 'manual');--> statement-breakpoint
ALTER TABLE "inventory_sites" ADD COLUMN "insertion_policy" "insertion_policy" DEFAULT 'UNKNOWN' NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory_sites" ADD COLUMN "insertion_fee" integer;--> statement-breakpoint
ALTER TABLE "inventory_sites" ADD COLUMN "policy_source" "policy_source";--> statement-breakpoint
ALTER TABLE "inventory_sites" ADD COLUMN "policy_thread_id" uuid;--> statement-breakpoint
ALTER TABLE "inventory_sites" ADD COLUMN "policy_needs_review" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory_sites" ADD CONSTRAINT "inventory_sites_tenant_id_policy_thread_id_email_threads_tenant_id_id_fk" FOREIGN KEY ("tenant_id","policy_thread_id") REFERENCES "public"."email_threads"("tenant_id","id") ON DELETE no action ON UPDATE no action;