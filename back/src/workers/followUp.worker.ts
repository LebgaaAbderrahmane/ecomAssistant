import { DelayedError, Worker, Job } from 'bullmq';
import { redisConnection } from '../config';
import { leaveLine, waitForTurn } from '../queues/conversationLine';
import { MAX_STALLED_COUNT } from '../queues/messageQueueOptions';
import { nightWaitMs, type FollowUpJob } from '../modules/followUps/followUps';
import { handleFollowUp } from '../modules/followUps/followUps.service';

export const followUpWorker = new Worker<FollowUpJob>(
  'follow-up',
  async (job: Job<FollowUpJob>, token?: string) => {
    // Planned for the day, but late: back was off, or this is a new try.
    const wait = nightWaitMs(new Date());
    if (wait > 0) {
      await leaveLine(job, job.data.conversationId);
      await job.moveToDelayed(Date.now() + wait, token);
      throw new DelayedError();
    }
    await waitForTurn(job, job.data.conversationId, token);
    const outcome = await handleFollowUp(job.data);
    console.log(`[follow-up] conversation ${job.data.conversationId}: ${outcome}`);
  },
  { connection: redisConnection, concurrency: 5, maxStalledCount: MAX_STALLED_COUNT }
);

followUpWorker.on('failed', (job, err) => {
  console.error(`[follow-up] conversation ${job?.data.conversationId} failed:`, err);
});
