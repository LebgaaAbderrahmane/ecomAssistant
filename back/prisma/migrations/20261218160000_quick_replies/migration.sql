-- CreateTable
CREATE TABLE "QuickReply" (
    "id" TEXT NOT NULL,
    "merchantId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "QuickReply_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "QuickReply_merchantId_idx" ON "QuickReply"("merchantId");

-- AddForeignKey
ALTER TABLE "QuickReply" ADD CONSTRAINT "QuickReply_merchantId_fkey" FOREIGN KEY ("merchantId") REFERENCES "Merchant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Seed localized defaults for existing merchants (new merchants are seeded in auth).
INSERT INTO "QuickReply" ("id", "merchantId", "text", "createdAt", "updatedAt")
SELECT
    'qr_' || md5(m."id" || ':1')::text,
    m."id",
    CASE m."preferredLanguage"
        WHEN 'en' THEN 'Thank you for your message!'
        WHEN 'ar' THEN 'شكراً على رسالتك!'
        ELSE 'Merci pour votre message !'
    END,
    NOW(),
    NOW()
FROM "Merchant" m;

INSERT INTO "QuickReply" ("id", "merchantId", "text", "createdAt", "updatedAt")
SELECT
    'qr_' || md5(m."id" || ':2')::text,
    m."id",
    CASE m."preferredLanguage"
        WHEN 'en' THEN 'Let me check that and get back to you.'
        WHEN 'ar' THEN 'سأتحقق من ذلك وأعود إليك.'
        ELSE 'Je vérifie cela et je reviens vers vous.'
    END,
    NOW(),
    NOW()
FROM "Merchant" m;

INSERT INTO "QuickReply" ("id", "merchantId", "text", "createdAt", "updatedAt")
SELECT
    'qr_' || md5(m."id" || ':3')::text,
    m."id",
    CASE m."preferredLanguage"
        WHEN 'en' THEN 'I''ll send you your order details.'
        WHEN 'ar' THEN 'سأرسل لك تفاصيل طلبك.'
        ELSE 'Je vous envoie les détails de votre commande.'
    END,
    NOW(),
    NOW()
FROM "Merchant" m;
