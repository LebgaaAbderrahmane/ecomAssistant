import prisma from '../../config/db.config';
import { deliverAssistantReply } from '../whatsapp/reply.service';
import { planFollowUpsFor } from '../followUps/followUps.plan';
import { isPausedByPlan } from '../billing/billing.quota';
import {
  agentProcessMessage,
  closeAgentClient,
  createAgentClient,
} from '../../grpc/agent.client.js';
import { reasonText } from './handover';
import {
  runAgentBridge,
  runAgentEvent,
  silentReason,
  type AgentBridgeDeps,
  type AgentEvent,
  type AgentEventDeps,
} from './agentBridgeCore';

async function escalateConversation(
  conversation: { id: string; merchantId: string },
  customer: { id: string; name: string | null; phone: string | null } | null,
  reason: string,
): Promise<void> {
  await prisma.conversation.update({
    where: { id: conversation.id },
    // A chat resolved before must show on the Escalations page again.
    data: { takenOverByHuman: true, escalatedAt: new Date(), status: 'ACTIVE', escalationReason: reason },
  });
  try {
    await prisma.notification.create({
      data: {
        merchantId: conversation.merchantId,
        type: 'escalation',
        title: 'Conversation escaladée',
        message: `L'agent a escaladé la conversation avec le client ${customer?.name || customer?.phone || 'inconnu'} : ${reasonText(reason)}.`,
        link: '/dashboard/escalations',
      },
    });
  } catch (err) {
    console.error('[agentBridge] Failed to create escalation notification:', err);
  }
}

const defaultDeps: AgentBridgeDeps = {
  findMessage: async (messageId) => {
    const message = await prisma.message.findUnique({
      where: { id: messageId },
      include: { conversation: true },
    });
    if (!message) return null;
    const { conversation } = message;
    return {
      id: message.id,
      text: message.text,
      conversation: {
        id: conversation.id,
        merchantId: conversation.merchantId,
        customerId: conversation.customerId,
        takenOverByHuman: conversation.takenOverByHuman,
      },
    };
  },
  findCustomer: async (customerId) =>
    prisma.customer.findUnique({
      where: { id: customerId },
      select: { id: true, name: true, phone: true, blocked: true },
    }),
  callAgent: async (request) => {
    const client = createAgentClient();
    try {
      return await agentProcessMessage(client, request);
    } finally {
      closeAgentClient(client);
    }
  },
  deliverReply: async (conversationId, text, imageUrl) => {
    // No reminder about a message the customer never got.
    if (!(await deliverAssistantReply(conversationId, text, undefined, imageUrl))) return;
    const conversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { id: true, merchantId: true },
    });
    if (conversation) await planFollowUpsFor(conversation);
  },
  escalate: escalateConversation,
  findShopSettings: async (merchantId) => {
    const { shopName, agentConfig } = await prisma.merchant.findUniqueOrThrow({
      where: { id: merchantId },
      select: {
        shopName: true,
        agentConfig: { select: { isActive: true, escalationThreshold: true, tone: true, defaultLanguage: true } },
      },
    });
    // No settings yet means the merchant never activated the agent.
    const isActive = agentConfig?.isActive ?? false;
    return {
      shopName,
      isActive,
      // Not asked for an agent that is off: the merchant would be told that it is paused.
      pausedByPlan: isActive && (await isPausedByPlan(merchantId)),
      failedTurnLimit: agentConfig?.escalationThreshold ?? 0,
      tone: agentConfig?.tone ?? 'friendly',
      defaultLanguage: agentConfig?.defaultLanguage ?? 'auto',
    };
  },
};

/** False for a blocked customer, or an agent that is off or paused by the plan. Takeover is not checked here. */
export const mayMessageCustomer = async (conversation: { merchantId: string; customerId: string }): Promise<boolean> =>
  !silentReason(
    await defaultDeps.findCustomer(conversation.customerId),
    await defaultDeps.findShopSettings(conversation.merchantId),
  );

/** What the Follow-up runner needs to ask the agent. */
export const agentDeps = { callAgent: defaultDeps.callAgent, findShopSettings: defaultDeps.findShopSettings };

export const handleMessageViaAgent = (messageId: string, lastTry = false): Promise<void> =>
  runAgentBridge(messageId, defaultDeps, lastTry);

const eventDeps: AgentEventDeps = {
  findConversation: async (conversationId) => {
    const conversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
      include: { currentOrder: { select: { status: true } } },
    });
    if (!conversation) return null;
    return {
      id: conversation.id,
      merchantId: conversation.merchantId,
      customerId: conversation.customerId,
      takenOverByHuman: conversation.takenOverByHuman,
      currentOrderStatus: conversation.currentOrder?.status ?? null,
    };
  },
  findShopSettings: defaultDeps.findShopSettings,
  callAgent: defaultDeps.callAgent,
};

export const handleAgentEvent = (event: AgentEvent): Promise<void> =>
  runAgentEvent(event, eventDeps);