CREATE TYPE "public"."inquiry_source" AS ENUM('MANUAL', 'EMAIL');--> statement-breakpoint
CREATE TABLE "inquiry_emails" (
	"inquiry_id" uuid PRIMARY KEY NOT NULL,
	"message_key" text NOT NULL,
	"message_id" text,
	"references" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"from_address" text NOT NULL,
	"from_name" text,
	"reply_to_address" text,
	"reply_to_name" text,
	"original_subject" text NOT NULL,
	"received_at" timestamp with time zone,
	"mailbox" text NOT NULL,
	"attachment_count" integer DEFAULT 0 NOT NULL,
	"truncated" boolean DEFAULT false NOT NULL,
	"draft_saved_at" timestamp with time zone,
	"draft_saved_revision" integer,
	"draft_saved_by" uuid,
	"draft_folder" text,
	"draft_message_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inquiry_emails_message_key_unique" UNIQUE("message_key")
);
--> statement-breakpoint
ALTER TABLE "inquiries" ALTER COLUMN "created_by" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "inquiries" ADD COLUMN "source" "inquiry_source" DEFAULT 'MANUAL' NOT NULL;--> statement-breakpoint
ALTER TABLE "inquiry_emails" ADD CONSTRAINT "inquiry_emails_inquiry_id_inquiries_id_fk" FOREIGN KEY ("inquiry_id") REFERENCES "public"."inquiries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inquiry_emails" ADD CONSTRAINT "inquiry_emails_draft_saved_by_users_id_fk" FOREIGN KEY ("draft_saved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;