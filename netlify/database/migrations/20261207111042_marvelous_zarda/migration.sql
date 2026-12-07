-- The schema snapshot for this pending migration already includes the marketplace
-- columns added by earlier applied migrations. Keep this migration harmless; the
-- feature-specific columns are applied by the following migration.
SELECT 1;
