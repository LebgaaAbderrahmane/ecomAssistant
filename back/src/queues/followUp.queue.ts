import { Queue } from 'bullmq';
import { redisConnection } from '../config';
import type { FollowUpJob } from '../modules/followUps/followUps';

export const followUpQueue = new Queue('follow-up', {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 5000 },
    removeOnComplete: 1000,
    removeOnFail: 5000,
  },
});

export const enqueueFollowUp = async (job: FollowUpJob, step: number, delayMs: number) => {
  // Same plan and step added twice is ignored. A new plan has a new question time, so a new id.
  await followUpQueue.add('send-follow-up', job, {
    jobId: `${job.conversationId}-${job.plannedAt}-${step}`,
    delay: delayMs,
  });
};
