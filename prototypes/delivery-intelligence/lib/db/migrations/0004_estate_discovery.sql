CREATE SCHEMA "estate";
--> statement-breakpoint
CREATE TABLE "estate"."approved_map" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site" text NOT NULL,
	"fingerprint" text NOT NULL,
	"item_kind" text NOT NULL,
	"issue_type" text DEFAULT '' NOT NULL,
	"template_item" text NOT NULL,
	"candidate" text NOT NULL,
	"approved_by" text NOT NULL,
	"approved_at" timestamp with time zone NOT NULL,
	"lapsed_at" timestamp with time zone,
	CONSTRAINT "approved_map_item_kind_ck" CHECK ("estate"."approved_map"."item_kind" IN ('issue-type', 'field', 'status', 'link-type')),
	CONSTRAINT "approved_map_fingerprint_ck" CHECK ("estate"."approved_map"."fingerprint" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "approved_map_issue_type_ck" CHECK (("estate"."approved_map"."issue_type" <> '') = ("estate"."approved_map"."item_kind" = 'status')),
	CONSTRAINT "approved_map_person_ck" CHECK (btrim("estate"."approved_map"."approved_by") <> '')
);
--> statement-breakpoint
CREATE TABLE "estate"."configuration" (
	"run_id" uuid NOT NULL,
	"fingerprint" text NOT NULL,
	"short_id" text NOT NULL,
	"resolved" jsonb NOT NULL,
	"class" text,
	"reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "configuration_pk" PRIMARY KEY("run_id","fingerprint"),
	CONSTRAINT "configuration_short_id_uq" UNIQUE("run_id","short_id"),
	CONSTRAINT "configuration_fingerprint_ck" CHECK ("estate"."configuration"."fingerprint" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "configuration_short_id_ck" CHECK ("estate"."configuration"."short_id" ~ '^cfg-[0-9a-f]{4,64}$' AND starts_with("estate"."configuration"."fingerprint", substr("estate"."configuration"."short_id", 5))),
	CONSTRAINT "configuration_class_ck" CHECK ("estate"."configuration"."class" IN ('not-assessed', 'remediable', 'mappable', 'conformant'))
);
--> statement-breakpoint
CREATE TABLE "estate"."dimension_score" (
	"run_id" uuid NOT NULL,
	"fingerprint" text NOT NULL,
	"dimension" text NOT NULL,
	"total" numeric(10, 2),
	"items" integer,
	CONSTRAINT "dimension_score_pk" PRIMARY KEY("run_id","fingerprint","dimension"),
	CONSTRAINT "dimension_score_dimension_ck" CHECK ("estate"."dimension_score"."dimension" IN ('issue-types', 'hierarchy', 'fields', 'workflows', 'links', 'screens')),
	CONSTRAINT "dimension_score_read_ck" CHECK (("estate"."dimension_score"."total" IS NULL) = ("estate"."dimension_score"."items" IS NULL)),
	CONSTRAINT "dimension_score_total_ck" CHECK ("estate"."dimension_score"."total" >= 0 AND "estate"."dimension_score"."total" <= "estate"."dimension_score"."items")
);
--> statement-breakpoint
CREATE TABLE "estate"."gap" (
	"run_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"fingerprint" text,
	"project_id" text,
	"dimension" text NOT NULL,
	"kind" text NOT NULL,
	"item" text NOT NULL,
	"issue_types" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"found" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"action" text NOT NULL,
	CONSTRAINT "gap_pk" PRIMARY KEY("run_id","position"),
	CONSTRAINT "gap_dimension_ck" CHECK ("estate"."gap"."dimension" IN ('issue-types', 'hierarchy', 'fields', 'workflows', 'links', 'screens', 'usage')),
	CONSTRAINT "gap_kind_ck" CHECK ("estate"."gap"."kind" IN ('missing', 'wrong', 'absorbed', 'ambiguous', 'low-usage')),
	CONSTRAINT "gap_usage_ck" CHECK (("estate"."gap"."dimension" = 'usage') = ("estate"."gap"."kind" = 'low-usage')),
	CONSTRAINT "gap_owner_ck" CHECK (("estate"."gap"."project_id" IS NOT NULL) = ("estate"."gap"."dimension" = 'usage') AND ("estate"."gap"."fingerprint" IS NOT NULL) = ("estate"."gap"."dimension" <> 'usage'))
);
--> statement-breakpoint
CREATE TABLE "estate"."gap_target" (
	"run_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"kind" text NOT NULL,
	"external_id" text NOT NULL,
	"project_id" text NOT NULL,
	CONSTRAINT "gap_target_pk" PRIMARY KEY("run_id","position","kind","external_id","project_id"),
	CONSTRAINT "gap_target_kind_ck" CHECK ("estate"."gap_target"."kind" IN ('issue-type-scheme', 'workflow-scheme', 'workflow', 'field-scheme', 'field', 'issue-type-screen-scheme', 'screen-scheme', 'screen', 'site', 'field-context'))
);
--> statement-breakpoint
CREATE TABLE "estate"."project" (
	"run_id" uuid NOT NULL,
	"project_id" text NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"style" text NOT NULL,
	"silo" text,
	"lead_account_id" text,
	"archived" boolean,
	"issue_count" integer,
	"epic_level_count" integer,
	"extra_type_count" integer,
	"board_count" integer,
	"last_issue_update" timestamp with time zone,
	"class" text,
	"reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"gone_at" timestamp with time zone,
	CONSTRAINT "project_pk" PRIMARY KEY("run_id","project_id"),
	CONSTRAINT "project_style_ck" CHECK ("estate"."project"."style" IN ('company', 'team')),
	CONSTRAINT "project_class_ck" CHECK ("estate"."project"."class" IN ('incompatible', 'not-assessed', 'remediable', 'mappable', 'conformant')),
	CONSTRAINT "project_counts_ck" CHECK ("estate"."project"."issue_count" >= 0 AND "estate"."project"."epic_level_count" >= 0 AND "estate"."project"."extra_type_count" >= 0 AND "estate"."project"."board_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "estate"."project_configuration" (
	"run_id" uuid NOT NULL,
	"project_id" text NOT NULL,
	"fingerprint" text NOT NULL,
	CONSTRAINT "project_configuration_pk" PRIMARY KEY("run_id","project_id")
);
--> statement-breakpoint
CREATE TABLE "estate"."project_scheme" (
	"run_id" uuid NOT NULL,
	"project_id" text NOT NULL,
	"kind" text NOT NULL,
	"external_id" text NOT NULL,
	CONSTRAINT "project_scheme_pk" PRIMARY KEY("run_id","project_id","kind","external_id")
);
--> statement-breakpoint
CREATE TABLE "estate"."scan_run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site" text NOT NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"based_on" uuid,
	"project_key" text,
	"template_version" text NOT NULL,
	"fingerprint_version" integer NOT NULL,
	"request_budget" integer NOT NULL,
	"request_count" integer DEFAULT 0 NOT NULL,
	"errors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "scan_run_kind_ck" CHECK ("estate"."scan_run"."kind" IN ('full', 'delta', 'project')),
	CONSTRAINT "scan_run_status_ck" CHECK ("estate"."scan_run"."status" IN ('running', 'complete', 'partial', 'failed')),
	CONSTRAINT "scan_run_finished_ck" CHECK (("estate"."scan_run"."finished_at" IS NULL) = ("estate"."scan_run"."status" = 'running')),
	CONSTRAINT "scan_run_based_on_ck" CHECK ("estate"."scan_run"."based_on" IS NULL OR "estate"."scan_run"."kind" = 'delta'),
	CONSTRAINT "scan_run_project_ck" CHECK (("estate"."scan_run"."project_key" IS NOT NULL) = ("estate"."scan_run"."kind" = 'project')),
	CONSTRAINT "scan_run_budget_ck" CHECK ("estate"."scan_run"."request_budget" > 0 AND "estate"."scan_run"."request_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "estate"."scan_unit" (
	"run_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"external_id" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"reason" text,
	CONSTRAINT "scan_unit_pk" PRIMARY KEY("run_id","kind","external_id"),
	CONSTRAINT "scan_unit_state_ck" CHECK ("estate"."scan_unit"."state" IN ('pending', 'done', 'not-read')),
	CONSTRAINT "scan_unit_reason_ck" CHECK (("estate"."scan_unit"."reason" IS NOT NULL) = ("estate"."scan_unit"."state" = 'not-read'))
);
--> statement-breakpoint
CREATE TABLE "estate"."scheme" (
	"run_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"external_id" text NOT NULL,
	"name" text,
	"raw" jsonb,
	"content_hash" text,
	CONSTRAINT "scheme_pk" PRIMARY KEY("run_id","kind","external_id"),
	CONSTRAINT "scheme_kind_ck" CHECK ("estate"."scheme"."kind" IN ('issue-type-scheme', 'workflow-scheme', 'workflow', 'field-scheme', 'field', 'issue-type-screen-scheme', 'screen-scheme', 'screen', 'site')),
	CONSTRAINT "scheme_read_ck" CHECK (("estate"."scheme"."raw" IS NULL) = ("estate"."scheme"."content_hash" IS NULL)),
	CONSTRAINT "scheme_hash_ck" CHECK ("estate"."scheme"."content_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "estate"."suggested_map" (
	"run_id" uuid NOT NULL,
	"fingerprint" text NOT NULL,
	"item_kind" text NOT NULL,
	"issue_type" text DEFAULT '' NOT NULL,
	"template_item" text NOT NULL,
	"candidate" text NOT NULL,
	"match" text NOT NULL,
	CONSTRAINT "suggested_map_pk" PRIMARY KEY("run_id","fingerprint","item_kind","issue_type","template_item","candidate"),
	CONSTRAINT "suggested_map_item_kind_ck" CHECK ("estate"."suggested_map"."item_kind" IN ('issue-type', 'field', 'status', 'link-type')),
	CONSTRAINT "suggested_map_match_ck" CHECK ("estate"."suggested_map"."match" IN ('same-words', 'alias', 'similar')),
	CONSTRAINT "suggested_map_issue_type_ck" CHECK (("estate"."suggested_map"."issue_type" <> '') = ("estate"."suggested_map"."item_kind" = 'status'))
);
--> statement-breakpoint
CREATE TABLE "estate"."usage_count" (
	"run_id" uuid NOT NULL,
	"project_id" text NOT NULL,
	"field" text NOT NULL,
	"filled" integer,
	"total" integer,
	CONSTRAINT "usage_count_pk" PRIMARY KEY("run_id","project_id","field"),
	CONSTRAINT "usage_count_ck" CHECK (("estate"."usage_count"."filled" IS NULL) = ("estate"."usage_count"."total" IS NULL) AND "estate"."usage_count"."filled" >= 0 AND "estate"."usage_count"."total" >= 0)
);
--> statement-breakpoint
ALTER TABLE "estate"."configuration" ADD CONSTRAINT "configuration_run_id_scan_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "estate"."scan_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estate"."dimension_score" ADD CONSTRAINT "dimension_score_run_id_scan_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "estate"."scan_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estate"."dimension_score" ADD CONSTRAINT "dimension_score_configuration_fk" FOREIGN KEY ("run_id","fingerprint") REFERENCES "estate"."configuration"("run_id","fingerprint") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estate"."gap" ADD CONSTRAINT "gap_run_id_scan_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "estate"."scan_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estate"."gap" ADD CONSTRAINT "gap_configuration_fk" FOREIGN KEY ("run_id","fingerprint") REFERENCES "estate"."configuration"("run_id","fingerprint") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estate"."gap" ADD CONSTRAINT "gap_project_fk" FOREIGN KEY ("run_id","project_id") REFERENCES "estate"."project"("run_id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estate"."gap_target" ADD CONSTRAINT "gap_target_run_id_scan_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "estate"."scan_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estate"."gap_target" ADD CONSTRAINT "gap_target_gap_fk" FOREIGN KEY ("run_id","position") REFERENCES "estate"."gap"("run_id","position") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estate"."gap_target" ADD CONSTRAINT "gap_target_project_fk" FOREIGN KEY ("run_id","project_id") REFERENCES "estate"."project"("run_id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estate"."project" ADD CONSTRAINT "project_run_id_scan_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "estate"."scan_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estate"."project_configuration" ADD CONSTRAINT "project_configuration_run_id_scan_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "estate"."scan_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estate"."project_configuration" ADD CONSTRAINT "project_configuration_project_fk" FOREIGN KEY ("run_id","project_id") REFERENCES "estate"."project"("run_id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estate"."project_configuration" ADD CONSTRAINT "project_configuration_configuration_fk" FOREIGN KEY ("run_id","fingerprint") REFERENCES "estate"."configuration"("run_id","fingerprint") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estate"."project_scheme" ADD CONSTRAINT "project_scheme_run_id_scan_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "estate"."scan_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estate"."project_scheme" ADD CONSTRAINT "project_scheme_project_fk" FOREIGN KEY ("run_id","project_id") REFERENCES "estate"."project"("run_id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estate"."project_scheme" ADD CONSTRAINT "project_scheme_scheme_fk" FOREIGN KEY ("run_id","kind","external_id") REFERENCES "estate"."scheme"("run_id","kind","external_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estate"."scan_run" ADD CONSTRAINT "scan_run_based_on_scan_run_id_fk" FOREIGN KEY ("based_on") REFERENCES "estate"."scan_run"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estate"."scan_unit" ADD CONSTRAINT "scan_unit_run_id_scan_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "estate"."scan_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estate"."scheme" ADD CONSTRAINT "scheme_run_id_scan_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "estate"."scan_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estate"."suggested_map" ADD CONSTRAINT "suggested_map_run_id_scan_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "estate"."scan_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estate"."suggested_map" ADD CONSTRAINT "suggested_map_configuration_fk" FOREIGN KEY ("run_id","fingerprint") REFERENCES "estate"."configuration"("run_id","fingerprint") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estate"."usage_count" ADD CONSTRAINT "usage_count_run_id_scan_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "estate"."scan_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "estate"."usage_count" ADD CONSTRAINT "usage_count_project_fk" FOREIGN KEY ("run_id","project_id") REFERENCES "estate"."project"("run_id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "approved_map_item_uq" ON "estate"."approved_map" USING btree ("site","fingerprint","item_kind","issue_type","template_item") WHERE lapsed_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "approved_map_candidate_uq" ON "estate"."approved_map" USING btree ("site","fingerprint","item_kind","issue_type","candidate") WHERE lapsed_at IS NULL;--> statement-breakpoint
CREATE INDEX "gap_fingerprint_idx" ON "estate"."gap" USING btree ("run_id","fingerprint");--> statement-breakpoint
CREATE INDEX "gap_target_thing_idx" ON "estate"."gap_target" USING btree ("run_id","kind","external_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_key_uq" ON "estate"."project" USING btree ("run_id","key") WHERE gone_at IS NULL;--> statement-breakpoint
CREATE INDEX "project_configuration_fingerprint_idx" ON "estate"."project_configuration" USING btree ("run_id","fingerprint");--> statement-breakpoint
CREATE INDEX "project_scheme_scheme_idx" ON "estate"."project_scheme" USING btree ("run_id","kind","external_id");--> statement-breakpoint
CREATE INDEX "scan_run_current_idx" ON "estate"."scan_run" USING btree ("site","finished_at" DESC NULLS LAST) WHERE status = 'complete' AND kind <> 'project';