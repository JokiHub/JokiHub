ALTER TABLE "accounts" ADD COLUMN "kyc_full_name" text;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "kyc_address" text;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "kyc_postal_code" text;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "kyc_nik" text;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "merchant_min_deposit" bigint DEFAULT 10000 NOT NULL;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "merchant_min_withdrawal" bigint DEFAULT 10000 NOT NULL;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "account_merchant_minimums_valid" CHECK ("merchant_min_deposit" >= 10000 and "merchant_min_withdrawal" >= 10000);--> statement-breakpoint
CREATE UNIQUE INDEX "account_kyc_nik_unique" ON "accounts" ("kyc_nik") WHERE "kyc_nik" is not null;
