// Plan the Follow-ups of a conversation with the real database and queue.
import prisma from '../../config/db.config';
import { enqueueFollowUp } from '../../queues/followUp.queue';
import { DEFAULT_DELAY_HOURS, planFollowUps, type PlanDeps } from './followUps';

const planDeps: PlanDeps = {
  now: () => new Date(),
  findSettings: async (merchantId) => {
    const config = await prisma.agentConfig.findUnique({
      where: { merchantId },
      select: { followUpDelays: true, followUpsEnabled: true },
    });
    const hours = Array.isArray(config?.followUpDelays)
      ? config.followUpDelays.filter((h): h is number => typeof h === 'number' && h > 0)
      : [];
    return { enabled: config?.followUpsEnabled ?? true, delayHours: hours.length > 0 ? hours : DEFAULT_DELAY_HOURS };
  },
  savePlan: async (conversationId, plannedAt) => {
    await prisma.conversation.update({
      where: { id: conversationId },
      data: { followUpPlannedAt: plannedAt, followUpsSent: 0 },
    });
  },
  schedule: enqueueFollowUp,
};

/** Never throws: a failed plan must not fail the reply job (BullMQ would send the reply twice). */
export const planFollowUpsFor = async (conversation: { id: string; merchantId: string }): Promise<void> => {
  try {
    await planFollowUps(conversation, planDeps);
  } catch (err) {
    console.error(`[follow-up] could not plan for conversation ${conversation.id}:`, err);
  }
};
