ALTER TABLE "sync"."sync_run" ADD COLUMN "project_keys" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
CREATE INDEX "sync_run_project_keys_idx" ON "sync"."sync_run" USING gin ("project_keys");--> statement-breakpoint
UPDATE "sync"."sync_run" SET "status" = 'failed', "finished_at" = "started_at", "errors" = '[{"code":"interrupted","message":"The last Jira sync was interrupted."}]'::jsonb WHERE "status" = 'running';
