ALTER TABLE "Order" ADD COLUMN "noAnswerAt" TIMESTAMP(3);

CREATE INDEX "Order_merchantId_noAnswerAt_idx" ON "Order"("merchantId", "noAnswerAt");
