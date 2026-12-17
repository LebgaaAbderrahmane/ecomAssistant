// Run a due Follow-up with the real database and agent.
import prisma from '../../config/db.config';
import { deliverAssistantReply } from '../whatsapp/reply.service';
import { agentDeps, mayMessageCustomer } from '../ai/agent.bridge';
import { runFollowUp, type FollowUpJob, type RunDeps } from './followUps';

const runDeps: RunDeps = {
  findConversation: (id) =>
    prisma.conversation.findUnique({
      where: { id },
      select: { id: true, merchantId: true, customerId: true, takenOverByHuman: true, followUpPlannedAt: true, followUpsSent: true },
    }),
  mayMessage: mayMessageCustomer,
  followUpsEnabled: async (merchantId) =>
    (await prisma.agentConfig.findUnique({ where: { merchantId }, select: { followUpsEnabled: true } }))?.followUpsEnabled ?? true,
  lastCustomerMessageAt: async (conversationId) => {
    const last = await prisma.message.findFirst({
      where: { conversationId, direction: 'IN' },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    return last?.createdAt ?? null;
  },
  ...agentDeps,
  deliverReply: deliverAssistantReply,
  markSent: async (conversationId, plannedAt, step) => {
    // Only the current plan counts: a replaced plan changes nothing.
    await prisma.conversation.updateMany({
      where: { id: conversationId, followUpPlannedAt: plannedAt },
      data: { followUpsSent: step + 1 },
    });
  },
  markNoAnswer: async (conversationId) => {
    await prisma.order.updateMany({
      where: { conversation: { is: { id: conversationId } }, status: 'PENDING' },
      data: { noAnswerAt: new Date() },
    });
  },
};

export const handleFollowUp = (job: FollowUpJob): Promise<string> => runFollowUp(job, runDeps);
