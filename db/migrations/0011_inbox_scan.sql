CREATE TYPE "public"."inbox_scan_state" AS ENUM('NOT_ASKED', 'PENDING', 'DONE', 'SKIPPED');--> statement-breakpoint
ALTER TABLE "inventory_sites" ALTER COLUMN "dr" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory_sites" ALTER COLUMN "traffic" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory_sites" ALTER COLUMN "region" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory_sites" ALTER COLUMN "raw_industry" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "inboxes" ADD COLUMN "scan_state" "inbox_scan_state" DEFAULT 'NOT_ASKED' NOT NULL;--> statement-breakpoint
ALTER TABLE "inboxes" ADD COLUMN "scan_page_token" text;