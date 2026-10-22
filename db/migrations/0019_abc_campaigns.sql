ALTER TABLE "clients" ALTER COLUMN "niche" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "placements" ADD COLUMN "price_per_link" integer;--> statement-breakpoint
UPDATE "placements" p SET "price_per_link" = c."price_per_link" FROM "campaigns" c WHERE c."id" = p."campaign_id";--> statement-breakpoint
ALTER TABLE "campaigns" DROP COLUMN "links_target";--> statement-breakpoint
ALTER TABLE "campaigns" DROP COLUMN "price_per_link";--> statement-breakpoint
ALTER TABLE "campaigns" DROP COLUMN "min_margin_per_link";--> statement-breakpoint
ALTER TABLE "campaigns" DROP COLUMN "niche_relevance";
