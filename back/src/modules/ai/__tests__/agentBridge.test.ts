import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runAgentBridge, type AgentBridgeDeps, type ShopSettings } from '../agentBridgeCore';

const shop: ShopSettings = {
  shopName: 'Dar Sneakers',
  isActive: true,
  pausedByPlan: false,
  failedTurnLimit: 5,
  tone: 'formal',
  defaultLanguage: 'french',
};

const makeDeps = (overrides: Partial<AgentBridgeDeps> = {}): AgentBridgeDeps => ({
  findMessage: async () => ({
    id: 'm1',
    conversation: {
      id: 'conv-1',
      merchantId: 'mer-1',
      customerId: 'cus-1',
      takenOverByHuman: false,
    },
  }),
  findCustomer: async () => ({ id: 'cus-1', name: 'Client', phone: '+21369999991', blocked: false }),
  callAgent: async () => ({ decision: 'DECISION_REPLY', text: 'Bonjour, comment puis-je vous aider ?' }),
  deliverReply: async () => {},
  escalate: async () => {},
  findShopSettings: async () => shop,
  ...overrides,
});

describe('runAgentBridge error paths', () => {
  it('takeover: reply suppressed — agent never called, nothing delivered', async (t) => {
    let agentCalled = 0;
    let delivered = 0;
    const deps = makeDeps({
      findMessage: async () => ({
        id: 'm1',
        conversation: {
          id: 'conv-1',
          merchantId: 'mer-1',
          customerId: 'cus-1',
          takenOverByHuman: true,
        },
      }),
      callAgent: async () => {
        agentCalled++;
        return { decision: 'DECISION_REPLY', text: 'auto reply' };
      },
      deliverReply: async () => {
        delivered++;
      },
    });

    await runAgentBridge('m1', deps);

    assert.equal(agentCalled, 0);
    assert.equal(delivered, 0);
  });

  it('agent down: error rethrown so the job fails and BullMQ retries', async () => {
    const deps = makeDeps({
      callAgent: async () => {
        throw new Error('agent unreachable');
      },
    });

    await assert.rejects(() => runAgentBridge('m1', deps), /agent unreachable/);
  });

  it('agent down on the last try: the customer is told, then the chat goes to a human', async () => {
    const calls: string[] = [];
    let escalated = 0;
    const deps = makeDeps({
      callAgent: async () => {
        throw new Error('agent unreachable');
      },
      deliverReply: async (_id, text) => void calls.push(text),
      escalate: async (_conversation, _customer, reason) => {
        escalated++;
        calls.push(reason);
      },
    });

    await runAgentBridge('m1', deps, true);

    assert.equal(escalated, 1);
    assert.deepEqual(calls, ['Une personne de la boutique va vous répondre bientôt.', 'agent_error']);
  });

  it('an empty reply: a later message got the answer, so nothing is sent', async () => {
    const calls: string[] = [];
    const deps = makeDeps({
      callAgent: async () => ({ decision: 'DECISION_REPLY', text: '' }),
      deliverReply: async () => {
        calls.push('reply');
      },
      escalate: async () => {
        calls.push('escalate');
      },
    });

    await runAgentBridge('m1', deps);

    assert.deepEqual(calls, []);
  });

  it('reply decision: agent text is delivered via deliverReply', async (t) => {
    const delivered: Array<[string, string]> = [];
    let escalated = 0;
    const deps = makeDeps({
      callAgent: async () => ({ decision: 'DECISION_REPLY', text: 'Voici votre réponse' }),
      deliverReply: async (conversationId, text) => {
        delivered.push([conversationId, text]);
      },
      escalate: async () => {
        escalated++;
      },
    });

    await runAgentBridge('m1', deps);

    assert.deepEqual(delivered, [['conv-1', 'Voici votre réponse']]);
    assert.equal(escalated, 0);
  });

  it('escalate decision with no text (the agent crashed): back tells the customer itself', async () => {
    const calls: string[] = [];
    const deps = makeDeps({
      callAgent: async () => ({ decision: 'DECISION_ESCALATE', text: '' }),
      deliverReply: async (_id, text) => void calls.push(text),
      escalate: async (_conversation, _customer, reason) => void calls.push(reason),
    });

    await runAgentBridge('m1', deps);

    assert.deepEqual(calls, ['Une personne de la boutique va vous répondre bientôt.', 'agent_error']);
  });

  it('the customer cannot be told: the chat still goes to a human', async () => {
    let escalated = 0;
    const deps = makeDeps({
      callAgent: async () => ({ decision: 'DECISION_ESCALATE', text: 'x', escalateReason: 'angry' }),
      deliverReply: async () => {
        throw new Error('database down');
      },
      escalate: async () => void escalated++,
    });

    await runAgentBridge('m1', deps);

    assert.equal(escalated, 1);
  });

  for (const [defaultLanguage, text, told] of [
    ['auto', 'win rahi la commande?', 'Wahed men l\'boutique rah yjawbek dorka.'],
    ['auto', 'وين الكوموند؟', 'واحد من البوتيك راه يجاوبك دركا.'],
    ['auto', 'Bonjour, je voudrais savoir où est ma commande', 'Une personne de la boutique va vous répondre bientôt.'],
    ['derdja', 'وين الكوموند؟', 'واحد من البوتيك راه يجاوبك دركا.'],
    ['arabic', 'win rahi la commande?', 'سيرد عليك أحد موظفي المتجر قريبًا.'],
  ]) {
    it(`the text of back follows the shop's language and the customer's letters (${defaultLanguage}: ${text})`, async () => {
      const sent: string[] = [];
      const deps = makeDeps({
        callAgent: async () => ({ decision: 'DECISION_ESCALATE', text: '' }),
        findMessage: async () => ({
          id: 'm1', text, conversation: { id: 'conv-1', merchantId: 'mer-1', customerId: 'cus-1', takenOverByHuman: false },
        }),
        findShopSettings: async () => ({ ...shop, defaultLanguage }),
        deliverReply: async (_id, reply) => void sent.push(reply),
      });

      await runAgentBridge('m1', deps);

      assert.deepEqual(sent, [told]);
    });
  }

  it('escalate decision with a text: the customer is told first', async () => {
    const calls: string[] = [];
    const deps = makeDeps({
      callAgent: async () => ({ decision: 'DECISION_ESCALATE', text: 'Une personne va vous répondre.', escalateReason: 'asked_human' }),
      deliverReply: async (_id, text) => void calls.push(text),
      escalate: async (_conversation, _customer, reason) => void calls.push(reason),
    });

    await runAgentBridge('m1', deps);

    assert.deepEqual(calls, ['Une personne va vous répondre.', 'asked_human']);
  });

  it('unavailable decision: escalates to a human as well', async (t) => {
    let escalated = 0;
    const deps = makeDeps({
      callAgent: async () => ({ decision: 'DECISION_UNAVAILABLE', text: '' }),
      escalate: async () => {
        escalated++;
      },
    });

    await runAgentBridge('m1', deps);

    assert.equal(escalated, 1);
  });
});

