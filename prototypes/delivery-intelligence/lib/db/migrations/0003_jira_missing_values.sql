ALTER TABLE "core"."dependency" ALTER COLUMN "from_hub_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."dependency" ALTER COLUMN "to_hub_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."evidence" ALTER COLUMN "observed_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."milestone" ALTER COLUMN "date" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."outcome" ALTER COLUMN "weight" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."outcome" ALTER COLUMN "reported_status" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."person" ALTER COLUMN "hub_id" DROP NOT NULL;