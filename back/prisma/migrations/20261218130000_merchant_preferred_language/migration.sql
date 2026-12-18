-- Persist the merchant's dashboard language across devices and re-login.
ALTER TABLE "Merchant" ADD COLUMN "preferredLanguage" TEXT NOT NULL DEFAULT 'fr';