describe('runAgentBridge stays silent', () => {
  const silentCases: Array<[string, Partial<AgentBridgeDeps>]> = [
    [
      'blocked customer',
      { findCustomer: async () => ({ id: 'cus-1', name: 'Client', phone: '+21369999991', blocked: true }) },
    ],
    ['agent turned off', { findShopSettings: async () => ({ ...shop, isActive: false }) }],
    ['agent paused by the plan', { findShopSettings: async () => ({ ...shop, pausedByPlan: true }) }],
  ];

  for (const [name, overrides] of silentCases) {
    it(`${name}: no agent call, no reply, no escalation`, async () => {
      const calls: string[] = [];
      const deps = makeDeps({
        callAgent: async () => {
          calls.push('agent');
          return { decision: 'DECISION_REPLY', text: 'auto reply' };
        },
        deliverReply: async () => {
          calls.push('reply');
        },
        escalate: async () => {
          calls.push('escalate');
        },
        ...overrides,
      });

      await runAgentBridge('m1', deps);

      assert.deepEqual(calls, []);
    });
  }

  it('unblocked customer: the next message gets a reply', async () => {
    let blocked = true;
    const delivered: string[] = [];
    const deps = makeDeps({
      findCustomer: async () => ({ id: 'cus-1', name: 'Client', phone: null, blocked }),
      deliverReply: async (_conversationId, text) => {
        delivered.push(text);
      },
    });

    await runAgentBridge('m1', deps);
    blocked = false;
    await runAgentBridge('m2', deps);

    assert.equal(delivered.length, 1);
  });
});

describe('runAgentBridge request', () => {
  it('sends the customer_message trigger and the merchant settings', async () => {
    const requests: unknown[] = [];
    const deps = makeDeps({
      findShopSettings: async (merchantId) => {
        assert.equal(merchantId, 'mer-1');
        return shop;
      },
      callAgent: async (request) => {
        requests.push(request);
        return { decision: 'DECISION_REPLY', text: 'ok' };
      },
    });

    await runAgentBridge('m1', deps);

    assert.deepEqual(requests, [
      {
        messageId: 'm1',
        conversationId: 'conv-1',
        merchantId: 'mer-1',
        customerId: 'cus-1',
        trigger: 'TRIGGER_CUSTOMER_MESSAGE',
        settings: { failedTurnLimit: 5, shopName: 'Dar Sneakers', tone: 'formal', defaultLanguage: 'french' },
      },
    ]);
  });

  it('leaves the failed turn limit unset when the merchant has no usable value', async () => {
    for (const stored of [0, -2]) {
      const requests: Array<{ settings: { failedTurnLimit?: number } }> = [];
      const deps = makeDeps({
        findShopSettings: async () => ({ ...shop, failedTurnLimit: stored }),
        callAgent: async (request) => {
          requests.push(request);
          return { decision: 'DECISION_REPLY', text: 'ok' };
        },
      });

      await runAgentBridge('m1', deps);

      assert.equal(requests[0].settings.failedTurnLimit, undefined, `stored value ${stored}`);
    }
  });
});
