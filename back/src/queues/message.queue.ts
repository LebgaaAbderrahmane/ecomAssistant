import { Queue } from 'bullmq';
import { redisConnection } from '../config';
import { TURN_LOCK_SECONDS } from '../grpc/agentDeadline';
import {
  assertRetriesOutlastTurnLock,
  MESSAGE_JOB_ATTEMPTS,
  MESSAGE_JOB_BACKOFF,
  MESSAGE_JOB_REMOVE_ON_COMPLETE,
  MESSAGE_JOB_REMOVE_ON_FAIL,
} from './messageQueueOptions';
import type { AgentEvent } from '../modules/ai/agentBridgeCore';

assertRetriesOutlastTurnLock(TURN_LOCK_SECONDS);

export const messageQueue = new Queue("message", {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: MESSAGE_JOB_ATTEMPTS,
    backoff: MESSAGE_JOB_BACKOFF,
    removeOnComplete: MESSAGE_JOB_REMOVE_ON_COMPLETE,
    removeOnFail: MESSAGE_JOB_REMOVE_ON_FAIL,
  },
});

// A customer message, or an event the agent must hear about.
export type MessageJobData = { messageId: string } | AgentEvent;

// While Redis is off, `add` waits for it. OpenWA waits 10 s for the webhook, so answer before that.
const ENQUEUE_TIMEOUT_MS = 5000;

export const enqueueMessageJob = async (messageId: string) => {
  let timer: NodeJS.Timeout | undefined;
  const tooLong = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('the message queue does not answer')), ENQUEUE_TIMEOUT_MS);
  });
  // The job id is the message id: when a slow add ends after the next try, the message is still queued once.
  const added = messageQueue.add('process-message', { messageId } satisfies MessageJobData, { jobId: messageId });
  await Promise.race([added, tooLong]).finally(() => clearTimeout(timer));
};

export const enqueueAgentEventJob = async (event: AgentEvent, jobId?: string) => {
  await messageQueue.add('agent-event', event, { jobId });
};

export const enqueueOrderCreatedEvent = (conversationId: string, orderId: string) =>
  // The job id comes from the order, so adding the same order again is ignored.
  enqueueAgentEventJob({ conversationId, trigger: 'TRIGGER_ORDER_CREATED' }, `order-created-${orderId}`);