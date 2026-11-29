import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { holdAgent, type HoldAgentDeps } from '../holdAgent';

// Two conversations behind the picked orders. Only conv-held is under takeover.
const makeDeps = (overrides: Partial<HoldAgentDeps> = {}) => {
  const takenOver = new Map([
    ['conv-held', true],
    ['conv-free', false],
  ]);
  const handbacks: string[] = [];
  const deps: HoldAgentDeps = {
    findHeld: async () => [...takenOver].filter(([, held]) => held).map(([id]) => id),
    setHold: async (_merchantId, _orderIds, hold) => {
      for (const id of takenOver.keys()) takenOver.set(id, hold);
      return takenOver.size;
    },
    sendHandback: async (conversationId) => {
      // The agent skips a conversation a human still owns, so the release comes first.
      assert.equal(takenOver.get(conversationId), false);
      handbacks.push(conversationId);
    },
    ...overrides,
  };
  return { deps, handbacks };
};

describe('holdAgent', () => {
  it('resume: sends a handback only for the chats a human really held', async () => {
    const { deps, handbacks } = makeDeps();

    const count = await holdAgent('mer-1', ['o1', 'o2'], false, deps);

    assert.equal(count, 2);
    assert.deepEqual(handbacks, ['conv-held']);
  });

  it('hold: sends no handback', async () => {
    const { deps, handbacks } = makeDeps();

    await holdAgent('mer-1', ['o1', 'o2'], true, deps);

    assert.deepEqual(handbacks, []);
  });

  it('a handback that cannot be queued does not undo or fail the resume', async () => {
    const { deps } = makeDeps({
      sendHandback: async () => {
        throw new Error('redis is down');
      },
    });

    const count = await holdAgent('mer-1', ['o1', 'o2'], false, deps);

    assert.equal(count, 2);
  });
});
