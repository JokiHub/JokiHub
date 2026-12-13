CREATE TABLE IF NOT EXISTS public.account_security_policy (
  user_id text PRIMARY KEY,
  display_name_changed_at timestamptz,
  password_changed_at timestamptz,
  email_changed_at timestamptz,
  password_reset_day date,
  password_reset_count integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
