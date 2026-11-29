import { Queue } from 'bullmq';
import { redisConnection } from '../config';
import {
  MESSAGE_JOB_ATTEMPTS,
  MESSAGE_JOB_BACKOFF,
  MESSAGE_JOB_REMOVE_ON_COMPLETE,
  MESSAGE_JOB_REMOVE_ON_FAIL,
} from './messageQueueOptions';
import type { AgentEvent } from '../modules/ai/agentBridgeCore';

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

export const enqueueMessageJob = async (messageId: string) => {
  await messageQueue.add('process-message', { messageId } satisfies MessageJobData);
};

export const enqueueAgentEventJob = async (event: AgentEvent, jobId?: string) => {
  await messageQueue.add('agent-event', event, { jobId });
};

export const enqueueOrderCreatedEvent = (conversationId: string, orderId: string) =>
  // The job id comes from the order, so adding the same order again is ignored.
  enqueueAgentEventJob({ conversationId, trigger: 'TRIGGER_ORDER_CREATED' }, `order-created-${orderId}`);