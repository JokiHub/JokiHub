CREATE TYPE "transaction_kind" AS ENUM('order', 'deposit', 'withdrawal', 'merchant_deposit', 'merchant_withdrawal');--> statement-breakpoint
CREATE TYPE "account_role" AS ENUM('user', 'booster', 'merchant', 'assistant');--> statement-breakpoint
CREATE TYPE "transaction_status" AS ENUM('pending', 'active', 'confirmation', 'disputed', 'completed', 'cancelled');--> statement-breakpoint
CREATE TYPE "verification" AS ENUM('unverified', 'pending', 'approved', 'rejected');--> statement-breakpoint
CREATE TABLE "accounts" (
	"id" uuid PRIMARY KEY,
	"email" text NOT NULL UNIQUE,
	"name" text NOT NULL,
	"slug" text NOT NULL UNIQUE,
	"bio" text DEFAULT '' NOT NULL,
	"role" "account_role" DEFAULT 'user'::"account_role" NOT NULL,
	"suspended" boolean DEFAULT false NOT NULL,
	"kyc" "verification" DEFAULT 'unverified'::"verification" NOT NULL,
	"kyc_updated" timestamp with time zone,
	"referral_code" text NOT NULL UNIQUE,
	"referred_by" uuid,
	"bank" text DEFAULT '' NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"advertised" boolean DEFAULT false NOT NULL,
	"available" bigint DEFAULT 0 NOT NULL,
	"held" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_positive_money" CHECK ("available" >= 0 and "held" >= 0)
);
--> statement-breakpoint
CREATE TABLE "activity" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "activity_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"account_id" uuid NOT NULL,
	"transaction_id" uuid,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"transaction_id" uuid NOT NULL,
	"account_id" uuid,
	"event" text NOT NULL,
	"available_delta" bigint DEFAULT 0 NOT NULL,
	"held_delta" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "listings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"seller_id" uuid NOT NULL,
	"game" text NOT NULL,
	"category" text NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"price" bigint DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "listing_positive_price" CHECK ("price" > 0)
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"transaction_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reviews" (
	"transaction_id" uuid PRIMARY KEY,
	"buyer_id" uuid NOT NULL,
	"seller_id" uuid NOT NULL,
	"rating" integer NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "review_rating_valid" CHECK ("rating" between 1 and 5)
);
--> statement-breakpoint
CREATE TABLE "market_settings" (
	"id" integer PRIMARY KEY DEFAULT 1,
	"fee_bps" integer DEFAULT 1000 NOT NULL,
	"referral_bps" integer DEFAULT 500 NOT NULL,
	"cash_enabled" boolean DEFAULT false NOT NULL,
	"bank" text DEFAULT '' NOT NULL,
	"promo" text DEFAULT 'Ajak teman, dapatkan komisi referral hingga 5%.' NOT NULL,
	CONSTRAINT "settings_rates_valid" CHECK ("id" = 1 and "referral_bps" between 0 and "fee_bps" and "fee_bps" between 0 and 10000)
);
--> statement-breakpoint
CREATE TABLE "tickets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"account_id" uuid NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"reply" text DEFAULT '' NOT NULL,
	"closed" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"request_key" uuid NOT NULL,
	"kind" "transaction_kind" NOT NULL,
	"status" "transaction_status" DEFAULT 'pending'::"transaction_status" NOT NULL,
	"requester_id" uuid NOT NULL,
	"partner_id" uuid,
	"listing_id" uuid,
	"title" text NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"amount" bigint DEFAULT 0 NOT NULL,
	"holder_id" uuid,
	"beneficiary_id" uuid,
	"fee" bigint DEFAULT 0 NOT NULL,
	"commission" bigint DEFAULT 0 NOT NULL,
	"referrer_id" uuid,
	"bank" text DEFAULT '' NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"proof_type" text,
	"proof_digest" text,
	"proof_reviewed_at" timestamp with time zone,
	"bank_reference" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transaction_money_valid" CHECK ("amount" > 0 and "fee" between 0 and "amount" and "commission" between 0 and "fee")
);
--> statement-breakpoint
CREATE INDEX "account_referrer_idx" ON "accounts" ("referred_by");--> statement-breakpoint
CREATE INDEX "activity_recipient_idx" ON "activity" ("account_id","id");--> statement-breakpoint
CREATE INDEX "ledger_account_idx" ON "ledger" ("account_id");--> statement-breakpoint
CREATE INDEX "ledger_transaction_idx" ON "ledger" ("transaction_id");--> statement-breakpoint
CREATE INDEX "listings_seller_idx" ON "listings" ("seller_id");--> statement-breakpoint
CREATE INDEX "messages_transaction_idx" ON "messages" ("transaction_id","created_at");--> statement-breakpoint
CREATE INDEX "review_seller_idx" ON "reviews" ("seller_id");--> statement-breakpoint
CREATE INDEX "ticket_account_idx" ON "tickets" ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "transaction_request_unique" ON "transactions" ("requester_id","request_key");--> statement-breakpoint
CREATE UNIQUE INDEX "transaction_order_active_unique" ON "transactions" ("requester_id","listing_id") WHERE "kind" = 'order' and "status" not in ('completed', 'cancelled');--> statement-breakpoint
CREATE UNIQUE INDEX "transaction_cash_active_unique" ON "transactions" ("requester_id","kind") WHERE "kind" <> 'order' and "status" not in ('completed', 'cancelled');--> statement-breakpoint
CREATE UNIQUE INDEX "transaction_proof_unique" ON "transactions" ("proof_digest");--> statement-breakpoint
CREATE UNIQUE INDEX "transaction_bank_reference_unique" ON "transactions" ("bank_reference");--> statement-breakpoint
CREATE INDEX "transaction_partner_idx" ON "transactions" ("partner_id");--> statement-breakpoint
ALTER TABLE "activity" ADD CONSTRAINT "activity_account_id_accounts_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id");--> statement-breakpoint
ALTER TABLE "activity" ADD CONSTRAINT "activity_transaction_id_transactions_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id");--> statement-breakpoint
ALTER TABLE "ledger" ADD CONSTRAINT "ledger_transaction_id_transactions_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id");--> statement-breakpoint
ALTER TABLE "ledger" ADD CONSTRAINT "ledger_account_id_accounts_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id");--> statement-breakpoint
ALTER TABLE "listings" ADD CONSTRAINT "listings_seller_id_accounts_id_fkey" FOREIGN KEY ("seller_id") REFERENCES "accounts"("id");--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_transaction_id_transactions_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id");--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_author_id_accounts_id_fkey" FOREIGN KEY ("author_id") REFERENCES "accounts"("id");--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_transaction_id_transactions_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id");--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_buyer_id_accounts_id_fkey" FOREIGN KEY ("buyer_id") REFERENCES "accounts"("id");--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_seller_id_accounts_id_fkey" FOREIGN KEY ("seller_id") REFERENCES "accounts"("id");--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_account_id_accounts_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id");--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_requester_id_accounts_id_fkey" FOREIGN KEY ("requester_id") REFERENCES "accounts"("id");--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_partner_id_accounts_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "accounts"("id");--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_listing_id_listings_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "listings"("id");--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_holder_id_accounts_id_fkey" FOREIGN KEY ("holder_id") REFERENCES "accounts"("id");--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_beneficiary_id_accounts_id_fkey" FOREIGN KEY ("beneficiary_id") REFERENCES "accounts"("id");--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_referrer_id_accounts_id_fkey" FOREIGN KEY ("referrer_id") REFERENCES "accounts"("id");