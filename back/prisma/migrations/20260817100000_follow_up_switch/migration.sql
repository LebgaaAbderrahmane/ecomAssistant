ALTER TABLE "AgentConfig" DROP COLUMN "maxFollowUps",
ADD COLUMN "followUpsEnabled" BOOLEAN NOT NULL DEFAULT true;
