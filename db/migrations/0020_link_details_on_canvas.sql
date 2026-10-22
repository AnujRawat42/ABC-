ALTER TABLE "campaigns" ALTER COLUMN "anchor_text" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "campaigns" ALTER COLUMN "backlink_url" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "placements" ALTER COLUMN "anchor_text" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "placements" ALTER COLUMN "backlink_url" DROP NOT NULL;