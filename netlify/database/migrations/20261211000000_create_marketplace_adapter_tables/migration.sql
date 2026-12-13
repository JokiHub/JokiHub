CREATE TABLE IF NOT EXISTS "marketplace_docs" (
  "collection" text NOT NULL,
  "doc_id" text NOT NULL,
  "data" jsonb NOT NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "marketplace_docs_pkey" PRIMARY KEY ("collection", "doc_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "marketplace_docs_collection_idx" ON "marketplace_docs" ("collection");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "marketplace_blobs" (
  "name" text PRIMARY KEY NOT NULL,
  "content_type" text NOT NULL DEFAULT 'application/octet-stream',
  "data_base64" text NOT NULL,
  "size" integer NOT NULL DEFAULT 0,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
