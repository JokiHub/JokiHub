ALTER TABLE "accounts" ADD COLUMN "whatsapp" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "telegram" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "deposit_fee_bps" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "withdrawal_fee_bps" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "last_alert_id" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "transaction_pending_expiry_idx" ON "transactions" ("expires_at") WHERE "status" = 'pending';--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "account_merchant_fees_valid" CHECK ("deposit_fee_bps" between 0 and 5000 and "withdrawal_fee_bps" between 0 and 5000);
