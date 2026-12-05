-- deploy-safe: additive; the previous version never reads these.
CREATE TYPE "public"."issue_type" AS ENUM('feature', 'bug', 'optimization');--> statement-breakpoint
ALTER TABLE "issue_columns" ADD COLUMN "needs_design" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "issues" ADD COLUMN "type" "issue_type";--> statement-breakpoint
ALTER TABLE "issues" ADD COLUMN "has_screen" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "issues" ADD COLUMN "design_url" text;--> statement-breakpoint
ALTER TABLE "issues" ADD COLUMN "design_approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "issues" ADD COLUMN "design_approved_by" text;--> statement-breakpoint
ALTER TABLE "issues" ADD COLUMN "doc_page_id" uuid;
