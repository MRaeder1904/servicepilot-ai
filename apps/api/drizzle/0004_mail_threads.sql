CREATE TYPE "public"."mail_direction" AS ENUM('IN', 'OUT');--> statement-breakpoint
CREATE TABLE "mail_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"inquiry_id" uuid NOT NULL,
	"direction" "mail_direction" NOT NULL,
	"message_key" text NOT NULL,
	"message_id" text,
	"references" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"from_address" text,
	"from_name" text,
	"reply_to_address" text,
	"reply_to_name" text,
	"to_address" text,
	"to_name" text,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"received_at" timestamp with time zone,
	"mailbox" text NOT NULL,
	"attachment_count" integer DEFAULT 0 NOT NULL,
	"truncated" boolean DEFAULT false NOT NULL,
	"draft_revision" integer,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_messages_message_key_unique" UNIQUE("message_key")
);
--> statement-breakpoint
ALTER TABLE "inquiries" ADD COLUMN "last_follow_up_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mail_messages" ADD CONSTRAINT "mail_messages_inquiry_id_inquiries_id_fk" FOREIGN KEY ("inquiry_id") REFERENCES "public"."inquiries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_messages" ADD CONSTRAINT "mail_messages_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mail_messages_inquiry_idx" ON "mail_messages" USING btree ("inquiry_id","created_at");--> statement-breakpoint
CREATE INDEX "mail_messages_message_id_idx" ON "mail_messages" USING btree ("message_id");
--> statement-breakpoint
-- Data from inquiry_emails (one row per inquiry): the received e-mail becomes the first IN message
-- of the conversation; its text is the inquiry text that was taken over.
INSERT INTO "mail_messages" ("inquiry_id", "direction", "message_key", "message_id", "references", "from_address", "from_name", "reply_to_address", "reply_to_name", "subject", "body", "received_at", "mailbox", "attachment_count", "truncated", "created_at")
SELECT e."inquiry_id", 'IN', e."message_key", e."message_id", e."references", e."from_address", e."from_name", e."reply_to_address", e."reply_to_name", e."original_subject", i."message", e."received_at", e."mailbox", e."attachment_count", e."truncated", e."created_at"
FROM "inquiry_emails" e
JOIN "inquiries" i ON i."id" = e."inquiry_id";
--> statement-breakpoint
-- A reply draft already stored in the mailbox becomes an OUT message with exactly the approved text.
-- The sender was not recorded in inquiry_emails and stays empty for these rows.
INSERT INTO "mail_messages" ("inquiry_id", "direction", "message_key", "message_id", "references", "to_address", "to_name", "subject", "body", "mailbox", "draft_revision", "created_by", "created_at")
SELECT e."inquiry_id", 'OUT', e."draft_message_id", e."draft_message_id",
  CASE WHEN e."message_id" IS NULL THEN e."references" ELSE e."references" || jsonb_build_array(e."message_id") END,
  COALESCE(e."reply_to_address", e."from_address"),
  CASE WHEN e."reply_to_address" IS NULL THEN e."from_name" ELSE e."reply_to_name" END,
  CASE
    WHEN btrim(e."original_subject") = '' THEN 'Ihre Anfrage'
    WHEN e."original_subject" ~* '^\s*(re|aw)\s*:' THEN e."original_subject"
    ELSE 'Re: ' || e."original_subject"
  END,
  COALESCE(a."text", ''), COALESCE(e."draft_folder", ''), e."draft_saved_revision", e."draft_saved_by", COALESCE(e."draft_saved_at", now())
FROM "inquiry_emails" e
LEFT JOIN LATERAL (
  SELECT ap."text" FROM "approvals" ap
  WHERE ap."inquiry_id" = e."inquiry_id" AND ap."revision" = e."draft_saved_revision"
  ORDER BY ap."approved_at" DESC
  LIMIT 1
) a ON true
WHERE e."draft_message_id" IS NOT NULL;
