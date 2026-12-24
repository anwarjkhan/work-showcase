CREATE TABLE "sync"."held_release" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pdlc_run_id" text NOT NULL,
	"stage_id" text NOT NULL,
	"slot_kind" text NOT NULL,
	"slot" text NOT NULL,
	"ceiling" text NOT NULL,
	"held_at" timestamp with time zone NOT NULL,
	"released_by" text NOT NULL,
	"basis" text NOT NULL,
	"reason" text NOT NULL,
	"released_at" timestamp with time zone NOT NULL,
	CONSTRAINT "held_release_reason_ck" CHECK (length(btrim("sync"."held_release"."reason")) >= 10),
	CONSTRAINT "held_release_basis_ck" CHECK ("sync"."held_release"."basis" in ('gate-seat', 'product-owner'))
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
--> statement-breakpoint
-- A row trigger does not fire on TRUNCATE, so a statement trigger refuses that too (review 13.1, S3). The table's owner can still drop either trigger; only the firm's database permissions close that.
CREATE TRIGGER "held_release_no_truncate" BEFORE TRUNCATE ON "sync"."held_release" FOR EACH STATEMENT EXECUTE FUNCTION "sync"."held_release_append_only"();
--> statement-breakpoint
-- A hold goes only with a release recorded in held_release, or with its deliverable's PDLC run (a purge of the deliverable itself). Review 13.1, minor.
CREATE FUNCTION "sync"."held_slot_delete_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF EXISTS (SELECT 1 FROM "sync"."held_release" r WHERE r.pdlc_run_id = OLD.pdlc_run_id AND r.stage_id = OLD.stage_id AND r.slot_kind = OLD.slot_kind AND r.slot = OLD.slot AND r.held_at = OLD.held_at)
		OR NOT EXISTS (SELECT 1 FROM "core"."pdlc_run" p WHERE p.id = OLD.pdlc_run_id) THEN
		RETURN OLD;
	END IF;
	RAISE EXCEPTION 'sync.held_slot: a hold goes only with a release that npm run sync:held records.' USING ERRCODE = 'insufficient_privilege';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "held_slot_delete_guard" BEFORE DELETE ON "sync"."held_slot" FOR EACH ROW EXECUTE FUNCTION "sync"."held_slot_delete_guard"();
