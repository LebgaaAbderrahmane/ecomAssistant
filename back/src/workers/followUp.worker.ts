import { Worker, Job } from 'bullmq';
import { redisConnection } from '../config';
import type { FollowUpJob } from '../modules/followUps/followUps';
import { handleFollowUp } from '../modules/followUps/followUps.service';

export const followUpWorker = new Worker<FollowUpJob>(
  'follow-up',
  async (job: Job<FollowUpJob>) => {
    const outcome = await handleFollowUp(job.data);
    console.log(`[follow-up] conversation ${job.data.conversationId}: ${outcome}`);
  },
  { connection: redisConnection, concurrency: 5 }
);

followUpWorker.on('failed', (job, err) => {
  console.error(`[follow-up] conversation ${job?.data.conversationId} failed:`, err);
});
