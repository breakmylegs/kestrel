ALTER TABLE "krisp_webhook_event" ADD COLUMN "payload_enc" text;--> statement-breakpoint
ALTER TABLE "krisp_webhook_event" ADD COLUMN "payload_expires_at" timestamp with time zone;