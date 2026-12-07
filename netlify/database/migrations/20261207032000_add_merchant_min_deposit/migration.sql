ALTER TABLE "market_settings" ADD COLUMN "merchant_min_deposit" bigint DEFAULT 10000 NOT NULL;--> statement-breakpoint
ALTER TABLE "market_settings" DROP CONSTRAINT IF EXISTS "settings_rates_valid";--> statement-breakpoint
ALTER TABLE "market_settings" ADD CONSTRAINT "settings_rates_valid" CHECK ("id" = 1 and "referral_bps" between 0 and "fee_bps" and "fee_bps" between 0 and 10000 and "merchant_min_deposit" >= 0);
