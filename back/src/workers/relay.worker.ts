import { Worker, Job } from 'bullmq';
import { redisConnection } from '../config';
import { CUSTOMER_MESSAGE_DEADLINE_MS } from '../grpc/agentDeadline';
import { waitForTurn } from '../queues/conversationLine';
import { MessageJobData } from '../queues/message.queue';
import { MAX_STALLED_COUNT } from '../queues/messageQueueOptions';
import { handleAgentEvent, handleMessageViaAgent } from '../modules/ai/agent.bridge';

export const relayWorker = new Worker<MessageJobData>(
  "message",
  async (job: Job<MessageJobData>, token?: string) => {
    await waitForTurn(job, job.data.conversationId, token);
    if ('trigger' in job.data) {
      await handleAgentEvent(job.data);
      return;
    }
    await handleMessageViaAgent(job.data.messageId, job.attemptsMade + 1 >= (job.opts.attempts ?? 1));
  },
  {
    connection: redisConnection,
    concurrency: 5,
    // BullMQ renews this lock while the job runs. After a crash the job runs again when it ends.
    lockDuration: CUSTOMER_MESSAGE_DEADLINE_MS + 10_000,
    maxStalledCount: MAX_STALLED_COUNT,
  }
);

const describeJob = (data?: MessageJobData): string => {
  if (!data) return 'job';
  return 'trigger' in data ? `${data.trigger} ${data.conversationId}` : `message ${data.messageId}`;
};

relayWorker.on('completed', (job) => {
  console.log(`[worker] ${describeJob(job.data)} processed`);
});

relayWorker.on('failed', (job, err) => {
  console.error(`[worker] ${describeJob(job?.data)} failed:`, err);
});