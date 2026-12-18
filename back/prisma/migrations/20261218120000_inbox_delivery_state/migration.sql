-- Outbound delivery state for inbox messages and the escalation reason shown in context.
ALTER TABLE "Message" ADD COLUMN "deliveryStatus" TEXT;
ALTER TABLE "Message" ADD COLUMN "deliveryError" TEXT;
ALTER TABLE "Conversation" ADD COLUMN "escalationReason" TEXT;
