import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import { redisConnection } from '../config';
import { TURN_LOCK_SECONDS } from '../grpc/agentDeadline';
import { takePlace } from './conversationLine';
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
export type MessageJobData = { messageId: string; conversationId: string } | AgentEvent;

// While Redis is off, `add` waits for it. OpenWA waits 10 s for the webhook, so answer before that.
const ENQUEUE_TIMEOUT_MS = 5000;

/** Keeps the message's place in its Conversation while it is not queued yet. enqueueMessageJob does it too. */
export const holdMessagePlace = (messageId: string, conversationId: string) =>
  takePlace(conversationId, messageQueue.toKey(messageId));

export const enqueueMessageJob = async (messageId: string, conversationId: string) => {
  let timer: NodeJS.Timeout | undefined;
  const tooLong = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('the message queue does not answer')), ENQUEUE_TIMEOUT_MS);
  });
  // The job id is the message id: when a slow add ends after the next try, the message is still queued once.
  const added = holdMessagePlace(messageId, conversationId).then(() =>
    messageQueue.add('process-message', { messageId, conversationId } satisfies MessageJobData, { jobId: messageId }),
  );
  await Promise.race([added, tooLong]).finally(() => clearTimeout(timer));
};

export const enqueueAgentEventJob = async (event: AgentEvent, jobId: string = randomUUID()) => {
  await takePlace(event.conversationId, messageQueue.toKey(jobId));
  await messageQueue.add('agent-event', event, { jobId });
};

export const enqueueOrderCreatedEvent = (conversationId: string, orderId: string) =>
  // The job id comes from the order, so adding the same order again is ignored.
  enqueueAgentEventJob({ conversationId, trigger: 'TRIGGER_ORDER_CREATED' }, `order-created-${orderId}`);