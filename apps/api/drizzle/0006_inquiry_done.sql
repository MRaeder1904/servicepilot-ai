CREATE TYPE "public"."inquiry_resolution" AS ENUM('ANSWERED', 'NO_ANSWER');--> statement-breakpoint
ALTER TYPE "public"."inquiry_status" ADD VALUE 'DONE';--> statement-breakpoint
ALTER TABLE "inquiries" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "inquiries" ADD COLUMN "closed_by" uuid;--> statement-breakpoint
ALTER TABLE "inquiries" ADD COLUMN "resolution" "inquiry_resolution";--> statement-breakpoint
ALTER TABLE "inquiries" ADD COLUMN "close_note" text;--> statement-breakpoint
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;