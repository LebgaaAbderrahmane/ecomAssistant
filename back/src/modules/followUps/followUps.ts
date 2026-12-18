// Plan and send Follow-ups: reminders after the agent asked the customer a question.
// No Prisma or queue in this file: the caller passes those steps, so it can be tested with fakes.
import type { ProcessMessageRequest, ProcessMessageResponse } from '../../grpc/agent.client';
import { agentSettings, type ShopSettings } from '../ai/agentBridgeCore';

export const DEFAULT_DELAY_HOURS = [2, 24, 48];

export interface FollowUpJob {
  conversationId: string;
  // The question time in ms. It names the plan, so a job of an older plan can tell it was replaced.
  plannedAt: number;
  // Which wait time this job is. It stops a retry from sending the same Follow-up twice.
  step: number;
  // How many Follow-ups the plan holds. The last one marks the order "No answer".
  steps: number;
}

export interface PlanDeps {
  now: () => Date;
  findSettings: (merchantId: string) => Promise<{ enabled: boolean; delayHours: number[] }>;
  savePlan: (conversationId: string, plannedAt: Date) => Promise<void>;
  schedule: (job: FollowUpJob, delayMs: number) => Promise<void>;
}

/** Call after every agent reply. A new plan replaces the old one. The agent says nothing when no question waits. */
export const planFollowUps = async (
  conversation: { id: string; merchantId: string },
  deps: PlanDeps,
): Promise<void> => {
  const { enabled, delayHours: hours } = await deps.findSettings(conversation.merchantId);
  if (!enabled) return;
  const plannedAt = deps.now();
  await deps.savePlan(conversation.id, plannedAt);
  for (const [step, h] of hours.entries()) {
    await deps.schedule(
      { conversationId: conversation.id, plannedAt: plannedAt.getTime(), step, steps: hours.length },
      h * 3_600_000,
    );
  }
};

/** Turning Follow-ups off drops every plan, so turning them on again does not wake the old jobs. */
export const stopFollowUps = (merchantId: string, deps: { clearPlans: (merchantId: string) => Promise<void> }): Promise<void> =>
  deps.clearPlans(merchantId);

export interface RunDeps {
  findConversation: (conversationId: string) => Promise<{
    id: string;
    merchantId: string;
    customerId: string;
    takenOverByHuman: boolean;
    followUpPlannedAt: Date | null;
    followUpsSent: number;
  } | null>;
  /** False for a blocked customer or an agent that is off. */
  mayMessage: (conversation: { merchantId: string; customerId: string }) => Promise<boolean>;
  /** Off stops the jobs that are already planned. */
  followUpsEnabled: (merchantId: string) => Promise<boolean>;
  lastCustomerMessageAt: (conversationId: string) => Promise<Date | null>;
  findShopSettings: (merchantId: string) => Promise<ShopSettings>;
  callAgent: (request: ProcessMessageRequest) => Promise<ProcessMessageResponse>;
  /** True only when the customer got the message. */
  deliverReply: (conversationId: string, text: string) => Promise<boolean>;
  /** Sets the sent count to step + 1, for the current plan only. */
  markSent: (conversationId: string, plannedAt: Date, step: number) => Promise<void>;
  /** Marks the current order "No answer", only if it still waits for COD confirmation. */
  markNoAnswer: (conversationId: string) => Promise<void>;
}

const customerAnswered = async (conversationId: string, job: FollowUpJob, deps: RunDeps): Promise<boolean> => {
  const last = await deps.lastCustomerMessageAt(conversationId);
  return !!last && last.getTime() > job.plannedAt;
};

/**
 * A due Follow-up. It checks the plan is still the current one, then asks the agent.
 * An agent error is thrown (the job retries) and never reaches the customer.
 * It counts the Follow-up as sent only after the delivery worked. A failed delivery is not thrown:
 * a retry would ask the agent again.
 */
export const runFollowUp = async (job: FollowUpJob, deps: RunDeps): Promise<string> => {
  const conversation = await deps.findConversation(job.conversationId);
  if (!conversation) return 'conversation not found';
  if (conversation.followUpPlannedAt?.getTime() !== job.plannedAt) return 'plan was replaced';
  if (conversation.followUpsSent > job.step) return 'already sent';
  if (conversation.takenOverByHuman) return 'human owns conversation';
  if (!(await deps.mayMessage(conversation))) return 'customer is blocked or agent is off';
  if (!(await deps.followUpsEnabled(conversation.merchantId))) return 'follow-ups are off';
  if (await customerAnswered(conversation.id, job, deps)) return 'customer answered';

  const response = await deps.callAgent({
    messageId: '',
    conversationId: conversation.id,
    merchantId: conversation.merchantId,
    customerId: conversation.customerId,
    trigger: 'TRIGGER_FOLLOW_UP',
    settings: agentSettings(await deps.findShopSettings(conversation.merchantId)),
  });
  // Any other decision (nothing to ask, or an agent that gave up) sends nothing and never escalates.
  if (response.decision !== 'DECISION_REPLY' || !response.text.trim()) return 'nothing to send';

  // A message can arrive while the agent thinks.
  if (await customerAnswered(conversation.id, job, deps)) return 'customer answered';
  if (!(await deps.deliverReply(conversation.id, response.text))) return 'not delivered';
  try {
    await deps.markSent(conversation.id, new Date(job.plannedAt), job.step);
  } catch (err) {
    // Not thrown: a retry would send the same Follow-up again. A lost count only means one more send on a late retry.
    console.error(`[follow-up] sent but not counted for conversation ${conversation.id}:`, err);
  }
  if (job.step + 1 >= job.steps) {
    try {
      // A message can arrive while the reply is delivered.
      if (await customerAnswered(conversation.id, job, deps)) return 'sent';
      await deps.markNoAnswer(conversation.id);
    } catch (err) {
      console.error(`[follow-up] could not mark No answer for conversation ${conversation.id}:`, err);
    }
  }
  return 'sent';
};
