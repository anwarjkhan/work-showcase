CREATE SCHEMA "app";
--> statement-breakpoint
CREATE SCHEMA "core";
--> statement-breakpoint
CREATE SCHEMA "raw";
--> statement-breakpoint
CREATE SCHEMA "sync";
--> statement-breakpoint
CREATE TYPE "core"."activity_risk" AS ENUM('low', 'moderate', 'high');--> statement-breakpoint
CREATE TYPE "core"."actor_kind" AS ENUM('human', 'agent', 'system');--> statement-breakpoint
CREATE TYPE "core"."agent_id" AS ENUM('requirements-structuring', 'outcome-mapping', 'control-evidence-check', 'release-readiness', 'raid-quality', 'dependency-discovery', 'portfolio-reconciliation', 'status-reporting', 'executive-briefing');--> statement-breakpoint
CREATE TYPE "app"."agent_run_status" AS ENUM('queued', 'running', 'completed', 'failed');--> statement-breakpoint
CREATE TYPE "app"."agent_step_kind" AS ENUM('read', 'compute', 'check', 'propose', 'draft', 'note', 'blocked');--> statement-breakpoint
CREATE TYPE "app"."agent_step_status" AS ENUM('pending', 'running', 'done', 'skipped');--> statement-breakpoint
CREATE TYPE "app"."approval_decision" AS ENUM('approved', 'rejected');--> statement-breakpoint
CREATE TYPE "core"."assignee_type" AS ENUM('human', 'agent');--> statement-breakpoint
CREATE TYPE "app"."audit_action" AS ENUM('agent-run.started', 'agent-run.completed', 'agent-run.failed', 'finding.raised', 'proposal.created', 'proposal.auto-applied', 'proposal.approved', 'proposal.rejected', 'draft.created', 'pdlc.stage-agent-run', 'pdlc.review-approved', 'pdlc.review-returned', 'pdlc.moved-forward', 'pdlc.moved-back', 'evidence.recorded', 'evidence.simulated', 'criterion.accepted', 'criterion.rejected', 'governance.blocked', 'demo.reset');--> statement-breakpoint
CREATE TYPE "app"."autonomy_ceiling" AS ENUM('auto-apply', 'propose-only', 'advisory-only');--> statement-breakpoint
CREATE TYPE "core"."continent" AS ENUM('europe', 'north-america', 'south-america', 'asia', 'africa', 'oceania');--> statement-breakpoint
CREATE TYPE "core"."core_role" AS ENUM('product-manager', 'tech-lead', 'risk-lead', 'ux-lead');--> statement-breakpoint
CREATE TYPE "core"."criterion_state" AS ENUM('open', 'accepted', 'rejected');--> statement-breakpoint
CREATE TYPE "core"."delivery_route" AS ENUM('formal', 'standalone');--> statement-breakpoint
CREATE TYPE "core"."dependency_origin" AS ENUM('reported', 'agent-proposed');--> statement-breakpoint
CREATE TYPE "core"."dependency_status" AS ENUM('on-track', 'at-risk', 'late', 'blocked', 'delivered');--> statement-breakpoint
CREATE TYPE "app"."draft_kind" AS ENUM('weekly-status', 'executive-brief', 'requirements', 'readiness-checklist', 'reconciliation-report');--> statement-breakpoint
CREATE TYPE "core"."entity_kind" AS ENUM('investment-request', 'pm-node', 'deliverable', 'outcome', 'criterion', 'work-item', 'evidence', 'raid', 'dependency', 'milestone', 'hub', 'pod', 'person', 'agent-identity', 'sprint', 'pdlc-run', 'finding', 'agent-run', 'proposal', 'approval', 'status-draft', 'audit-event');--> statement-breakpoint
CREATE TYPE "core"."evidence_kind" AS ENUM('requirements-sign-off', 'design-review', 'control-assessment', 'test-result', 'business-acceptance', 'release-checklist');--> statement-breakpoint
CREATE TYPE "core"."evidence_result" AS ENUM('pass', 'fail', 'pending');--> statement-breakpoint
CREATE TYPE "core"."ir_status" AS ENUM('proposed', 'approved', 'in-delivery', 'closed');--> statement-breakpoint
CREATE TYPE "app"."jira_write_op" AS ENUM('comment', 'field-edit', 'transition', 'create-issue');--> statement-breakpoint
CREATE TYPE "app"."jira_write_status" AS ENUM('queued', 'sent', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "core"."link_target" AS ENUM('investment-request', 'initiative', 'deliverable', 'node');--> statement-breakpoint
CREATE TYPE "core"."milestone_status" AS ENUM('planned', 'met', 'missed');--> statement-breakpoint
CREATE TYPE "core"."move_direction" AS ENUM('forward', 'back');--> statement-breakpoint
CREATE TYPE "core"."outcome_status" AS ENUM('on-track', 'at-risk', 'off-track', 'complete');--> statement-breakpoint
CREATE TYPE "core"."pdlc_stage" AS ENUM('ideation-requirements', 'design-specifications', 'risk-control-compliance', 'build-test-validate', 'delivery-launch');--> statement-breakpoint
CREATE TYPE "core"."pdlc_stage_status" AS ENUM('not-started', 'in-progress', 'in-review', 'approved', 'returned');--> statement-breakpoint
CREATE TYPE "core"."person_role" AS ENUM('investment-owner', 'programme-lead', 'delivery-lead', 'engineer', 'analyst', 'requirements-owner', 'design-reviewer', 'control-owner', 'independent-validator', 'business-owner', 'release-owner', 'risk-manager');--> statement-breakpoint
CREATE TYPE "core"."pm_node_level" AS ENUM('initiative', 'programme', 'project');--> statement-breakpoint
CREATE TYPE "app"."proposal_status" AS ENUM('pending', 'approved', 'rejected', 'auto-applied', 'advisory', 'superseded');--> statement-breakpoint
CREATE TYPE "core"."provenance" AS ENUM('sample', 'computed', 'scripted-agent', 'reported', 'planned', 'simulated');--> statement-breakpoint
CREATE TYPE "core"."rag" AS ENUM('red', 'amber', 'green');--> statement-breakpoint
CREATE TYPE "core"."raid_kind" AS ENUM('risk', 'assumption', 'issue', 'dependency');--> statement-breakpoint
CREATE TYPE "core"."raid_status" AS ENUM('open', 'mitigating', 'closed');--> statement-breakpoint
CREATE TYPE "core"."record_source" AS ENUM('jira', 'portfolio-csv', 'synthetic');--> statement-breakpoint
CREATE TYPE "core"."review_decision" AS ENUM('approved', 'returned');--> statement-breakpoint
CREATE TYPE "core"."review_state" AS ENUM('not-requested', 'pending', 'approved', 'returned');--> statement-breakpoint
CREATE TYPE "core"."risk_tier" AS ENUM('T1', 'T2', 'T3', 'T4');--> statement-breakpoint
CREATE TYPE "app"."rule_id" AS ENUM('R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9', 'R10', 'R11', 'R12', 'R13', 'R14', 'R15', 'R16');--> statement-breakpoint
CREATE TYPE "core"."severity" AS ENUM('critical', 'high', 'medium', 'low');--> statement-breakpoint
CREATE TYPE "core"."source_system" AS ENUM('portfolio-system', 'work-tracker', 'test-harness', 'document-store', 'control-register', 'release-tool', 'in-app');--> statement-breakpoint
CREATE TYPE "core"."status_category" AS ENUM('to-do', 'in-progress', 'done');--> statement-breakpoint
CREATE TYPE "sync"."sync_mode" AS ENUM('backfill', 'incremental', 'webhook', 'reconcile', 'csv');--> statement-breakpoint
CREATE TYPE "sync"."sync_run_status" AS ENUM('running', 'succeeded', 'failed', 'held');--> statement-breakpoint
CREATE TYPE "core"."template" AS ENUM('rapid', 'advanced', 'target');--> statement-breakpoint
CREATE TYPE "core"."work_item_type" AS ENUM('theme', 'initiative', 'epic', 'tech-deliverable', 'story', 'new-feature', 'task', 'bug', 'improvement', 'raid', 'production-issue', 'spike', 'sub-task');--> statement-breakpoint
CREATE TYPE "core"."work_product_state" AS ENUM('missing', 'drafted', 'complete');--> statement-breakpoint
CREATE TABLE "sync"."field_map" (
	"site_id" text NOT NULL,
	"logical_field" text NOT NULL,
	"jira_field_id" text NOT NULL,
	"resolved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "field_map_site_id_logical_field_pk" PRIMARY KEY("site_id","logical_field")
);
--> statement-breakpoint
CREATE TABLE "sync"."status_map" (
	"workflow" text NOT NULL,
	"jira_status_id" text NOT NULL,
	"domain_status" text NOT NULL,
	"category" "core"."status_category" NOT NULL,
	CONSTRAINT "status_map_workflow_jira_status_id_pk" PRIMARY KEY("workflow","jira_status_id")
);
--> statement-breakpoint
CREATE TABLE "sync"."sync_cursor" (
	"project_key" text PRIMARY KEY NOT NULL,
	"last_updated" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sync"."sync_run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" "core"."record_source" NOT NULL,
	"mode" "sync"."sync_mode" NOT NULL,
	"status" "sync"."sync_run_status" NOT NULL,
	"project_key" text,
	"extract_id" text,
	"as_of" timestamp with time zone,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"errors" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "raw"."jira_changelog" (
	"history_id" bigint PRIMARY KEY NOT NULL,
	"issue_id" bigint NOT NULL,
	"author_account_id" text,
	"created" timestamp with time zone NOT NULL,
	"items" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "raw"."jira_issue" (
	"jira_id" bigint PRIMARY KEY NOT NULL,
	"issue_key" text NOT NULL,
	"project_key" text NOT NULL,
	"issue_type" text NOT NULL,
	"updated" timestamp with time zone NOT NULL,
	"payload" jsonb NOT NULL,
	"payload_hash" char(64) NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sync_run_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "raw"."jira_issue_link" (
	"link_id" bigint PRIMARY KEY NOT NULL,
	"link_type" text NOT NULL,
	"inward_issue_id" bigint NOT NULL,
	"outward_issue_id" bigint NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "raw"."jira_sprint" (
	"sprint_id" bigint PRIMARY KEY NOT NULL,
	"board_id" bigint NOT NULL,
	"name" text NOT NULL,
	"state" text NOT NULL,
	"start_date" timestamp with time zone,
	"end_date" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "raw"."jira_user" (
	"account_id" text PRIMARY KEY NOT NULL,
	"display_name" text NOT NULL,
	"email" text,
	"account_type" text NOT NULL,
	"active" boolean NOT NULL
);
--> statement-breakpoint
CREATE TABLE "raw"."portfolio_import" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"extract_id" text NOT NULL,
	"file" text NOT NULL,
	"row_number" integer NOT NULL,
	"row" jsonb NOT NULL,
	"error" text,
	"loaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "portfolio_import_row_uq" UNIQUE("extract_id","file","row_number")
);
--> statement-breakpoint
CREATE TABLE "core"."acceptance_criterion" (
	"id" text PRIMARY KEY NOT NULL,
	"outcome_id" text NOT NULL,
	"text" text NOT NULL,
	"mandatory" boolean DEFAULT true NOT NULL,
	"state" "core"."criterion_state" NOT NULL,
	"accepted_by_id" text,
	"accepted_at" timestamp with time zone,
	"rejected_by_id" text,
	"rejection_reason" text,
	"issue_key" text,
	"jira_id" bigint,
	"source" "core"."record_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "acceptance_criterion_issue_key_unique" UNIQUE("issue_key"),
	CONSTRAINT "acceptance_criterion_jira_id_unique" UNIQUE("jira_id"),
	CONSTRAINT "criterion_accepted_ck" CHECK ("core"."acceptance_criterion"."state" <> 'accepted' OR ("core"."acceptance_criterion"."accepted_by_id" IS NOT NULL AND "core"."acceptance_criterion"."accepted_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "core"."agent_identity" (
	"id" text PRIMARY KEY NOT NULL,
	"agent_id" "core"."agent_id" NOT NULL,
	"handle" text NOT NULL,
	"pod_id" text,
	"hub_id" text,
	"accountable_owner_id" text NOT NULL,
	"source" "core"."record_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "agent_identity_handle_unique" UNIQUE("handle")
);
--> statement-breakpoint
CREATE TABLE "core"."deliverable" (
	"id" text PRIMARY KEY NOT NULL,
	"ref" text NOT NULL,
	"title" text NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"pm_node_id" text,
	"investment_request_id" text NOT NULL,
	"template" "core"."template" NOT NULL,
	"reported_rag" "core"."rag" NOT NULL,
	"reported_at" date NOT NULL,
	"reported_commentary" text DEFAULT '' NOT NULL,
	"reported_forecast_end" date,
	"pdlc_stage" "core"."pdlc_stage" NOT NULL,
	"risk_tier" "core"."risk_tier" NOT NULL,
	"hub_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"pod_id" text NOT NULL,
	"owner_id" text NOT NULL,
	"planned_start" date NOT NULL,
	"planned_end" date NOT NULL,
	"issue_key" text,
	"jira_id" bigint,
	"source" "core"."record_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "deliverable_ref_unique" UNIQUE("ref"),
	CONSTRAINT "deliverable_issue_key_unique" UNIQUE("issue_key"),
	CONSTRAINT "deliverable_jira_id_unique" UNIQUE("jira_id"),
	CONSTRAINT "deliverable_ref_ck" CHECK ("core"."deliverable"."ref" ~ '^TD-[0-9]+$')
);
--> statement-breakpoint
CREATE TABLE "core"."deliverable_core_seat" (
	"deliverable_id" text NOT NULL,
	"role" "core"."core_role" NOT NULL,
	"person_id" text NOT NULL,
	"joined_at" date NOT NULL,
	"source" "core"."record_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "deliverable_core_seat_deliverable_id_role_pk" PRIMARY KEY("deliverable_id","role")
);
--> statement-breakpoint
CREATE TABLE "core"."deliverable_epic" (
	"epic_key" text PRIMARY KEY NOT NULL,
	"deliverable_id" text NOT NULL,
	"position" integer NOT NULL,
	"contested" boolean DEFAULT false NOT NULL,
	"source" "core"."record_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "core"."dependency" (
	"id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"from_deliverable_id" text NOT NULL,
	"to_deliverable_id" text NOT NULL,
	"from_hub_id" text NOT NULL,
	"to_hub_id" text NOT NULL,
	"need_by" date NOT NULL,
	"committed" date,
	"delivered_on" date,
	"status" "core"."dependency_status" NOT NULL,
	"critical" boolean DEFAULT false NOT NULL,
	"raid_key" text,
	"work_item_key" text,
	"origin" "core"."dependency_origin" NOT NULL,
	"issue_key" text,
	"jira_id" bigint,
	"source" "core"."record_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "dependency_issue_key_unique" UNIQUE("issue_key"),
	CONSTRAINT "dependency_jira_id_unique" UNIQUE("jira_id"),
	CONSTRAINT "dependency_delivered_ck" CHECK ("core"."dependency"."status" <> 'delivered' OR "core"."dependency"."delivered_on" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "core"."evidence" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" "core"."evidence_kind" NOT NULL,
	"title" text NOT NULL,
	"deliverable_id" text NOT NULL,
	"outcome_id" text,
	"work_item_key" text,
	"stage_id" "core"."pdlc_stage",
	"result" "core"."evidence_result" NOT NULL,
	"source_system" "core"."source_system" NOT NULL,
	"source_ref" text NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"recorded_by_id" text,
	"provenance" "core"."provenance" NOT NULL,
	"issue_key" text,
	"jira_id" bigint,
	"source" "core"."record_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "evidence_issue_key_unique" UNIQUE("issue_key"),
	CONSTRAINT "evidence_jira_id_unique" UNIQUE("jira_id")
);
--> statement-breakpoint
CREATE TABLE "core"."hub" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"city" text NOT NULL,
	"country" text NOT NULL,
	"continent" "core"."continent" NOT NULL,
	"latitude" double precision NOT NULL,
	"longitude" double precision NOT NULL,
	"time_zone" text NOT NULL,
	"source" "core"."record_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "core"."investment_request" (
	"id" text PRIMARY KEY NOT NULL,
	"portfolio_id" text NOT NULL,
	"ref" text NOT NULL,
	"title" text NOT NULL,
	"objective" text DEFAULT '' NOT NULL,
	"owner_id" text NOT NULL,
	"owner_email" text,
	"activity_risk" "core"."activity_risk" NOT NULL,
	"route" "core"."delivery_route" NOT NULL,
	"theme" text NOT NULL,
	"status" "core"."ir_status" NOT NULL,
	"approved_on" date,
	"pts_updated_at" timestamp with time zone,
	"source" "core"."record_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "investment_request_ref_unique" UNIQUE("ref"),
	CONSTRAINT "investment_request_route_ck" CHECK (("core"."investment_request"."activity_risk" = 'low') = ("core"."investment_request"."route" = 'standalone'))
);
--> statement-breakpoint
CREATE TABLE "core"."investment_request_link" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"investment_request_id" text NOT NULL,
	"target_type" "core"."link_target" NOT NULL,
	"target_ref" text NOT NULL,
	"source" "core"."record_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "core"."milestone" (
	"id" text PRIMARY KEY NOT NULL,
	"deliverable_id" text NOT NULL,
	"title" text NOT NULL,
	"date" date NOT NULL,
	"regulatory" boolean DEFAULT false NOT NULL,
	"status" "core"."milestone_status" NOT NULL,
	"issue_key" text,
	"jira_id" bigint,
	"source" "core"."record_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "milestone_issue_key_unique" UNIQUE("issue_key"),
	CONSTRAINT "milestone_jira_id_unique" UNIQUE("jira_id")
);
--> statement-breakpoint
CREATE TABLE "core"."milestone_outcome" (
	"milestone_id" text NOT NULL,
	"outcome_id" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "milestone_outcome_milestone_id_outcome_id_pk" PRIMARY KEY("milestone_id","outcome_id")
);
--> statement-breakpoint
CREATE TABLE "core"."milestone_work_item" (
	"milestone_id" text NOT NULL,
	"work_item_key" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "milestone_work_item_milestone_id_work_item_key_pk" PRIMARY KEY("milestone_id","work_item_key")
);
--> statement-breakpoint
CREATE TABLE "core"."outcome" (
	"id" text PRIMARY KEY NOT NULL,
	"ref" text NOT NULL,
	"deliverable_id" text NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"weight" double precision DEFAULT 0 NOT NULL,
	"due_date" date NOT NULL,
	"reported_status" "core"."outcome_status" NOT NULL,
	"acceptance_owner_id" text NOT NULL,
	"issue_key" text,
	"jira_id" bigint,
	"source" "core"."record_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "outcome_ref_unique" UNIQUE("ref"),
	CONSTRAINT "outcome_issue_key_unique" UNIQUE("issue_key"),
	CONSTRAINT "outcome_jira_id_unique" UNIQUE("jira_id"),
	CONSTRAINT "outcome_weight_ck" CHECK ("core"."outcome"."weight" >= 0)
);
--> statement-breakpoint
CREATE TABLE "core"."pdlc_move" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"position" integer NOT NULL,
	"from_stage" "core"."pdlc_stage" NOT NULL,
	"to_stage" "core"."pdlc_stage" NOT NULL,
	"direction" "core"."move_direction" NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"actor_kind" "core"."actor_kind" NOT NULL,
	"actor_person_id" text,
	"actor_agent_id" "core"."agent_id",
	"actor_identity_id" text,
	"reason" text,
	"jira_history_id" bigint,
	CONSTRAINT "pdlc_move_position_uq" UNIQUE("run_id","position"),
	CONSTRAINT "pdlc_move_back_reason_ck" CHECK ("core"."pdlc_move"."direction" <> 'back' OR "core"."pdlc_move"."reason" IS NOT NULL),
	CONSTRAINT "pdlc_move_actor_ck" CHECK (("core"."pdlc_move"."actor_kind" = 'human' AND "core"."pdlc_move"."actor_person_id" IS NOT NULL)
       OR ("core"."pdlc_move"."actor_kind" = 'agent' AND "core"."pdlc_move"."actor_agent_id" IS NOT NULL)
       OR ("core"."pdlc_move"."actor_kind" = 'system'))
);
--> statement-breakpoint
CREATE TABLE "core"."pdlc_review" (
	"run_id" text NOT NULL,
	"stage_id" "core"."pdlc_stage" NOT NULL,
	"role_id" "core"."core_role" NOT NULL,
	"position" integer NOT NULL,
	"state" "core"."review_state" NOT NULL,
	"reviewer_id" text,
	CONSTRAINT "pdlc_review_run_id_stage_id_role_id_pk" PRIMARY KEY("run_id","stage_id","role_id")
);
--> statement-breakpoint
CREATE TABLE "core"."pdlc_review_decision" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"stage_id" "core"."pdlc_stage" NOT NULL,
	"role_id" "core"."core_role" NOT NULL,
	"position" integer NOT NULL,
	"decision" "core"."review_decision" NOT NULL,
	"reviewer_id" text NOT NULL,
	"decided_at" timestamp with time zone NOT NULL,
	"reason" text,
	"issue_key" text,
	"jira_id" bigint,
	CONSTRAINT "pdlc_review_decision_issue_key_unique" UNIQUE("issue_key"),
	CONSTRAINT "pdlc_review_decision_jira_id_unique" UNIQUE("jira_id"),
	CONSTRAINT "pdlc_review_returned_ck" CHECK ("core"."pdlc_review_decision"."decision" <> 'returned' OR "core"."pdlc_review_decision"."reason" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "core"."pdlc_run" (
	"id" text PRIMARY KEY NOT NULL,
	"deliverable_id" text NOT NULL,
	"current_stage" "core"."pdlc_stage" NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"source" "core"."record_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "pdlc_run_deliverable_id_unique" UNIQUE("deliverable_id")
);
--> statement-breakpoint
CREATE TABLE "core"."pdlc_stage_state" (
	"run_id" text NOT NULL,
	"stage_id" "core"."pdlc_stage" NOT NULL,
	"status" "core"."pdlc_stage_status" NOT NULL,
	"agent_run_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"evidence_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"entered_at" timestamp with time zone,
	"exited_at" timestamp with time zone,
	CONSTRAINT "pdlc_stage_state_run_id_stage_id_pk" PRIMARY KEY("run_id","stage_id")
);
--> statement-breakpoint
CREATE TABLE "core"."pdlc_work_product" (
	"run_id" text NOT NULL,
	"stage_id" "core"."pdlc_stage" NOT NULL,
	"product_id" text NOT NULL,
	"position" integer NOT NULL,
	"state" "core"."work_product_state" NOT NULL,
	"ref_kind" "core"."entity_kind",
	"ref_id" text,
	CONSTRAINT "pdlc_work_product_run_id_stage_id_product_id_pk" PRIMARY KEY("run_id","stage_id","product_id"),
	CONSTRAINT "pdlc_work_product_ref_ck" CHECK (("core"."pdlc_work_product"."ref_kind" IS NULL) = ("core"."pdlc_work_product"."ref_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "core"."person" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"title" text NOT NULL,
	"roles" "core"."person_role"[] DEFAULT '{}' NOT NULL,
	"hub_id" text NOT NULL,
	"pod_id" text,
	"initials" text NOT NULL,
	"email" text,
	"active" boolean DEFAULT true NOT NULL,
	"source" "core"."record_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "core"."pm_node" (
	"id" text PRIMARY KEY NOT NULL,
	"ref" text NOT NULL,
	"title" text NOT NULL,
	"level" "core"."pm_node_level" NOT NULL,
	"parent_id" text,
	"investment_request_id" text NOT NULL,
	"owner_id" text NOT NULL,
	"reported_rag" "core"."rag" NOT NULL,
	"reported_at" date NOT NULL,
	"planned_start" date NOT NULL,
	"planned_end" date NOT NULL,
	"issue_key" text,
	"jira_id" bigint,
	"source" "core"."record_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "pm_node_ref_unique" UNIQUE("ref"),
	CONSTRAINT "pm_node_issue_key_unique" UNIQUE("issue_key"),
	CONSTRAINT "pm_node_jira_id_unique" UNIQUE("jira_id"),
	CONSTRAINT "pm_node_dates_ck" CHECK ("core"."pm_node"."planned_end" >= "core"."pm_node"."planned_start")
);
--> statement-breakpoint
CREATE TABLE "core"."pod" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"hub_id" text NOT NULL,
	"focus" text NOT NULL,
	"member_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"agent_identity_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"lead_id" text NOT NULL,
	"jira_value" text,
	"source" "core"."record_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "pod_jira_value_unique" UNIQUE("jira_value")
);
--> statement-breakpoint
CREATE TABLE "core"."portfolio" (
	"id" text PRIMARY KEY NOT NULL,
	"ref" text NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"function_id" text NOT NULL,
	"source" "core"."record_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "portfolio_ref_unique" UNIQUE("ref")
);
--> statement-breakpoint
CREATE TABLE "core"."raid_item" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"kind" "core"."raid_kind" NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"deliverable_id" text NOT NULL,
	"owner_id" text,
	"severity" "core"."severity" NOT NULL,
	"status" "core"."raid_status" NOT NULL,
	"created" timestamp with time zone NOT NULL,
	"updated" timestamp with time zone NOT NULL,
	"mitigation_due" date,
	"jira_id" bigint,
	"source" "core"."record_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "raid_item_key_unique" UNIQUE("key"),
	CONSTRAINT "raid_item_jira_id_unique" UNIQUE("jira_id")
);
--> statement-breakpoint
CREATE TABLE "core"."reported_status" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"target_type" "core"."link_target" NOT NULL,
	"target_ref" text NOT NULL,
	"period_end" date NOT NULL,
	"rag" "core"."rag" NOT NULL,
	"commentary" text,
	"forecast_end" date,
	"reported_by_email" text NOT NULL,
	"reported_at" timestamp with time zone NOT NULL,
	"source" "core"."record_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "reported_status_period_uq" UNIQUE("target_type","target_ref","period_end"),
	CONSTRAINT "reported_status_commentary_ck" CHECK ("core"."reported_status"."rag" = 'green' OR "core"."reported_status"."commentary" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "core"."sprint" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"index" integer NOT NULL,
	"start" date NOT NULL,
	"end" date NOT NULL,
	"board_id" bigint,
	"jira_id" bigint,
	"source" "core"."record_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "sprint_jira_id_unique" UNIQUE("jira_id")
);
--> statement-breakpoint
CREATE TABLE "core"."work_item" (
	"key" text PRIMARY KEY NOT NULL,
	"jira_id" bigint,
	"type" "core"."work_item_type" NOT NULL,
	"summary" text NOT NULL,
	"status" text NOT NULL,
	"status_category" "core"."status_category" NOT NULL,
	"deliverable_id" text,
	"epic_key" text,
	"outcome_id" text,
	"parent_key" text,
	"assignee_type" "core"."assignee_type" NOT NULL,
	"assignee_id" text,
	"reviewer_id" text,
	"pod_id" text,
	"hub_id" text,
	"sprint_id" text,
	"points" double precision,
	"risk_tier" "core"."risk_tier",
	"created" timestamp with time zone NOT NULL,
	"updated" timestamp with time zone NOT NULL,
	"due" date,
	"resolved" timestamp with time zone,
	"start_date" date,
	"target_date" date,
	"owner_id" text,
	"labels" text[] DEFAULT '{}'::text[] NOT NULL,
	"source" "core"."record_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "work_item_jira_id_unique" UNIQUE("jira_id"),
	CONSTRAINT "work_item_points_ck" CHECK ("core"."work_item"."points" IS NULL OR "core"."work_item"."points" >= 0)
);
--> statement-breakpoint
CREATE TABLE "app"."agent_run" (
	"id" text PRIMARY KEY NOT NULL,
	"agent_id" "core"."agent_id" NOT NULL,
	"scope" jsonb NOT NULL,
	"target_key" text,
	"status" "app"."agent_run_status" NOT NULL,
	"started_by_id" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"completed_at" timestamp with time zone,
	"finding_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"proposal_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"draft_id" text,
	"summary" text DEFAULT '' NOT NULL,
	"provider_id" text NOT NULL,
	"provenance" "core"."provenance" NOT NULL,
	"data_sync_run_id" uuid
);
--> statement-breakpoint
CREATE TABLE "app"."agent_step" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"index" integer NOT NULL,
	"kind" "app"."agent_step_kind" NOT NULL,
	"label" text NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"refs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"duration_ms" integer DEFAULT 0 NOT NULL,
	"status" "app"."agent_step_status" NOT NULL,
	CONSTRAINT "agent_step_order_uq" UNIQUE("run_id","index")
);
--> statement-breakpoint
CREATE TABLE "app"."approval" (
	"id" text PRIMARY KEY NOT NULL,
	"proposal_id" text NOT NULL,
	"decision" "app"."approval_decision" NOT NULL,
	"approver_id" text NOT NULL,
	"decided_at" timestamp with time zone NOT NULL,
	"note" text,
	CONSTRAINT "approval_proposal_id_unique" UNIQUE("proposal_id")
);
--> statement-breakpoint
CREATE TABLE "app"."audit_event" (
	"id" text PRIMARY KEY NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "app"."audit_event_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor" jsonb NOT NULL,
	"action" "app"."audit_action" NOT NULL,
	"subject" jsonb NOT NULL,
	"summary" text NOT NULL,
	"refs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "audit_event_seq_unique" UNIQUE("seq")
);
--> statement-breakpoint
CREATE TABLE "app"."finding" (
	"id" text PRIMARY KEY NOT NULL,
	"rule_id" "app"."rule_id" NOT NULL,
	"severity" "core"."severity" NOT NULL,
	"subject" jsonb NOT NULL,
	"deliverable_id" text,
	"message" text NOT NULL,
	"evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"detected_at" timestamp with time zone NOT NULL,
	"provenance" "core"."provenance" NOT NULL,
	"agent_run_id" text,
	"sync_run_id" uuid,
	CONSTRAINT "finding_provenance_ck" CHECK ("app"."finding"."provenance" IN ('computed', 'scripted-agent'))
);
--> statement-breakpoint
CREATE TABLE "app"."jira_write" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"target_key" text NOT NULL,
	"op" "app"."jira_write_op" NOT NULL,
	"payload" jsonb NOT NULL,
	"run_id" text,
	"approval_id" text,
	"idempotency_key" text NOT NULL,
	"status" "app"."jira_write_status" DEFAULT 'queued' NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"response" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "jira_write_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "jira_write_approval_ck" CHECK ("app"."jira_write"."op" = 'comment' OR "app"."jira_write"."approval_id" IS NOT NULL),
	CONSTRAINT "jira_write_attempts_ck" CHECK ("app"."jira_write"."attempts" BETWEEN 0 AND 5)
);
--> statement-breakpoint
CREATE TABLE "app"."oauth_credential" (
	"site_id" text PRIMARY KEY NOT NULL,
	"refresh_token_enc" "bytea" NOT NULL,
	"key_version" smallint NOT NULL,
	"scopes" text[] NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."proposed_change" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"agent_id" "core"."agent_id" NOT NULL,
	"deliverable_id" text,
	"target" jsonb NOT NULL,
	"title" text NOT NULL,
	"rationale" text NOT NULL,
	"evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"patch" jsonb NOT NULL,
	"before_text" text NOT NULL,
	"after_text" text NOT NULL,
	"risk_tier" "core"."risk_tier" NOT NULL,
	"ceiling" "app"."autonomy_ceiling" NOT NULL,
	"status" "app"."proposal_status" NOT NULL,
	"assignee_id" text,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."status_draft" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" "app"."draft_kind" NOT NULL,
	"deliverable_id" text,
	"title" text NOT NULL,
	"agent_id" "core"."agent_id" NOT NULL,
	"run_id" text NOT NULL,
	"generated_at" timestamp with time zone NOT NULL,
	"sections" jsonb NOT NULL,
	"provenance" "core"."provenance" NOT NULL,
	"approved_by_id" text,
	"approved_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "raw"."jira_issue" ADD CONSTRAINT "jira_issue_sync_run_id_sync_run_id_fk" FOREIGN KEY ("sync_run_id") REFERENCES "sync"."sync_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."acceptance_criterion" ADD CONSTRAINT "acceptance_criterion_outcome_id_outcome_id_fk" FOREIGN KEY ("outcome_id") REFERENCES "core"."outcome"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."acceptance_criterion" ADD CONSTRAINT "acceptance_criterion_accepted_by_id_person_id_fk" FOREIGN KEY ("accepted_by_id") REFERENCES "core"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."acceptance_criterion" ADD CONSTRAINT "acceptance_criterion_rejected_by_id_person_id_fk" FOREIGN KEY ("rejected_by_id") REFERENCES "core"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."agent_identity" ADD CONSTRAINT "agent_identity_pod_id_pod_id_fk" FOREIGN KEY ("pod_id") REFERENCES "core"."pod"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."agent_identity" ADD CONSTRAINT "agent_identity_hub_id_hub_id_fk" FOREIGN KEY ("hub_id") REFERENCES "core"."hub"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."agent_identity" ADD CONSTRAINT "agent_identity_accountable_owner_id_person_id_fk" FOREIGN KEY ("accountable_owner_id") REFERENCES "core"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."deliverable" ADD CONSTRAINT "deliverable_pm_node_id_pm_node_id_fk" FOREIGN KEY ("pm_node_id") REFERENCES "core"."pm_node"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."deliverable" ADD CONSTRAINT "deliverable_investment_request_id_investment_request_id_fk" FOREIGN KEY ("investment_request_id") REFERENCES "core"."investment_request"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."deliverable" ADD CONSTRAINT "deliverable_pod_id_pod_id_fk" FOREIGN KEY ("pod_id") REFERENCES "core"."pod"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."deliverable" ADD CONSTRAINT "deliverable_owner_id_person_id_fk" FOREIGN KEY ("owner_id") REFERENCES "core"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."deliverable_core_seat" ADD CONSTRAINT "deliverable_core_seat_deliverable_id_deliverable_id_fk" FOREIGN KEY ("deliverable_id") REFERENCES "core"."deliverable"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."deliverable_core_seat" ADD CONSTRAINT "deliverable_core_seat_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "core"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."deliverable_epic" ADD CONSTRAINT "deliverable_epic_deliverable_id_deliverable_id_fk" FOREIGN KEY ("deliverable_id") REFERENCES "core"."deliverable"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."dependency" ADD CONSTRAINT "dependency_from_deliverable_id_deliverable_id_fk" FOREIGN KEY ("from_deliverable_id") REFERENCES "core"."deliverable"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."dependency" ADD CONSTRAINT "dependency_to_deliverable_id_deliverable_id_fk" FOREIGN KEY ("to_deliverable_id") REFERENCES "core"."deliverable"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."dependency" ADD CONSTRAINT "dependency_from_hub_id_hub_id_fk" FOREIGN KEY ("from_hub_id") REFERENCES "core"."hub"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."dependency" ADD CONSTRAINT "dependency_to_hub_id_hub_id_fk" FOREIGN KEY ("to_hub_id") REFERENCES "core"."hub"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."evidence" ADD CONSTRAINT "evidence_deliverable_id_deliverable_id_fk" FOREIGN KEY ("deliverable_id") REFERENCES "core"."deliverable"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."evidence" ADD CONSTRAINT "evidence_outcome_id_outcome_id_fk" FOREIGN KEY ("outcome_id") REFERENCES "core"."outcome"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."evidence" ADD CONSTRAINT "evidence_recorded_by_id_person_id_fk" FOREIGN KEY ("recorded_by_id") REFERENCES "core"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."investment_request" ADD CONSTRAINT "investment_request_portfolio_id_portfolio_id_fk" FOREIGN KEY ("portfolio_id") REFERENCES "core"."portfolio"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."investment_request" ADD CONSTRAINT "investment_request_owner_id_person_id_fk" FOREIGN KEY ("owner_id") REFERENCES "core"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."investment_request_link" ADD CONSTRAINT "investment_request_link_investment_request_id_investment_request_id_fk" FOREIGN KEY ("investment_request_id") REFERENCES "core"."investment_request"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."milestone" ADD CONSTRAINT "milestone_deliverable_id_deliverable_id_fk" FOREIGN KEY ("deliverable_id") REFERENCES "core"."deliverable"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."milestone_outcome" ADD CONSTRAINT "milestone_outcome_milestone_id_milestone_id_fk" FOREIGN KEY ("milestone_id") REFERENCES "core"."milestone"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."milestone_outcome" ADD CONSTRAINT "milestone_outcome_outcome_id_outcome_id_fk" FOREIGN KEY ("outcome_id") REFERENCES "core"."outcome"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."milestone_work_item" ADD CONSTRAINT "milestone_work_item_milestone_id_milestone_id_fk" FOREIGN KEY ("milestone_id") REFERENCES "core"."milestone"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."outcome" ADD CONSTRAINT "outcome_deliverable_id_deliverable_id_fk" FOREIGN KEY ("deliverable_id") REFERENCES "core"."deliverable"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."outcome" ADD CONSTRAINT "outcome_acceptance_owner_id_person_id_fk" FOREIGN KEY ("acceptance_owner_id") REFERENCES "core"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pdlc_move" ADD CONSTRAINT "pdlc_move_run_id_pdlc_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "core"."pdlc_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pdlc_move" ADD CONSTRAINT "pdlc_move_actor_person_id_person_id_fk" FOREIGN KEY ("actor_person_id") REFERENCES "core"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pdlc_move" ADD CONSTRAINT "pdlc_move_actor_identity_id_agent_identity_id_fk" FOREIGN KEY ("actor_identity_id") REFERENCES "core"."agent_identity"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pdlc_review" ADD CONSTRAINT "pdlc_review_reviewer_id_person_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "core"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pdlc_review" ADD CONSTRAINT "pdlc_review_stage_fk" FOREIGN KEY ("run_id","stage_id") REFERENCES "core"."pdlc_stage_state"("run_id","stage_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pdlc_review_decision" ADD CONSTRAINT "pdlc_review_decision_run_id_pdlc_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "core"."pdlc_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pdlc_review_decision" ADD CONSTRAINT "pdlc_review_decision_reviewer_id_person_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "core"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pdlc_review_decision" ADD CONSTRAINT "pdlc_review_decision_review_fk" FOREIGN KEY ("run_id","stage_id","role_id") REFERENCES "core"."pdlc_review"("run_id","stage_id","role_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pdlc_run" ADD CONSTRAINT "pdlc_run_deliverable_id_deliverable_id_fk" FOREIGN KEY ("deliverable_id") REFERENCES "core"."deliverable"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pdlc_stage_state" ADD CONSTRAINT "pdlc_stage_state_run_id_pdlc_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "core"."pdlc_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pdlc_work_product" ADD CONSTRAINT "pdlc_work_product_stage_fk" FOREIGN KEY ("run_id","stage_id") REFERENCES "core"."pdlc_stage_state"("run_id","stage_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."person" ADD CONSTRAINT "person_hub_id_hub_id_fk" FOREIGN KEY ("hub_id") REFERENCES "core"."hub"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."person" ADD CONSTRAINT "person_pod_id_pod_id_fk" FOREIGN KEY ("pod_id") REFERENCES "core"."pod"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pm_node" ADD CONSTRAINT "pm_node_investment_request_id_investment_request_id_fk" FOREIGN KEY ("investment_request_id") REFERENCES "core"."investment_request"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pm_node" ADD CONSTRAINT "pm_node_owner_id_person_id_fk" FOREIGN KEY ("owner_id") REFERENCES "core"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pm_node" ADD CONSTRAINT "pm_node_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "core"."pm_node"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pod" ADD CONSTRAINT "pod_hub_id_hub_id_fk" FOREIGN KEY ("hub_id") REFERENCES "core"."hub"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."raid_item" ADD CONSTRAINT "raid_item_deliverable_id_deliverable_id_fk" FOREIGN KEY ("deliverable_id") REFERENCES "core"."deliverable"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."raid_item" ADD CONSTRAINT "raid_item_owner_id_person_id_fk" FOREIGN KEY ("owner_id") REFERENCES "core"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."work_item" ADD CONSTRAINT "work_item_pod_id_pod_id_fk" FOREIGN KEY ("pod_id") REFERENCES "core"."pod"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."work_item" ADD CONSTRAINT "work_item_hub_id_hub_id_fk" FOREIGN KEY ("hub_id") REFERENCES "core"."hub"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."work_item" ADD CONSTRAINT "work_item_sprint_id_sprint_id_fk" FOREIGN KEY ("sprint_id") REFERENCES "core"."sprint"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."agent_run" ADD CONSTRAINT "agent_run_data_sync_run_id_sync_run_id_fk" FOREIGN KEY ("data_sync_run_id") REFERENCES "sync"."sync_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."agent_step" ADD CONSTRAINT "agent_step_run_id_agent_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "app"."agent_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."approval" ADD CONSTRAINT "approval_proposal_id_proposed_change_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "app"."proposed_change"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."finding" ADD CONSTRAINT "finding_agent_run_id_agent_run_id_fk" FOREIGN KEY ("agent_run_id") REFERENCES "app"."agent_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."finding" ADD CONSTRAINT "finding_sync_run_id_sync_run_id_fk" FOREIGN KEY ("sync_run_id") REFERENCES "sync"."sync_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."jira_write" ADD CONSTRAINT "jira_write_run_id_agent_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "app"."agent_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."jira_write" ADD CONSTRAINT "jira_write_approval_id_approval_id_fk" FOREIGN KEY ("approval_id") REFERENCES "app"."approval"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."proposed_change" ADD CONSTRAINT "proposed_change_run_id_agent_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "app"."agent_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."status_draft" ADD CONSTRAINT "status_draft_run_id_agent_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "app"."agent_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sync_run_freshness_idx" ON "sync"."sync_run" USING btree ("source","finished_at" DESC NULLS LAST) WHERE "sync"."sync_run"."status" = 'succeeded';--> statement-breakpoint
CREATE INDEX "jira_changelog_issue_created_idx" ON "raw"."jira_changelog" USING btree ("issue_id","created");--> statement-breakpoint
CREATE INDEX "jira_issue_project_updated_idx" ON "raw"."jira_issue" USING btree ("project_key","updated");--> statement-breakpoint
CREATE INDEX "portfolio_import_rejected_idx" ON "raw"."portfolio_import" USING btree ("extract_id") WHERE "raw"."portfolio_import"."error" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "criterion_outcome_idx" ON "core"."acceptance_criterion" USING btree ("outcome_id") WHERE "core"."acceptance_criterion"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "deliverable_pm_node_idx" ON "core"."deliverable" USING btree ("pm_node_id") WHERE "core"."deliverable"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "deliverable_pod_idx" ON "core"."deliverable" USING btree ("pod_id") WHERE "core"."deliverable"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "deliverable_stage_idx" ON "core"."deliverable" USING btree ("pdlc_stage") WHERE "core"."deliverable"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "deliverable_epic_deliverable_idx" ON "core"."deliverable_epic" USING btree ("deliverable_id","position") WHERE "core"."deliverable_epic"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "dependency_from_idx" ON "core"."dependency" USING btree ("from_deliverable_id") WHERE "core"."dependency"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "dependency_to_idx" ON "core"."dependency" USING btree ("to_deliverable_id") WHERE "core"."dependency"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "evidence_deliverable_stage_idx" ON "core"."evidence" USING btree ("deliverable_id","stage_id") WHERE "core"."evidence"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "evidence_work_item_idx" ON "core"."evidence" USING btree ("work_item_key") WHERE "core"."evidence"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "investment_request_link_target_uq" ON "core"."investment_request_link" USING btree ("target_type","target_ref") WHERE "core"."investment_request_link"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "milestone_deliverable_date_idx" ON "core"."milestone" USING btree ("deliverable_id","date") WHERE "core"."milestone"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "outcome_deliverable_idx" ON "core"."outcome" USING btree ("deliverable_id") WHERE "core"."outcome"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "pdlc_review_decision_stage_idx" ON "core"."pdlc_review_decision" USING btree ("run_id","stage_id","role_id","position");--> statement-breakpoint
CREATE INDEX "person_email_idx" ON "core"."person" USING btree ("email") WHERE "core"."person"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "pm_node_parent_idx" ON "core"."pm_node" USING btree ("parent_id") WHERE "core"."pm_node"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "raid_deliverable_status_idx" ON "core"."raid_item" USING btree ("deliverable_id","status") WHERE "core"."raid_item"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "reported_status_latest_idx" ON "core"."reported_status" USING btree ("target_type","target_ref","period_end" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "work_item_deliverable_idx" ON "core"."work_item" USING btree ("deliverable_id","status_category") WHERE "core"."work_item"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "work_item_outcome_idx" ON "core"."work_item" USING btree ("outcome_id") WHERE "core"."work_item"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "work_item_epic_idx" ON "core"."work_item" USING btree ("epic_key") WHERE "core"."work_item"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "work_item_parent_idx" ON "core"."work_item" USING btree ("parent_key") WHERE "core"."work_item"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "work_item_sprint_idx" ON "core"."work_item" USING btree ("sprint_id") WHERE "core"."work_item"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "work_item_assignee_idx" ON "core"."work_item" USING btree ("assignee_type","assignee_id") WHERE "core"."work_item"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "agent_run_target_idx" ON "app"."agent_run" USING btree ("target_key","started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "audit_event_subject_idx" ON "app"."audit_event" USING btree (("subject" ->> 'kind'),("subject" ->> 'id'),"seq");--> statement-breakpoint
CREATE INDEX "finding_sync_run_idx" ON "app"."finding" USING btree ("sync_run_id","rule_id");--> statement-breakpoint
CREATE INDEX "jira_write_queue_idx" ON "app"."jira_write" USING btree ("status","created_at") WHERE "app"."jira_write"."status" IN ('queued', 'failed');--> statement-breakpoint
CREATE INDEX "proposed_change_pending_idx" ON "app"."proposed_change" USING btree ("created_at") WHERE "app"."proposed_change"."status" = 'pending';