// The real database and queue steps behind handBack.
import prisma from '../../config/db.config';
import { enqueueAgentEventJob } from '../../queues/message.queue';
import type { HandBackDeps } from './handBack';

export const handBackDeps = (
  merchantId: string,
  alsoSet: { status?: 'RESOLVED' } = {},
): HandBackDeps => ({
  release: async (conversationId) => {
    // The takeover check sits in the write itself, so two requests cannot both release the chat.
    const { count } = await prisma.conversation.updateMany({
      where: { id: conversationId, merchantId, takenOverByHuman: true },
      // An old Follow-up plan must not resume after the handback.
      data: { ...alsoSet, takenOverByHuman: false, followUpPlannedAt: null },
    });
    return count === 1;
  },
  sendHandback: (conversationId) =>
    enqueueAgentEventJob({ conversationId, trigger: 'TRIGGER_HANDBACK' }),
});
