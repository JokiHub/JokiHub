CREATE TABLE IF NOT EXISTS public.accounts (id text PRIMARY KEY, email text NOT NULL, name text NOT NULL DEFAULT '', slug text NOT NULL, bio text NOT NULL DEFAULT '', role text NOT NULL DEFAULT 'user', suspended boolean NOT NULL DEFAULT false, kyc text NOT NULL DEFAULT 'unverified', kyc_updated timestamptz, kyc_full_name text, kyc_address text, kyc_postal_code text, kyc_nik text, kyc_document text, kyc_document_type text, kyc_rejection text, kyc_reviewer_id text, referral_code text NOT NULL DEFAULT '', referred_by text, bank text NOT NULL DEFAULT '', banks jsonb NOT NULL DEFAULT '[]'::jsonb, phone text NOT NULL DEFAULT '', whatsapp text NOT NULL DEFAULT '', telegram text NOT NULL DEFAULT '', deposit_fee_bps integer NOT NULL DEFAULT 0, withdrawal_fee_bps integer NOT NULL DEFAULT 0, last_alert_id bigint NOT NULL DEFAULT 0, advertised boolean NOT NULL DEFAULT false, merchant_ad_created boolean NOT NULL DEFAULT false, merchant_min_deposit bigint NOT NULL DEFAULT 0, merchant_min_withdrawal bigint NOT NULL DEFAULT 0, available bigint NOT NULL DEFAULT 0, held bigint NOT NULL DEFAULT 0, last_seen_at timestamptz, last_active_at timestamptz, role_updated_at timestamptz, provider text, signup_bonus_paid boolean NOT NULL DEFAULT false, signup_bonus_amount bigint NOT NULL DEFAULT 0, signup_bonus_paid_at timestamptz, booster_signup_bonus_paid boolean NOT NULL DEFAULT false, booster_signup_bonus_amount bigint NOT NULL DEFAULT 0, booster_signup_bonus_paid_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), metadata jsonb NOT NULL DEFAULT '{}'::jsonb);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.listings (id text PRIMARY KEY, seller_id text NOT NULL, game text NOT NULL DEFAULT '', category text NOT NULL DEFAULT '', title text NOT NULL DEFAULT '', description text NOT NULL DEFAULT '', price bigint NOT NULL DEFAULT 0, duration_hours integer NOT NULL DEFAULT 24, active boolean NOT NULL DEFAULT true, listing_type text, banner_type text, banner_updated_at timestamptz, promoted_at timestamptz, promoted_until timestamptz, created_at timestamptz NOT NULL DEFAULT now(), metadata jsonb NOT NULL DEFAULT '{}'::jsonb);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.market_settings (id integer PRIMARY KEY DEFAULT 1, fee_bps integer NOT NULL DEFAULT 1000, referral_bps integer NOT NULL DEFAULT 500, cash_enabled boolean NOT NULL DEFAULT false, merchant_min_deposit bigint NOT NULL DEFAULT 10000, role_switch_days integer NOT NULL DEFAULT 1, bank text NOT NULL DEFAULT '', banks jsonb NOT NULL DEFAULT '[]'::jsonb, admin_account_id text, admin_phone text, admin_whatsapp text, admin_telegram text, admin_email text, signup_bonus_enabled boolean NOT NULL DEFAULT false, signup_bonus_amount bigint NOT NULL DEFAULT 0, signup_bonus_start_date text NOT NULL DEFAULT '', signup_bonus_end_date text NOT NULL DEFAULT '', booster_signup_bonus_enabled boolean NOT NULL DEFAULT false, booster_signup_bonus_amount bigint NOT NULL DEFAULT 0, booster_signup_bonus_start_date text NOT NULL DEFAULT '', booster_signup_bonus_end_date text NOT NULL DEFAULT '', ad_promo_enabled boolean NOT NULL DEFAULT false, ad_promo_price bigint NOT NULL DEFAULT 10000, ad_promo_duration_hours integer NOT NULL DEFAULT 24, promo text NOT NULL DEFAULT '', custom_domain text, custom_auth_domain text, android_package_name text, android_sha256 text, metadata jsonb NOT NULL DEFAULT '{}'::jsonb);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.transactions (id text PRIMARY KEY, request_key text NOT NULL DEFAULT '', kind text NOT NULL, status text NOT NULL DEFAULT 'pending', requester_id text NOT NULL, partner_id text, operator_id text, listing_id text, listing_type text, title text NOT NULL DEFAULT '', detail text NOT NULL DEFAULT '', amount bigint NOT NULL DEFAULT 0, holder_id text, beneficiary_id text, fee bigint NOT NULL DEFAULT 0, commission bigint NOT NULL DEFAULT 0, referrer_id text, bank text NOT NULL DEFAULT '', banks jsonb NOT NULL DEFAULT '[]'::jsonb, phone text NOT NULL DEFAULT '', duration_hours integer, work_deadline timestamptz, proof_type text, proof_digest text, proof_reviewed_at timestamptz, bank_reference text, expires_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), metadata jsonb NOT NULL DEFAULT '{}'::jsonb);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.ledger (id text PRIMARY KEY, transaction_id text, account_id text, event text NOT NULL, available_delta bigint NOT NULL DEFAULT 0, held_delta bigint NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now(), metadata jsonb NOT NULL DEFAULT '{}'::jsonb);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.activity (id text PRIMARY KEY, account_id text NOT NULL, transaction_id text, kind text NOT NULL, label text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(), metadata jsonb NOT NULL DEFAULT '{}'::jsonb);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.messages (id text PRIMARY KEY, transaction_id text NOT NULL, author_id text NOT NULL, body text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(), metadata jsonb NOT NULL DEFAULT '{}'::jsonb);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.reviews (transaction_id text PRIMARY KEY, buyer_id text NOT NULL, seller_id text NOT NULL, rating integer NOT NULL DEFAULT 5, body text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(), metadata jsonb NOT NULL DEFAULT '{}'::jsonb);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.tickets (id text PRIMARY KEY, account_id text NOT NULL, subject text NOT NULL DEFAULT '', body text NOT NULL DEFAULT '', reply text NOT NULL DEFAULT '', closed boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(), metadata jsonb NOT NULL DEFAULT '{}'::jsonb);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.marketplace_keys (namespace text NOT NULL, key text NOT NULL, data jsonb NOT NULL DEFAULT '{}'::jsonb, updated_at timestamptz NOT NULL DEFAULT now(), CONSTRAINT marketplace_keys_pkey PRIMARY KEY (namespace, key));
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS accounts_email_unique ON public.accounts (email);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS accounts_slug_unique ON public.accounts (slug);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS accounts_referral_code_unique ON public.accounts (referral_code);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS accounts_kyc_nik_unique ON public.accounts (kyc_nik) WHERE kyc_nik IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS accounts_referrer_idx ON public.accounts (referred_by);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS accounts_kyc_queue_idx ON public.accounts (kyc, kyc_updated);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS listings_seller_idx ON public.listings (seller_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS listings_active_created_idx ON public.listings (active, created_at);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS transaction_request_unique ON public.transactions (requester_id, request_key);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS transaction_order_active_unique ON public.transactions (requester_id, listing_id) WHERE kind = 'order' AND status NOT IN ('completed', 'cancelled');
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS transaction_cash_active_unique ON public.transactions (requester_id, kind) WHERE kind <> 'order' AND status NOT IN ('completed', 'cancelled');
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS transaction_proof_unique ON public.transactions (proof_digest) WHERE proof_digest IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS transaction_bank_reference_unique ON public.transactions (bank_reference) WHERE bank_reference IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS transaction_requester_idx ON public.transactions (requester_id, created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS transaction_partner_idx ON public.transactions (partner_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS transaction_status_idx ON public.transactions (status, updated_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ledger_account_idx ON public.ledger (account_id, created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ledger_transaction_idx ON public.ledger (transaction_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS activity_recipient_idx ON public.activity (account_id, id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS messages_transaction_idx ON public.messages (transaction_id, created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS review_seller_idx ON public.reviews (seller_id, created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ticket_account_idx ON public.tickets (account_id, created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS marketplace_keys_namespace_idx ON public.marketplace_keys (namespace);
