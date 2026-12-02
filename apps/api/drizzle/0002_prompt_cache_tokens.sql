ALTER TABLE "analysis_runs" ADD COLUMN "cached_input_tokens" integer;--> statement-breakpoint
ALTER TABLE "analysis_runs" ADD COLUMN "cache_write_tokens" integer;--> statement-breakpoint
ALTER TABLE "eval_results" ADD COLUMN "cached_input_tokens" integer;--> statement-breakpoint
ALTER TABLE "eval_results" ADD COLUMN "cache_write_tokens" integer;