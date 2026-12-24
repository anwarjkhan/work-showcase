CREATE TABLE "sync"."backfill_position" (
	"project_key" text PRIMARY KEY NOT NULL,
	"first_run_id" uuid NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"phase" text NOT NULL,
	"after_issue_id" bigint DEFAULT 0 NOT NULL,
	"catch_up_from" timestamp with time zone,
	"catch_up_started_at" timestamp with time zone,
	"after_history_id" bigint DEFAULT 0 NOT NULL,
	"pages" integer DEFAULT 0 NOT NULL,
	"paused_run_id" uuid,
	"completed_at" timestamp with time zone,
	CONSTRAINT "backfill_position_phase_ck" CHECK ("sync"."backfill_position"."phase" in ('issues','catch-up','histories','core'))
);
--> statement-breakpoint
CREATE TABLE "sync"."budget_use" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid,
	"mode" text NOT NULL,
	"reserved_at" timestamp with time zone NOT NULL,
	"points_reserved" integer NOT NULL,
	"points_used" integer,
	"released_at" timestamp with time zone,
	CONSTRAINT "budget_use_mode_ck" CHECK ("sync"."budget_use"."mode" in ('backfill','incremental','reconcile','accept','dry-run')),
	CONSTRAINT "budget_use_reserved_ck" CHECK ("sync"."budget_use"."points_reserved" > 0),
	CONSTRAINT "budget_use_used_ck" CHECK ("sync"."budget_use"."points_used" >= 0)
);
--> statement-breakpoint
CREATE INDEX "budget_use_reserved_idx" ON "sync"."budget_use" USING btree ("reserved_at");