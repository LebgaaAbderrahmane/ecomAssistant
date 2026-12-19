import { Worker, Job } from 'bullmq';
import { redisConnection } from '../config';
import { MessageJobData } from '../queues/message.queue';
import { handleAgentEvent, handleMessageViaAgent } from '../modules/ai/agent.bridge';

export const relayWorker = new Worker<MessageJobData>(
  "message",
  async (job: Job<MessageJobData>) => {
    if ('trigger' in job.data) {
      await handleAgentEvent(job.data);
      return;
    }
    await handleMessageViaAgent(job.data.messageId, job.attemptsMade + 1 >= (job.opts.attempts ?? 1));
  },
  { connection: redisConnection, concurrency: 5 }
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