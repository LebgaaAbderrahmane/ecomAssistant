import type { AgentSettings, AgentTrigger, ProcessMessageRequest, ProcessMessageResponse } from '../../grpc/agent.client';
import { AGENT_ERROR, humanWillReply } from './handover';

interface BridgeCustomer {
  id: string;
  name: string | null;
  phone: string | null;
  blocked: boolean;
}

export interface ShopSettings {
  shopName: string;
  isActive: boolean;
  // The plan ended or its limit is passed.
  pausedByPlan: boolean;
  failedTurnLimit: number;
  tone: string;
  defaultLanguage: string;
}

export interface AgentBridgeDeps {
  findMessage: (
    messageId: string
  ) => Promise<{
    id: string;
    text?: string | null;
    conversation: {
      id: string;
      merchantId: string;
      customerId: string;
      takenOverByHuman: boolean;
    };
  } | null>;
  findCustomer: (customerId: string) => Promise<BridgeCustomer | null>;
  callAgent: (request: ProcessMessageRequest) => Promise<ProcessMessageResponse>;
  deliverReply: (conversationId: string, text: string, imageUrl?: string) => Promise<void>;
  escalate: (
    conversation: { id: string; merchantId: string },
    customer: { id: string; name: string | null; phone: string | null } | null,
    reason: string,
  ) => Promise<void>;
  findShopSettings: (merchantId: string) => Promise<ShopSettings>;
}

export const agentSettings = ({ failedTurnLimit, shopName, tone, defaultLanguage }: ShopSettings): AgentSettings => ({
  // Unset lets the agent use its own default.
  ...(failedTurnLimit > 0 ? { failedTurnLimit } : {}),
  shopName,
  tone,
  defaultLanguage,
});

/** Why the customer must get no automatic answer, or null when the agent may answer. */
export const silentReason = (
  customer: Pick<BridgeCustomer, 'blocked'> | null,
  shop: Pick<ShopSettings, 'isActive' | 'pausedByPlan'>,
): string | null => {
  if (customer?.blocked) return 'customer is blocked';
  if (!shop.isActive) return 'agent is turned off';
  if (shop.pausedByPlan) return 'agent is paused by the plan';
  return null;
};

/**
 * gRPC message destination: load the inbound message
 * and forward it to the Python agent's AgentService.ProcessMessage. The agent's
 * reply is persisted + sent by the backend; DECISION_ESCALATE / unavailability
 * hand the conversation to a human. An empty DECISION_REPLY means a later turn already
 * answered this message. A human-owned conversation, a blocked
 * customer and a shop whose agent is off or paused by the plan never get an auto-reply. If the agent
 * call fails the error is rethrown so the job fails and BullMQ retries it; the last try
 * hands the conversation to a human, so no customer waits for ever. The customer is always told first.
 */
export const runAgentBridge = async (
  messageId: string,
  deps: AgentBridgeDeps,
  lastTry = false,
): Promise<void> => {
  const message = await deps.findMessage(messageId);
  if (!message) {
    throw new Error(`message ${messageId} not found`);
  }
  const { conversation } = message;

  if (conversation.takenOverByHuman) {
    console.log(`[message] ${messageId} -> human owns conversation, skipping agent, reply not auto-sent`);
    return;
  }
  const customer = await deps.findCustomer(conversation.customerId);
  const shop = await deps.findShopSettings(conversation.merchantId);
  const silent = silentReason(customer, shop);
  if (silent) {
    console.log(`[message] ${messageId} -> ${silent}, skipping agent`);
    return;
  }

  // Told before the escalation: a human's chat gets no automatic message.
  const handOver = async (text: string, reason: string) => {
    try {
      await deps.deliverReply(conversation.id, text || humanWillReply(shop.defaultLanguage, message.text ?? ''));
    } catch (err) {
      console.error(`[message] ${messageId} -> the customer was not told about the handover:`, err);
    }
    await deps.escalate(conversation, customer, reason);
  };

  console.log(`[message] ${messageId} -> agent`);
  let response: ProcessMessageResponse;
  try {
    response = await deps.callAgent({
      messageId,
      conversationId: conversation.id,
      merchantId: conversation.merchantId,
      customerId: conversation.customerId,
      trigger: 'TRIGGER_CUSTOMER_MESSAGE',
      settings: agentSettings(shop),
    });
  } catch (err) {
    if (!lastTry) throw err;
    console.error(`[message] ${messageId} -> agent failed on the last try, escalating to human:`, err);
    await handOver('', AGENT_ERROR);
    return;
  }

  if (response.decision === 'DECISION_REPLY') {
    if (!response.text.trim()) {
      console.log(`[message] ${messageId} -> already answered with a later message`);
      return;
    }
    await deps.deliverReply(conversation.id, response.text, response.imageUrl || undefined);
    console.log(`[message] ${messageId} -> agent reply: "${response.text}"`);
    return;
  }

  console.log(`[message] ${messageId} -> agent decision ${response.decision}, escalating to human`);
  await handOver(response.text.trim(), response.escalateReason || AGENT_ERROR);
  console.log(`[message] ${messageId} -> conversation handed to human`);
};

// What back tells the agent about, apart from customer messages.
export interface AgentEvent {
  conversationId: string;
  trigger: 'TRIGGER_ORDER_CREATED' | 'TRIGGER_HANDBACK';
}

export interface AgentEventDeps extends Pick<AgentBridgeDeps, 'callAgent' | 'findShopSettings'> {
  findConversation: (conversationId: string) => Promise<{
    id: string;
    merchantId: string;
    customerId: string;
    takenOverByHuman: boolean;
    currentOrderStatus: string | null;
  } | null>;
}

/**
 * Tell the agent that something happened, so it can update its Session. back sends
 * nothing to the customer for these calls and never escalates from the answer.
 * Sent even when the agent is off or the customer is blocked: no LLM runs, and the
 * Session must know the order when the agent answers again.
 */
export const runAgentEvent = async (event: AgentEvent, deps: AgentEventDeps): Promise<void> => {
  const { conversationId, trigger } = event;
  const conversation = await deps.findConversation(conversationId);
  if (!conversation) {
    throw new Error(`conversation ${conversationId} not found`);
  }
  if (conversation.takenOverByHuman) {
    console.log(`[agent-event] ${trigger} ${conversationId} -> human owns conversation, skipping agent`);
    return;
  }
  let sent: AgentTrigger = trigger;
  if (trigger === 'TRIGGER_ORDER_CREATED' && conversation.currentOrderStatus !== 'PENDING') {
    if (conversation.currentOrderStatus !== 'CONFIRMED') {
      console.log(`[agent-event] ${trigger} ${conversationId} -> no open order, skipping agent`);
      return;
    }
    // Paid: nothing to confirm, but the agent must know the order.
    sent = 'TRIGGER_ORDER_CONFIRMED';
  }

  await deps.callAgent({
    messageId: '',
    conversationId: conversation.id,
    merchantId: conversation.merchantId,
    customerId: conversation.customerId,
    trigger: sent,
    settings: agentSettings(await deps.findShopSettings(conversation.merchantId)),
  });
  console.log(`[agent-event] ${trigger} ${conversationId} -> agent told`);
};
