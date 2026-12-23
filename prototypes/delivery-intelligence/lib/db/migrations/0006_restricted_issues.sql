CREATE TABLE "sync"."held_release" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pdlc_run_id" text NOT NULL,
	"stage_id" text NOT NULL,
	"slot_kind" text NOT NULL,
	"slot" text NOT NULL,
	"ceiling" text NOT NULL,
	"held_at" timestamp with time zone NOT NULL,
	"released_by" text NOT NULL,
	"reason" text NOT NULL,
	"released_at" timestamp with time zone NOT NULL,
	CONSTRAINT "held_release_reason_ck" CHECK (length(btrim("sync"."held_release"."reason")) >= 10)
);
--> statement-breakpoint
CREATE TABLE "sync"."held_slot" (
	"pdlc_run_id" text NOT NULL,
	"stage_id" text NOT NULL,
	"slot_kind" text NOT NULL,
	"slot" text NOT NULL,
	"ceiling" text NOT NULL,
	"held_at" timestamp with time zone NOT NULL,
	CONSTRAINT "held_slot_pk" PRIMARY KEY("pdlc_run_id","stage_id","slot_kind","slot"),
	CONSTRAINT "held_slot_kind_ck" CHECK ("sync"."held_slot"."slot_kind" in ('review', 'work-product'))
);
--> statement-breakpoint
CREATE TABLE "sync"."scrub_marker" (
	"name" text PRIMARY KEY NOT NULL,
	"applied_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sync"."withheld_ref" (
	"ref_hash" text PRIMARY KEY NOT NULL,
	"since" timestamp with time zone NOT NULL
);
--> statement-breakpoint
-- Every release of a hold stays as written (packet 13, 6.4; test R33). The firm's database permissions can enforce the same.
CREATE FUNCTION "sync"."held_release_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	RAISE EXCEPTION 'sync.held_release is append-only: a release is never changed or removed.' USING ERRCODE = 'insufficient_privilege';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "held_release_append_only" BEFORE UPDATE OR DELETE ON "sync"."held_release" FOR EACH ROW EXECUTE FUNCTION "sync"."held_release_append_only"();
