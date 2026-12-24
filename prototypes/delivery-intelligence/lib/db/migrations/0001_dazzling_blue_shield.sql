CREATE SCHEMA "raw";
--> statement-breakpoint
CREATE TYPE "core"."sync_mode" AS ENUM('seed', 'backfill', 'incremental', 'reconcile', 'import');--> statement-breakpoint
ALTER TYPE "core"."sync_status" ADD VALUE 'paused';--> statement-breakpoint
ALTER TYPE "core"."sync_status" ADD VALUE 'rejected';--> statement-breakpoint
CREATE TABLE "raw"."jira_changelog" (
	"history_id" bigint PRIMARY KEY NOT NULL,
	"issue_id" bigint NOT NULL,
	"author_account_id" text,
	"author_account_type" text,
	"created" timestamp with time zone NOT NULL,
	"items" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "raw"."jira_issue" (
	"jira_id" bigint PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"project_key" text NOT NULL,
	"issue_type" text NOT NULL,
	"updated" timestamp with time zone NOT NULL,
	"payload" jsonb NOT NULL,
	"payload_hash" text NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "raw"."jira_issue_link" (
	"link_id" bigint PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"inward_issue_id" bigint NOT NULL,
	"outward_issue_id" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "raw"."jira_sprint" (
	"sprint_id" bigint PRIMARY KEY NOT NULL,
	"board_id" bigint NOT NULL,
	"name" text NOT NULL,
	"state" text NOT NULL,
	"start" timestamp with time zone,
	"end" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "raw"."jira_user" (
	"account_id" text PRIMARY KEY NOT NULL,
	"display_name" text NOT NULL,
	"account_type" text NOT NULL,
	"active" boolean NOT NULL,
	"email" text
);
--> statement-breakpoint
CREATE TABLE "raw"."portfolio_import" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"extract_id" text NOT NULL,
	"file" text NOT NULL,
	"row_number" integer NOT NULL,
	"row" jsonb NOT NULL,
	"error" jsonb,
	"sync_run_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."investment_request_link" (
	"ir_id" text NOT NULL,
	"target_type" text NOT NULL,
	"target_ref" text NOT NULL,
	"source" "core"."row_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "investment_request_link_pk" PRIMARY KEY("ir_id","target_type","target_ref"),
	CONSTRAINT "investment_request_link_target_type_ck" CHECK ("core"."investment_request_link"."target_type" IN ('initiative', 'deliverable', 'node'))
);
--> statement-breakpoint
CREATE TABLE "core"."reported_status" (
	"target_type" text NOT NULL,
	"target_ref" text NOT NULL,
	"period_end" date NOT NULL,
	"rag" "core"."rag_status" NOT NULL,
	"commentary" text,
	"forecast_end" date,
	"reported_by_id" text,
	"reported_by_email" text NOT NULL,
	"reported_at" timestamp with time zone NOT NULL,
	"extract_id" text NOT NULL,
	CONSTRAINT "reported_status_pk" PRIMARY KEY("target_type","target_ref","period_end"),
	CONSTRAINT "reported_status_target_type_ck" CHECK ("core"."reported_status"."target_type" IN ('investment_request', 'initiative', 'deliverable', 'node')),
	CONSTRAINT "reported_status_commentary_ck" CHECK ("core"."reported_status"."rag" = 'green' OR length(btrim(coalesce("core"."reported_status"."commentary", ''))) > 0)
);
--> statement-breakpoint
CREATE TABLE "sync"."field_map" (
	"site" text NOT NULL,
	"logical_name" text NOT NULL,
	"field_id" text NOT NULL,
	"field_name" text NOT NULL,
	"resolved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "field_map_pk" PRIMARY KEY("site","logical_name")
);
--> statement-breakpoint
CREATE TABLE "sync"."status_map" (
	"site" text NOT NULL,
	"status_id" text NOT NULL,
	"status_name" text NOT NULL,
	"workflow" text NOT NULL,
	"maps_to" text NOT NULL,
	"resolved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "status_map_pk" PRIMARY KEY("site","workflow","status_id")
);
--> statement-breakpoint
CREATE TABLE "sync"."sync_cursor" (
	"project_key" text PRIMARY KEY NOT NULL,
	"last_updated" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "core"."acceptance_criterion" DROP CONSTRAINT "acceptance_criterion_position_uq";--> statement-breakpoint
ALTER TABLE "core"."agent_identity" DROP CONSTRAINT "agent_identity_position_uq";--> statement-breakpoint
ALTER TABLE "core"."deliverable" DROP CONSTRAINT "deliverable_ref_unique";--> statement-breakpoint
ALTER TABLE "core"."deliverable" DROP CONSTRAINT "deliverable_position_uq";--> statement-breakpoint
ALTER TABLE "core"."dependency" DROP CONSTRAINT "dependency_position_uq";--> statement-breakpoint
ALTER TABLE "core"."evidence" DROP CONSTRAINT "evidence_position_uq";--> statement-breakpoint
ALTER TABLE "core"."hub" DROP CONSTRAINT "hub_position_uq";--> statement-breakpoint
ALTER TABLE "core"."investment_request" DROP CONSTRAINT "investment_request_position_uq";--> statement-breakpoint
ALTER TABLE "core"."milestone" DROP CONSTRAINT "milestone_position_uq";--> statement-breakpoint
ALTER TABLE "core"."outcome" DROP CONSTRAINT "outcome_position_uq";--> statement-breakpoint
ALTER TABLE "core"."pdlc_run" DROP CONSTRAINT "pdlc_run_position_uq";--> statement-breakpoint
ALTER TABLE "core"."person" DROP CONSTRAINT "person_position_uq";--> statement-breakpoint
ALTER TABLE "core"."pm_node" DROP CONSTRAINT "pm_node_position_uq";--> statement-breakpoint
ALTER TABLE "core"."pod" DROP CONSTRAINT "pod_position_uq";--> statement-breakpoint
ALTER TABLE "core"."portfolio" DROP CONSTRAINT "portfolio_position_uq";--> statement-breakpoint
ALTER TABLE "core"."raid_item" DROP CONSTRAINT "raid_item_position_uq";--> statement-breakpoint
ALTER TABLE "core"."sprint" DROP CONSTRAINT "sprint_position_uq";--> statement-breakpoint
ALTER TABLE "core"."work_item" DROP CONSTRAINT "work_item_position_uq";--> statement-breakpoint
ALTER TABLE "core"."deliverable" ALTER COLUMN "summary" SET DEFAULT '';--> statement-breakpoint
ALTER TABLE "core"."deliverable" ALTER COLUMN "investment_request_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."deliverable" ALTER COLUMN "template" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."deliverable" ALTER COLUMN "reported_rag" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."deliverable" ALTER COLUMN "reported_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."deliverable" ALTER COLUMN "reported_commentary" SET DEFAULT '';--> statement-breakpoint
ALTER TABLE "core"."deliverable" ALTER COLUMN "risk_tier" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."deliverable" ALTER COLUMN "pod_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."deliverable" ALTER COLUMN "owner_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."deliverable" ALTER COLUMN "planned_start" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."deliverable" ALTER COLUMN "planned_end" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."dependency" ALTER COLUMN "need_by" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."investment_request" ALTER COLUMN "owner_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."investment_request" ALTER COLUMN "theme" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."outcome" ALTER COLUMN "due_date" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."outcome" ALTER COLUMN "acceptance_owner_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."pm_node" ALTER COLUMN "investment_request_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."pm_node" ALTER COLUMN "owner_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."pm_node" ALTER COLUMN "reported_rag" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."pm_node" ALTER COLUMN "reported_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."pm_node" ALTER COLUMN "planned_start" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."pm_node" ALTER COLUMN "planned_end" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."raid_item" ALTER COLUMN "severity" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "sync"."sync_run" ALTER COLUMN "snapshot_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "sync"."sync_run" ALTER COLUMN "finished_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "sync"."sync_run" ALTER COLUMN "record_count" SET DEFAULT 0;--> statement-breakpoint
ALTER TABLE "sync"."sync_run" ALTER COLUMN "position" SET DEFAULT 0;--> statement-breakpoint
ALTER TABLE "core"."agent_identity" ADD COLUMN "account_id" text;--> statement-breakpoint
ALTER TABLE "core"."person" ADD COLUMN "email" text;--> statement-breakpoint
ALTER TABLE "core"."pod" ADD COLUMN "jira_option" text;--> statement-breakpoint
ALTER TABLE "sync"."sync_run" ADD COLUMN "source" "core"."row_source" DEFAULT 'synthetic' NOT NULL;--> statement-breakpoint
ALTER TABLE "sync"."sync_run" ADD COLUMN "mode" "core"."sync_mode" DEFAULT 'seed' NOT NULL;--> statement-breakpoint
ALTER TABLE "sync"."sync_run" ADD COLUMN "started_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "sync"."sync_run" ADD COLUMN "counts" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "sync"."sync_run" ADD COLUMN "errors" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "sync"."sync_run" ADD COLUMN "findings" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "sync"."sync_run" ADD COLUMN "as_of" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sync"."sync_run" ADD COLUMN "extract_id" text;--> statement-breakpoint
ALTER TABLE "core"."investment_request_link" ADD CONSTRAINT "investment_request_link_ir_id_investment_request_id_fk" FOREIGN KEY ("ir_id") REFERENCES "core"."investment_request"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."reported_status" ADD CONSTRAINT "reported_status_reported_by_id_person_id_fk" FOREIGN KEY ("reported_by_id") REFERENCES "core"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "jira_changelog_issue_created_idx" ON "raw"."jira_changelog" USING btree ("issue_id","created");--> statement-breakpoint
CREATE INDEX "jira_issue_project_updated_idx" ON "raw"."jira_issue" USING btree ("project_key","updated");--> statement-breakpoint
CREATE INDEX "portfolio_import_rejected_idx" ON "raw"."portfolio_import" USING btree ("extract_id") WHERE "raw"."portfolio_import"."error" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "investment_request_link_target_uq" ON "core"."investment_request_link" USING btree ("target_type","target_ref") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "deliverable_ref_live_uq" ON "core"."deliverable" USING btree ("ref") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "sync_run_source_finished_idx" ON "sync"."sync_run" USING btree ("source","finished_at" DESC NULLS LAST) WHERE status = 'succeeded';--> statement-breakpoint
ALTER TABLE "core"."agent_identity" ADD CONSTRAINT "agent_identity_account_id_unique" UNIQUE("account_id");--> statement-breakpoint
ALTER TABLE "core"."person" ADD CONSTRAINT "person_email_unique" UNIQUE("email");--> statement-breakpoint
ALTER TABLE "core"."pod" ADD CONSTRAINT "pod_jira_option_unique" UNIQUE("jira_option");--> statement-breakpoint
ALTER TABLE "core"."person" ADD CONSTRAINT "person_email_lower_ck" CHECK ("core"."person"."email" IS NULL OR "core"."person"."email" = lower("core"."person"."email"));--> statement-breakpoint
ALTER TABLE "sync"."sync_run" ADD CONSTRAINT "sync_run_finished_ck" CHECK ("sync"."sync_run"."finished_at" IS NOT NULL OR "sync"."sync_run"."status" = 'running');
--> statement-breakpoint
-- Phase 1 rows: a seed run started when it finished, not when this migration ran.
UPDATE "sync"."sync_run" SET "started_at" = "finished_at";
