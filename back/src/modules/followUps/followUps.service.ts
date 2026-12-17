// Run a due Follow-up with the real database and agent.
import prisma from '../../config/db.config';
import { deliverAssistantReply } from '../whatsapp/reply.service';
import { agentDeps, mayMessageCustomer } from '../ai/agent.bridge';
import { runFollowUp, type FollowUpJob, type RunDeps } from './followUps';

const runDeps: RunDeps = {
  findConversation: (id) =>
    prisma.conversation.findUnique({
      where: { id },
      select: { id: true, merchantId: true, customerId: true, takenOverByHuman: true, followUpPlannedAt: true },
    }),
  mayMessage: mayMessageCustomer,
  lastCustomerMessageAt: async (conversationId) => {
    const last = await prisma.message.findFirst({
      where: { conversationId, direction: 'IN' },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    return last?.createdAt ?? null;
  },
  ...agentDeps,
  deliverReply: (conversationId, text) => deliverAssistantReply(conversationId, text),
  markSent: async (conversationId, plannedAt) => {
    // Only the current plan counts: a replaced plan changes nothing.
    await prisma.conversation.updateMany({
      where: { id: conversationId, followUpPlannedAt: plannedAt },
      data: { followUpsSent: { increment: 1 } },
    });
  },
};

export const handleFollowUp = (job: FollowUpJob): Promise<string> => runFollowUp(job, runDeps);
