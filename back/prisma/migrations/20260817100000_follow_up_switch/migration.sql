ALTER TABLE "AgentConfig" DROP COLUMN "maxFollowUps",
ADD COLUMN "followUpsEnabled" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "Conversation" DROP COLUMN "followUpStep",
ADD COLUMN "followUpPlannedAt" TIMESTAMP(3),
ADD COLUMN "followUpsSent" INTEGER NOT NULL DEFAULT 0;
