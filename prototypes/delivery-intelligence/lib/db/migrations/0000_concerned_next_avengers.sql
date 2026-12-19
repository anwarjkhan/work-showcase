CREATE SCHEMA "core";
--> statement-breakpoint
CREATE SCHEMA "sync";
--> statement-breakpoint
CREATE TYPE "core"."activity_risk" AS ENUM('low', 'moderate', 'high');--> statement-breakpoint
CREATE TYPE "core"."actor_kind" AS ENUM('human', 'agent', 'system');--> statement-breakpoint
CREATE TYPE "core"."agent_id" AS ENUM('requirements-structuring', 'outcome-mapping', 'control-evidence-check', 'release-readiness', 'raid-quality', 'dependency-discovery', 'portfolio-reconciliation', 'status-reporting', 'executive-briefing');--> statement-breakpoint
CREATE TYPE "core"."assignee_type" AS ENUM('human', 'agent');--> statement-breakpoint
CREATE TYPE "core"."continent" AS ENUM('europe', 'north-america', 'south-america', 'asia', 'africa', 'oceania');--> statement-breakpoint
CREATE TYPE "core"."core_role" AS ENUM('product-manager', 'tech-lead', 'risk-lead', 'ux-lead');--> statement-breakpoint
CREATE TYPE "core"."criterion_state" AS ENUM('open', 'accepted', 'rejected');--> statement-breakpoint
CREATE TYPE "core"."delivery_route" AS ENUM('formal', 'standalone');--> statement-breakpoint
CREATE TYPE "core"."dependency_origin" AS ENUM('reported', 'agent-proposed');--> statement-breakpoint
CREATE TYPE "core"."dependency_status" AS ENUM('on-track', 'at-risk', 'late', 'blocked', 'delivered');--> statement-breakpoint
CREATE TYPE "core"."entity_kind" AS ENUM('investment-request', 'pm-node', 'deliverable', 'outcome', 'criterion', 'work-item', 'evidence', 'raid', 'dependency', 'milestone', 'hub', 'pod', 'person', 'agent-identity', 'sprint', 'pdlc-run', 'finding', 'agent-run', 'proposal', 'approval', 'status-draft', 'audit-event');--> statement-breakpoint
CREATE TYPE "core"."evidence_kind" AS ENUM('requirements-validation', 'requirements-sign-off', 'design-review', 'control-assessment', 'test-result', 'business-acceptance', 'release-checklist');--> statement-breakpoint
CREATE TYPE "core"."evidence_result" AS ENUM('pass', 'conditional', 'fail', 'pending');--> statement-breakpoint
CREATE TYPE "core"."governance_mode" AS ENUM('standard', 'light');--> statement-breakpoint
CREATE TYPE "core"."investment_request_status" AS ENUM('proposed', 'approved', 'in-delivery', 'closed');--> statement-breakpoint
CREATE TYPE "core"."meta_source_kind" AS ENUM('synthetic', 'stub', 'jira');--> statement-breakpoint
CREATE TYPE "core"."milestone_status" AS ENUM('planned', 'met', 'missed');--> statement-breakpoint
CREATE TYPE "core"."move_direction" AS ENUM('forward', 'back');--> statement-breakpoint
CREATE TYPE "core"."outcome_reported_status" AS ENUM('on-track', 'at-risk', 'off-track', 'complete');--> statement-breakpoint
CREATE TYPE "core"."pdlc_stage_id" AS ENUM('ideation-requirements', 'design-specifications', 'risk-control-compliance', 'build-test-validate', 'delivery-launch');--> statement-breakpoint
CREATE TYPE "core"."pdlc_stage_status" AS ENUM('not-started', 'in-progress', 'in-review', 'approved', 'returned');--> statement-breakpoint
CREATE TYPE "core"."person_role" AS ENUM('investment-owner', 'programme-lead', 'delivery-lead', 'engineer', 'analyst', 'requirements-owner', 'design-reviewer', 'control-owner', 'independent-validator', 'business-owner', 'release-owner', 'risk-manager');--> statement-breakpoint
CREATE TYPE "core"."pm_node_level" AS ENUM('initiative', 'programme', 'project');--> statement-breakpoint
CREATE TYPE "core"."provenance" AS ENUM('sample', 'computed', 'scripted-agent', 'reported', 'planned', 'simulated');--> statement-breakpoint
CREATE TYPE "core"."rag_status" AS ENUM('red', 'amber', 'green');--> statement-breakpoint
CREATE TYPE "core"."raid_kind" AS ENUM('risk', 'assumption', 'issue', 'dependency');--> statement-breakpoint
CREATE TYPE "core"."raid_status" AS ENUM('open', 'mitigating', 'closed');--> statement-breakpoint
CREATE TYPE "core"."review_decision" AS ENUM('approved', 'returned');--> statement-breakpoint
CREATE TYPE "core"."review_state" AS ENUM('not-requested', 'pending', 'approved', 'returned');--> statement-breakpoint
CREATE TYPE "core"."risk_tier" AS ENUM('T1', 'T2', 'T3', 'T4');--> statement-breakpoint
CREATE TYPE "core"."row_source" AS ENUM('synthetic', 'jira', 'portfolio-csv');--> statement-breakpoint
CREATE TYPE "core"."severity" AS ENUM('critical', 'high', 'medium', 'low');--> statement-breakpoint
CREATE TYPE "core"."source_system_id" AS ENUM('portfolio-system', 'work-tracker', 'test-harness', 'document-store', 'control-register', 'release-tool', 'in-app');--> statement-breakpoint
CREATE TYPE "core"."status_category" AS ENUM('to-do', 'in-progress', 'done');--> statement-breakpoint
CREATE TYPE "core"."sync_status" AS ENUM('running', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "core"."template_id" AS ENUM('rapid', 'advanced', 'target');--> statement-breakpoint
CREATE TYPE "core"."work_item_type" AS ENUM('theme', 'initiative', 'epic', 'tech-deliverable', 'story', 'new-feature', 'task', 'bug', 'improvement', 'raid', 'production-issue', 'spike', 'sub-task');--> statement-breakpoint
CREATE TYPE "core"."work_product_state" AS ENUM('missing', 'drafted', 'complete');--> statement-breakpoint
CREATE TABLE "core"."acceptance_criterion" (
	"id" text PRIMARY KEY NOT NULL,
	"outcome_id" text NOT NULL,
	"text" text NOT NULL,
	"mandatory" boolean NOT NULL,
	"state" "core"."criterion_state" NOT NULL,
	"accepted_by_id" text,
	"accepted_at" timestamp with time zone,
	"rejected_by_id" text,
	"rejection_reason" text,
	"jira_id" bigint,
	"position" integer NOT NULL,
	"source" "core"."row_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "acceptance_criterion_jira_id_unique" UNIQUE("jira_id"),
	CONSTRAINT "acceptance_criterion_position_uq" UNIQUE("position"),
	CONSTRAINT "acceptance_criterion_state_ck" CHECK (("core"."acceptance_criterion"."state" <> 'accepted' OR ("core"."acceptance_criterion"."accepted_by_id" IS NOT NULL AND "core"."acceptance_criterion"."accepted_at" IS NOT NULL)) AND ("core"."acceptance_criterion"."state" <> 'rejected' OR ("core"."acceptance_criterion"."rejected_by_id" IS NOT NULL AND "core"."acceptance_criterion"."rejection_reason" IS NOT NULL)))
);
--> statement-breakpoint
CREATE TABLE "core"."agent_identity" (
	"id" text PRIMARY KEY NOT NULL,
	"agent_id" "core"."agent_id" NOT NULL,
	"handle" text NOT NULL,
	"pod_id" text,
	"hub_id" text,
	"accountable_owner_id" text NOT NULL,
	"position" integer NOT NULL,
	"source" "core"."row_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "agent_identity_handle_unique" UNIQUE("handle"),
	CONSTRAINT "agent_identity_position_uq" UNIQUE("position")
);
--> statement-breakpoint
CREATE TABLE "core"."deliverable" (
	"id" text PRIMARY KEY NOT NULL,
	"ref" text NOT NULL,
	"title" text NOT NULL,
	"summary" text NOT NULL,
	"pm_node_id" text,
	"investment_request_id" text NOT NULL,
	"template" "core"."template_id" NOT NULL,
	"reported_rag" "core"."rag_status" NOT NULL,
	"reported_at" date NOT NULL,
	"reported_commentary" text NOT NULL,
	"pdlc_stage" "core"."pdlc_stage_id" NOT NULL,
	"risk_tier" "core"."risk_tier" NOT NULL,
	"pod_id" text NOT NULL,
	"owner_id" text NOT NULL,
	"governance_mode" "core"."governance_mode",
	"governance_set_by_id" text,
	"governance_set_on" date,
	"advice_person_id" text,
	"advice_mode" "core"."governance_mode",
	"advice_on" date,
	"planned_start" date NOT NULL,
	"planned_end" date NOT NULL,
	"reported_forecast_end" date,
	"jira_id" bigint,
	"position" integer NOT NULL,
	"source" "core"."row_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "deliverable_ref_unique" UNIQUE("ref"),
	CONSTRAINT "deliverable_jira_id_unique" UNIQUE("jira_id"),
	CONSTRAINT "deliverable_position_uq" UNIQUE("position"),
	CONSTRAINT "deliverable_ref_ck" CHECK ("core"."deliverable"."ref" ~ '^TD-[0-9]+$'),
	CONSTRAINT "deliverable_governance_ck" CHECK ("core"."deliverable"."governance_mode" IS NOT NULL OR ("core"."deliverable"."governance_set_by_id" IS NULL AND "core"."deliverable"."governance_set_on" IS NULL AND "core"."deliverable"."advice_person_id" IS NULL AND "core"."deliverable"."advice_mode" IS NULL AND "core"."deliverable"."advice_on" IS NULL)),
	CONSTRAINT "deliverable_advice_ck" CHECK (("core"."deliverable"."advice_person_id" IS NULL AND "core"."deliverable"."advice_mode" IS NULL AND "core"."deliverable"."advice_on" IS NULL) OR ("core"."deliverable"."advice_person_id" IS NOT NULL AND "core"."deliverable"."advice_mode" IS NOT NULL AND "core"."deliverable"."advice_on" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "core"."deliverable_core_seat" (
	"deliverable_id" text NOT NULL,
	"role_id" "core"."core_role" NOT NULL,
	"person_id" text NOT NULL,
	"joined_at" date NOT NULL,
	CONSTRAINT "deliverable_core_seat_pk" PRIMARY KEY("deliverable_id","role_id")
);
--> statement-breakpoint
CREATE TABLE "core"."deliverable_epic" (
	"deliverable_id" text NOT NULL,
	"position" integer NOT NULL,
	"epic_key" text NOT NULL,
	CONSTRAINT "deliverable_epic_pk" PRIMARY KEY("deliverable_id","position"),
	CONSTRAINT "deliverable_epic_epic_key_unique" UNIQUE("epic_key")
);
--> statement-breakpoint
CREATE TABLE "core"."deliverable_hub" (
	"deliverable_id" text NOT NULL,
	"position" integer NOT NULL,
	"hub_id" text NOT NULL,
	CONSTRAINT "deliverable_hub_pk" PRIMARY KEY("deliverable_id","position")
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
	"critical" boolean NOT NULL,
	"raid_key" text,
	"work_item_key" text,
	"origin" "core"."dependency_origin" NOT NULL,
	"jira_id" bigint,
	"position" integer NOT NULL,
	"source" "core"."row_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "dependency_jira_id_unique" UNIQUE("jira_id"),
	CONSTRAINT "dependency_position_uq" UNIQUE("position")
);
--> statement-breakpoint
CREATE TABLE "core"."evidence" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" "core"."evidence_kind" NOT NULL,
	"title" text NOT NULL,
	"deliverable_id" text NOT NULL,
	"outcome_id" text,
	"work_item_key" text,
	"stage_id" "core"."pdlc_stage_id",
	"result" "core"."evidence_result" NOT NULL,
	"source_system" "core"."source_system_id" NOT NULL,
	"source_ref" text NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"recorded_by_id" text,
	"provenance" "core"."provenance" NOT NULL,
	"conditions" text,
	"jira_id" bigint,
	"position" integer NOT NULL,
	"source" "core"."row_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "evidence_jira_id_unique" UNIQUE("jira_id"),
	CONSTRAINT "evidence_position_uq" UNIQUE("position"),
	CONSTRAINT "evidence_conditions_ck" CHECK (("core"."evidence"."conditions" IS NOT NULL) = ("core"."evidence"."result" = 'conditional'))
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
	"position" integer NOT NULL,
	"source" "core"."row_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "hub_position_uq" UNIQUE("position")
);
--> statement-breakpoint
CREATE TABLE "core"."investment_request" (
	"id" text PRIMARY KEY NOT NULL,
	"portfolio_id" text NOT NULL,
	"ref" text NOT NULL,
	"title" text NOT NULL,
	"objective" text NOT NULL,
	"owner_id" text NOT NULL,
	"activity_risk" "core"."activity_risk" NOT NULL,
	"route" "core"."delivery_route" NOT NULL,
	"theme" text NOT NULL,
	"status" "core"."investment_request_status" NOT NULL,
	"approved_on" date,
	"jira_id" bigint,
	"position" integer NOT NULL,
	"source" "core"."row_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "investment_request_ref_unique" UNIQUE("ref"),
	CONSTRAINT "investment_request_jira_id_unique" UNIQUE("jira_id"),
	CONSTRAINT "investment_request_position_uq" UNIQUE("position"),
	CONSTRAINT "investment_request_route_ck" CHECK (("core"."investment_request"."route" = 'standalone') = ("core"."investment_request"."activity_risk" = 'low'))
);
--> statement-breakpoint
CREATE TABLE "core"."milestone" (
	"id" text PRIMARY KEY NOT NULL,
	"deliverable_id" text NOT NULL,
	"title" text NOT NULL,
	"date" date NOT NULL,
	"regulatory" boolean NOT NULL,
	"status" "core"."milestone_status" NOT NULL,
	"jira_id" bigint,
	"position" integer NOT NULL,
	"source" "core"."row_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "milestone_jira_id_unique" UNIQUE("jira_id"),
	CONSTRAINT "milestone_position_uq" UNIQUE("position")
);
--> statement-breakpoint
CREATE TABLE "core"."milestone_outcome" (
	"milestone_id" text NOT NULL,
	"position" integer NOT NULL,
	"outcome_id" text NOT NULL,
	CONSTRAINT "milestone_outcome_pk" PRIMARY KEY("milestone_id","position")
);
--> statement-breakpoint
CREATE TABLE "core"."milestone_work_item" (
	"milestone_id" text NOT NULL,
	"position" integer NOT NULL,
	"work_item_key" text NOT NULL,
	CONSTRAINT "milestone_work_item_pk" PRIMARY KEY("milestone_id","position")
);
--> statement-breakpoint
CREATE TABLE "core"."outcome" (
	"id" text PRIMARY KEY NOT NULL,
	"ref" text NOT NULL,
	"deliverable_id" text NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"weight" double precision NOT NULL,
	"due_date" date NOT NULL,
	"reported_status" "core"."outcome_reported_status" NOT NULL,
	"acceptance_owner_id" text NOT NULL,
	"jira_id" bigint,
	"position" integer NOT NULL,
	"source" "core"."row_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "outcome_ref_unique" UNIQUE("ref"),
	CONSTRAINT "outcome_jira_id_unique" UNIQUE("jira_id"),
	CONSTRAINT "outcome_position_uq" UNIQUE("position")
);
--> statement-breakpoint
CREATE TABLE "core"."pdlc_move" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"from" "core"."pdlc_stage_id" NOT NULL,
	"to" "core"."pdlc_stage_id" NOT NULL,
	"direction" "core"."move_direction" NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"actor_kind" "core"."actor_kind" NOT NULL,
	"actor_person_id" text,
	"actor_agent_id" "core"."agent_id",
	"actor_identity_id" text,
	"reason" text,
	"position" integer NOT NULL,
	CONSTRAINT "pdlc_move_position_uq" UNIQUE("run_id","position"),
	CONSTRAINT "pdlc_move_reason_ck" CHECK ("core"."pdlc_move"."direction" <> 'back' OR ("core"."pdlc_move"."reason" IS NOT NULL AND length(btrim("core"."pdlc_move"."reason")) > 0)),
	CONSTRAINT "pdlc_move_actor_ck" CHECK (("core"."pdlc_move"."actor_kind" = 'human' AND "core"."pdlc_move"."actor_person_id" IS NOT NULL AND "core"."pdlc_move"."actor_agent_id" IS NULL AND "core"."pdlc_move"."actor_identity_id" IS NULL)
        OR ("core"."pdlc_move"."actor_kind" = 'agent' AND "core"."pdlc_move"."actor_person_id" IS NULL AND "core"."pdlc_move"."actor_agent_id" IS NOT NULL)
        OR ("core"."pdlc_move"."actor_kind" = 'system' AND "core"."pdlc_move"."actor_person_id" IS NULL AND "core"."pdlc_move"."actor_agent_id" IS NULL AND "core"."pdlc_move"."actor_identity_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "core"."pdlc_review" (
	"run_id" text NOT NULL,
	"stage_id" "core"."pdlc_stage_id" NOT NULL,
	"role_id" "core"."core_role" NOT NULL,
	"state" "core"."review_state" NOT NULL,
	"reviewer_id" text,
	"position" integer NOT NULL,
	CONSTRAINT "pdlc_review_pk" PRIMARY KEY("run_id","stage_id","role_id"),
	CONSTRAINT "pdlc_review_position_uq" UNIQUE("run_id","stage_id","position")
);
--> statement-breakpoint
CREATE TABLE "core"."pdlc_review_decision" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"stage_id" "core"."pdlc_stage_id" NOT NULL,
	"role_id" "core"."core_role" NOT NULL,
	"decision" "core"."review_decision" NOT NULL,
	"reviewer_id" text NOT NULL,
	"decided_at" timestamp with time zone NOT NULL,
	"reason" text,
	"position" integer NOT NULL,
	CONSTRAINT "pdlc_review_decision_position_uq" UNIQUE("run_id","stage_id","role_id","position"),
	CONSTRAINT "pdlc_review_decision_reason_ck" CHECK ("core"."pdlc_review_decision"."decision" <> 'returned' OR ("core"."pdlc_review_decision"."reason" IS NOT NULL AND length(btrim("core"."pdlc_review_decision"."reason")) > 0))
);
--> statement-breakpoint
CREATE TABLE "core"."pdlc_run" (
	"id" text PRIMARY KEY NOT NULL,
	"deliverable_id" text NOT NULL,
	"current_stage" "core"."pdlc_stage_id" NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"position" integer NOT NULL,
	"source" "core"."row_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "pdlc_run_deliverable_id_unique" UNIQUE("deliverable_id"),
	CONSTRAINT "pdlc_run_position_uq" UNIQUE("position")
);
--> statement-breakpoint
CREATE TABLE "core"."pdlc_stage_evidence" (
	"run_id" text NOT NULL,
	"stage_id" "core"."pdlc_stage_id" NOT NULL,
	"position" integer NOT NULL,
	"evidence_id" text NOT NULL,
	CONSTRAINT "pdlc_stage_evidence_pk" PRIMARY KEY("run_id","stage_id","position")
);
--> statement-breakpoint
CREATE TABLE "core"."pdlc_stage_state" (
	"run_id" text NOT NULL,
	"stage_id" "core"."pdlc_stage_id" NOT NULL,
	"status" "core"."pdlc_stage_status" NOT NULL,
	"entered_at" timestamp with time zone,
	"exited_at" timestamp with time zone,
	"agent_run_ids" text[] NOT NULL,
	CONSTRAINT "pdlc_stage_state_pk" PRIMARY KEY("run_id","stage_id")
);
--> statement-breakpoint
CREATE TABLE "core"."pdlc_work_product" (
	"run_id" text NOT NULL,
	"stage_id" "core"."pdlc_stage_id" NOT NULL,
	"position" integer NOT NULL,
	"id" text NOT NULL,
	"state" "core"."work_product_state" NOT NULL,
	"ref_kind" "core"."entity_kind",
	"ref_id" text,
	CONSTRAINT "pdlc_work_product_pk" PRIMARY KEY("run_id","stage_id","position"),
	CONSTRAINT "pdlc_work_product_ref_ck" CHECK (("core"."pdlc_work_product"."ref_kind" IS NULL) = ("core"."pdlc_work_product"."ref_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "core"."person" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"title" text NOT NULL,
	"roles" "core"."person_role"[] NOT NULL,
	"hub_id" text NOT NULL,
	"pod_id" text,
	"initials" text NOT NULL,
	"account_id" text,
	"position" integer NOT NULL,
	"source" "core"."row_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "person_account_id_unique" UNIQUE("account_id"),
	CONSTRAINT "person_position_uq" UNIQUE("position")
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
	"reported_rag" "core"."rag_status" NOT NULL,
	"reported_at" date NOT NULL,
	"planned_start" date NOT NULL,
	"planned_end" date NOT NULL,
	"jira_id" bigint,
	"position" integer NOT NULL,
	"source" "core"."row_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "pm_node_jira_id_unique" UNIQUE("jira_id"),
	CONSTRAINT "pm_node_position_uq" UNIQUE("position")
);
--> statement-breakpoint
CREATE TABLE "core"."pod" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"hub_id" text NOT NULL,
	"focus" text NOT NULL,
	"lead_id" text NOT NULL,
	"position" integer NOT NULL,
	"source" "core"."row_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "pod_position_uq" UNIQUE("position")
);
--> statement-breakpoint
CREATE TABLE "core"."pod_agent_identity" (
	"pod_id" text NOT NULL,
	"position" integer NOT NULL,
	"agent_identity_id" text NOT NULL,
	CONSTRAINT "pod_agent_identity_pk" PRIMARY KEY("pod_id","position")
);
--> statement-breakpoint
CREATE TABLE "core"."pod_member" (
	"pod_id" text NOT NULL,
	"position" integer NOT NULL,
	"person_id" text NOT NULL,
	CONSTRAINT "pod_member_pk" PRIMARY KEY("pod_id","position")
);
--> statement-breakpoint
CREATE TABLE "core"."portfolio" (
	"id" text PRIMARY KEY NOT NULL,
	"ref" text NOT NULL,
	"name" text NOT NULL,
	"description" text NOT NULL,
	"function_id" text NOT NULL,
	"position" integer NOT NULL,
	"source" "core"."row_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "portfolio_ref_unique" UNIQUE("ref"),
	CONSTRAINT "portfolio_position_uq" UNIQUE("position")
);
--> statement-breakpoint
CREATE TABLE "core"."raid_item" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"kind" "core"."raid_kind" NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"deliverable_id" text NOT NULL,
	"owner_id" text,
	"severity" "core"."severity" NOT NULL,
	"status" "core"."raid_status" NOT NULL,
	"created" timestamp with time zone NOT NULL,
	"updated" timestamp with time zone NOT NULL,
	"mitigation_due" date,
	"jira_id" bigint,
	"position" integer NOT NULL,
	"source" "core"."row_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "raid_item_key_unique" UNIQUE("key"),
	CONSTRAINT "raid_item_jira_id_unique" UNIQUE("jira_id"),
	CONSTRAINT "raid_item_position_uq" UNIQUE("position")
);
--> statement-breakpoint
CREATE TABLE "core"."sprint" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"index" integer NOT NULL,
	"start" date NOT NULL,
	"end" date NOT NULL,
	"position" integer NOT NULL,
	"source" "core"."row_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "sprint_position_uq" UNIQUE("position")
);
--> statement-breakpoint
CREATE TABLE "core"."work_item" (
	"key" text PRIMARY KEY NOT NULL,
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
	"labels" text[] NOT NULL,
	"jira_id" bigint,
	"position" integer NOT NULL,
	"source" "core"."row_source" NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "work_item_jira_id_unique" UNIQUE("jira_id"),
	CONSTRAINT "work_item_position_uq" UNIQUE("position")
);
--> statement-breakpoint
CREATE TABLE "sync"."snapshot" (
	"id" text PRIMARY KEY NOT NULL,
	"source_id" text NOT NULL,
	"source_kind" "core"."meta_source_kind" NOT NULL,
	"seed" integer,
	"generated_at" timestamp with time zone NOT NULL,
	"as_of" date NOT NULL,
	"hero_deliverable_id" text NOT NULL,
	"workflow_deliverable_id" text NOT NULL,
	"loaded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sync"."sync_run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"snapshot_id" text NOT NULL,
	"system" "core"."source_system_id" NOT NULL,
	"finished_at" timestamp with time zone NOT NULL,
	"record_count" integer NOT NULL,
	"status" "core"."sync_status" NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "sync_run_position_uq" UNIQUE("snapshot_id","position")
);
--> statement-breakpoint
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
ALTER TABLE "core"."deliverable" ADD CONSTRAINT "deliverable_governance_set_by_id_person_id_fk" FOREIGN KEY ("governance_set_by_id") REFERENCES "core"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."deliverable" ADD CONSTRAINT "deliverable_advice_person_id_person_id_fk" FOREIGN KEY ("advice_person_id") REFERENCES "core"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."deliverable_core_seat" ADD CONSTRAINT "deliverable_core_seat_deliverable_id_deliverable_id_fk" FOREIGN KEY ("deliverable_id") REFERENCES "core"."deliverable"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."deliverable_core_seat" ADD CONSTRAINT "deliverable_core_seat_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "core"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."deliverable_epic" ADD CONSTRAINT "deliverable_epic_deliverable_id_deliverable_id_fk" FOREIGN KEY ("deliverable_id") REFERENCES "core"."deliverable"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."deliverable_hub" ADD CONSTRAINT "deliverable_hub_deliverable_id_deliverable_id_fk" FOREIGN KEY ("deliverable_id") REFERENCES "core"."deliverable"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."deliverable_hub" ADD CONSTRAINT "deliverable_hub_hub_id_hub_id_fk" FOREIGN KEY ("hub_id") REFERENCES "core"."hub"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."dependency" ADD CONSTRAINT "dependency_from_deliverable_id_deliverable_id_fk" FOREIGN KEY ("from_deliverable_id") REFERENCES "core"."deliverable"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."dependency" ADD CONSTRAINT "dependency_to_deliverable_id_deliverable_id_fk" FOREIGN KEY ("to_deliverable_id") REFERENCES "core"."deliverable"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."dependency" ADD CONSTRAINT "dependency_from_hub_id_hub_id_fk" FOREIGN KEY ("from_hub_id") REFERENCES "core"."hub"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."dependency" ADD CONSTRAINT "dependency_to_hub_id_hub_id_fk" FOREIGN KEY ("to_hub_id") REFERENCES "core"."hub"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."evidence" ADD CONSTRAINT "evidence_deliverable_id_deliverable_id_fk" FOREIGN KEY ("deliverable_id") REFERENCES "core"."deliverable"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."evidence" ADD CONSTRAINT "evidence_recorded_by_id_person_id_fk" FOREIGN KEY ("recorded_by_id") REFERENCES "core"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."investment_request" ADD CONSTRAINT "investment_request_portfolio_id_portfolio_id_fk" FOREIGN KEY ("portfolio_id") REFERENCES "core"."portfolio"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."investment_request" ADD CONSTRAINT "investment_request_owner_id_person_id_fk" FOREIGN KEY ("owner_id") REFERENCES "core"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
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
ALTER TABLE "core"."pdlc_review_decision" ADD CONSTRAINT "pdlc_review_decision_reviewer_id_person_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "core"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pdlc_review_decision" ADD CONSTRAINT "pdlc_review_decision_review_fk" FOREIGN KEY ("run_id","stage_id","role_id") REFERENCES "core"."pdlc_review"("run_id","stage_id","role_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pdlc_run" ADD CONSTRAINT "pdlc_run_deliverable_id_deliverable_id_fk" FOREIGN KEY ("deliverable_id") REFERENCES "core"."deliverable"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pdlc_stage_evidence" ADD CONSTRAINT "pdlc_stage_evidence_evidence_id_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "core"."evidence"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pdlc_stage_evidence" ADD CONSTRAINT "pdlc_stage_evidence_stage_fk" FOREIGN KEY ("run_id","stage_id") REFERENCES "core"."pdlc_stage_state"("run_id","stage_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pdlc_stage_state" ADD CONSTRAINT "pdlc_stage_state_run_id_pdlc_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "core"."pdlc_run"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pdlc_work_product" ADD CONSTRAINT "pdlc_work_product_stage_fk" FOREIGN KEY ("run_id","stage_id") REFERENCES "core"."pdlc_stage_state"("run_id","stage_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."person" ADD CONSTRAINT "person_hub_id_hub_id_fk" FOREIGN KEY ("hub_id") REFERENCES "core"."hub"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pm_node" ADD CONSTRAINT "pm_node_parent_id_pm_node_id_fk" FOREIGN KEY ("parent_id") REFERENCES "core"."pm_node"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pm_node" ADD CONSTRAINT "pm_node_investment_request_id_investment_request_id_fk" FOREIGN KEY ("investment_request_id") REFERENCES "core"."investment_request"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pm_node" ADD CONSTRAINT "pm_node_owner_id_person_id_fk" FOREIGN KEY ("owner_id") REFERENCES "core"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pod" ADD CONSTRAINT "pod_hub_id_hub_id_fk" FOREIGN KEY ("hub_id") REFERENCES "core"."hub"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pod" ADD CONSTRAINT "pod_lead_id_person_id_fk" FOREIGN KEY ("lead_id") REFERENCES "core"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pod_agent_identity" ADD CONSTRAINT "pod_agent_identity_pod_id_pod_id_fk" FOREIGN KEY ("pod_id") REFERENCES "core"."pod"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pod_agent_identity" ADD CONSTRAINT "pod_agent_identity_agent_identity_id_agent_identity_id_fk" FOREIGN KEY ("agent_identity_id") REFERENCES "core"."agent_identity"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pod_member" ADD CONSTRAINT "pod_member_pod_id_pod_id_fk" FOREIGN KEY ("pod_id") REFERENCES "core"."pod"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."pod_member" ADD CONSTRAINT "pod_member_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "core"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."raid_item" ADD CONSTRAINT "raid_item_deliverable_id_deliverable_id_fk" FOREIGN KEY ("deliverable_id") REFERENCES "core"."deliverable"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."raid_item" ADD CONSTRAINT "raid_item_owner_id_person_id_fk" FOREIGN KEY ("owner_id") REFERENCES "core"."person"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."work_item" ADD CONSTRAINT "work_item_pod_id_pod_id_fk" FOREIGN KEY ("pod_id") REFERENCES "core"."pod"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."work_item" ADD CONSTRAINT "work_item_hub_id_hub_id_fk" FOREIGN KEY ("hub_id") REFERENCES "core"."hub"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."work_item" ADD CONSTRAINT "work_item_sprint_id_sprint_id_fk" FOREIGN KEY ("sprint_id") REFERENCES "core"."sprint"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync"."sync_run" ADD CONSTRAINT "sync_run_snapshot_id_snapshot_id_fk" FOREIGN KEY ("snapshot_id") REFERENCES "sync"."snapshot"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "acceptance_criterion_outcome_idx" ON "core"."acceptance_criterion" USING btree ("outcome_id") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "deliverable_pm_node_idx" ON "core"."deliverable" USING btree ("pm_node_id") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "deliverable_pod_idx" ON "core"."deliverable" USING btree ("pod_id") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "deliverable_pdlc_stage_idx" ON "core"."deliverable" USING btree ("pdlc_stage") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "deliverable_epic_deliverable_idx" ON "core"."deliverable_epic" USING btree ("deliverable_id");--> statement-breakpoint
CREATE INDEX "dependency_from_idx" ON "core"."dependency" USING btree ("from_deliverable_id") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "dependency_to_idx" ON "core"."dependency" USING btree ("to_deliverable_id") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "evidence_deliverable_stage_idx" ON "core"."evidence" USING btree ("deliverable_id","stage_id") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "evidence_work_item_idx" ON "core"."evidence" USING btree ("work_item_key") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "milestone_deliverable_date_idx" ON "core"."milestone" USING btree ("deliverable_id","date") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "outcome_deliverable_idx" ON "core"."outcome" USING btree ("deliverable_id") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "pm_node_parent_idx" ON "core"."pm_node" USING btree ("parent_id") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "raid_item_deliverable_status_idx" ON "core"."raid_item" USING btree ("deliverable_id","status") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "work_item_deliverable_status_idx" ON "core"."work_item" USING btree ("deliverable_id","status_category") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "work_item_outcome_idx" ON "core"."work_item" USING btree ("outcome_id") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "work_item_sprint_idx" ON "core"."work_item" USING btree ("sprint_id") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "work_item_parent_idx" ON "core"."work_item" USING btree ("parent_key") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "work_item_epic_idx" ON "core"."work_item" USING btree ("epic_key") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "work_item_assignee_idx" ON "core"."work_item" USING btree ("assignee_type","assignee_id") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "sync_run_system_finished_idx" ON "sync"."sync_run" USING btree ("system","finished_at" DESC NULLS LAST) WHERE status = 'succeeded';