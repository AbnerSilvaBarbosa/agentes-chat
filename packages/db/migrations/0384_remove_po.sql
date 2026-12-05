-- deploy-safe: the PO chat's table is read only by the PO routes this release removes; the previous version has nothing left to write there.
ALTER TABLE "po_card_proposals" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- deploy-safe: same table, the PO feature is gone (ADR 0312).
DROP TABLE "po_card_proposals" CASCADE;--> statement-breakpoint
-- deploy-safe: the constraint goes with the column below (ADR 0312).
ALTER TABLE "organization_settings" DROP CONSTRAINT "organization_settings_po_agent_id_agents_id_fk";
--> statement-breakpoint
-- deploy-safe: the constraint goes with the column below (ADR 0312).
ALTER TABLE "issues" DROP CONSTRAINT "issues_spec_page_id_wiki_pages_id_fk";
--> statement-breakpoint
-- deploy-safe: nothing reads the PO agent setting once the PO chat is gone (ADR 0312).
ALTER TABLE "organization_settings" DROP COLUMN "po_agent_id";--> statement-breakpoint
-- deploy-safe: the spec page link was written only by `attach_spec` and the spec runs, which this release removes (ADR 0312).
ALTER TABLE "issues" DROP COLUMN "spec_page_id";
--> statement-breakpoint
-- deploy-safe: only hides the conversations the removed PO chat kept (a DM key with a company part); the rows stay.
UPDATE "channels" SET "archived_at" = now() WHERE "kind" = 'dm' AND "archived_at" IS NULL AND coalesce("dm_key", '') LIKE '%|s:%';
