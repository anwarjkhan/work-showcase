ALTER TABLE "core"."pdlc_work_product" ADD COLUMN "issue_key" text;--> statement-breakpoint
ALTER TABLE "core"."pdlc_work_product" ADD COLUMN "owner_id" text;--> statement-breakpoint
ALTER TABLE "core"."pdlc_work_product" ADD COLUMN "document_link" text;--> statement-breakpoint
ALTER TABLE "core"."pdlc_work_product" ADD CONSTRAINT "pdlc_work_product_owner_id_person_id_fk" FOREIGN KEY ("owner_id") REFERENCES "core"."person"("id") ON DELETE no action ON UPDATE no action;