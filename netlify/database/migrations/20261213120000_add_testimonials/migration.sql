CREATE TABLE IF NOT EXISTS public.testimonials (
  id text PRIMARY KEY,
  account_id text NOT NULL UNIQUE,
  body text NOT NULL CHECK (char_length(body) BETWEEN 20 AND 800),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS testimonials_created_at_idx
  ON public.testimonials (created_at DESC);
