ALTER TABLE "placements" ALTER COLUMN "campaign_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "placements" ALTER COLUMN "outreach_type" DROP NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "one_imported_link" ON "placements" USING btree ("tenant_id","live_url","backlink_url") WHERE "placements"."campaign_id" is null;