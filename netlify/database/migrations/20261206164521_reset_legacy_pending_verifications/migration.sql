UPDATE "accounts" SET "kyc" = 'unverified', "kyc_updated" = now() WHERE "kyc" = 'pending' AND "kyc_document" IS NULL;
