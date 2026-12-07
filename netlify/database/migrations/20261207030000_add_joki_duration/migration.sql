ALTER TABLE "listings" ADD COLUMN "duration_hours" integer DEFAULT 24 NOT NULL;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "duration_hours" integer;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "work_deadline" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "listings" ADD CONSTRAINT "listing_valid_duration" CHECK ("duration_hours" between 1 and 720);
