import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runAgentEvent, type AgentEventDeps, type ShopSettings } from '../agentBridgeCore';
import type { ProcessMessageRequest } from '../../../grpc/agent.client';

const shop: ShopSettings = {
  shopName: 'Dar Sneakers',
  isActive: true,
  pausedByPlan: false,
  failedTurnLimit: 4,
  tone: 'friendly',
  defaultLanguage: 'auto',
};

const conversation = {
  id: 'conv-1',
  merchantId: 'mer-1',
  customerId: 'cus-1',
  takenOverByHuman: false,
  currentOrderStatus: 'PENDING',
};

const makeDeps = (overrides: Partial<AgentEventDeps> = {}) => {
  const requests: ProcessMessageRequest[] = [];
  const deps: AgentEventDeps = {
    findConversation: async () => conversation,
    findShopSettings: async () => shop,
    callAgent: async (request) => {
      requests.push(request);
      return { decision: 'DECISION_UNSPECIFIED', text: '' };
    },
    ...overrides,
  };
  return { deps, requests };
};

describe('runAgentEvent', () => {
  it('handback: tells the agent, with no message id', async () => {
    const { deps, requests } = makeDeps();

    await runAgentEvent({ conversationId: 'conv-1', trigger: 'TRIGGER_HANDBACK' }, deps);

    assert.deepEqual(requests, [
      {
        messageId: '',
        conversationId: 'conv-1',
        merchantId: 'mer-1',
        customerId: 'cus-1',
        trigger: 'TRIGGER_HANDBACK',
        settings: { failedTurnLimit: 4, shopName: 'Dar Sneakers', tone: 'friendly', defaultLanguage: 'auto' },
      },
    ]);
  });

  it('order_created: tells the agent when the order waits for COD confirmation', async () => {
    const { deps, requests } = makeDeps();

    await runAgentEvent({ conversationId: 'conv-1', trigger: 'TRIGGER_ORDER_CREATED' }, deps);

    assert.equal(requests.length, 1);
    assert.equal(requests[0].trigger, 'TRIGGER_ORDER_CREATED');
  });

  it('order_created: a paid order asks no confirmation, but the agent reads it', async () => {
    const { deps, requests } = makeDeps({
      findConversation: async () => ({ ...conversation, currentOrderStatus: 'CONFIRMED' }),
    });

    await runAgentEvent({ conversationId: 'conv-1', trigger: 'TRIGGER_ORDER_CREATED' }, deps);

    assert.deepEqual(requests.map((r) => r.trigger), ['TRIGGER_ORDER_CONFIRMED']);
  });

  it('order_created: stays quiet when no order is open', async () => {
    for (const currentOrderStatus of ['CANCELLED', null]) {
      const { deps, requests } = makeDeps({
        findConversation: async () => ({ ...conversation, currentOrderStatus }),
      });

      await runAgentEvent({ conversationId: 'conv-1', trigger: 'TRIGGER_ORDER_CREATED' }, deps);

      assert.equal(requests.length, 0, `order status ${currentOrderStatus}`);
    }
  });

  it('handback: is sent even when the merchant left no open order', async () => {
    const { deps, requests } = makeDeps({
      findConversation: async () => ({ ...conversation, currentOrderStatus: null }),
    });

    await runAgentEvent({ conversationId: 'conv-1', trigger: 'TRIGGER_HANDBACK' }, deps);

    assert.equal(requests.length, 1);
  });

  it('takeover: the agent is not called', async () => {
    for (const trigger of ['TRIGGER_ORDER_CREATED', 'TRIGGER_HANDBACK'] as const) {
      const { deps, requests } = makeDeps({
        findConversation: async () => ({ ...conversation, takenOverByHuman: true }),
      });

      await runAgentEvent({ conversationId: 'conv-1', trigger }, deps);

      assert.equal(requests.length, 0, trigger);
    }
  });

  it('agent turned off: still told, so its Session is right when the merchant turns it on', async () => {
    const { deps, requests } = makeDeps({ findShopSettings: async () => ({ ...shop, isActive: false }) });

    await runAgentEvent({ conversationId: 'conv-1', trigger: 'TRIGGER_ORDER_CREATED' }, deps);

    assert.equal(requests.length, 1);
  });

  it('agent down: error rethrown so the job fails and BullMQ retries', async () => {
    const { deps } = makeDeps({
      callAgent: async () => {
        throw new Error('agent unreachable');
      },
    });

    await assert.rejects(
      () => runAgentEvent({ conversationId: 'conv-1', trigger: 'TRIGGER_HANDBACK' }, deps),
      /agent unreachable/,
    );
  });

  it('unknown conversation: the job fails', async () => {
    const { deps } = makeDeps({ findConversation: async () => null });

    await assert.rejects(
      () => runAgentEvent({ conversationId: 'gone', trigger: 'TRIGGER_HANDBACK' }, deps),
      /gone/,
    );
  });
});
