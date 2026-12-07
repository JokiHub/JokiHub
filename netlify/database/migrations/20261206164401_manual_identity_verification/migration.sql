ALTER TABLE "accounts" ADD COLUMN "kyc_document" uuid;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "kyc_document_type" text;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "kyc_rejection" text;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "kyc_reviewer_id" uuid;--> statement-breakpoint
CREATE INDEX "account_kyc_queue_idx" ON "accounts" ("kyc_updated") WHERE "kyc" = 'pending' and "kyc_document" is not null;
