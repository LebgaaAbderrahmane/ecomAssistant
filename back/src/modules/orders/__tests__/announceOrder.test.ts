import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { announceOrderCreated, type AnnounceOrderDeps } from '../announceOrder';

const announce = async (status: string | null) => {
  const sent: string[][] = [];
  const deps: AnnounceOrderDeps = {
    findWhatsAppStatus: async () => status,
    sendOrderCreated: async (conversationId, orderId) => {
      sent.push([conversationId, orderId]);
    },
  };
  await announceOrderCreated({ merchantId: 'mer-1', conversationId: 'conv-1', orderId: 'o1' }, deps);
  return sent;
};

describe('announceOrderCreated', () => {
  it('tells the agent when WhatsApp can reach the customer', async () => {
    for (const status of ['connected', 'ready']) {
      assert.deepEqual(await announce(status), [['conv-1', 'o1']], status);
    }
  });

  it('stays quiet when WhatsApp is not connected', async () => {
    for (const status of ['connecting', 'disconnected', null]) {
      assert.deepEqual(await announce(status), [], `status ${status}`);
    }
  });
});
