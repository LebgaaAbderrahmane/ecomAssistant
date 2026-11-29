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
    findConversations: async () => [...takenOver.keys()],
    pause: async () => {
      for (const id of takenOver.keys()) takenOver.set(id, true);
      return takenOver.size;
    },
    release: async (conversationId) => {
      if (!takenOver.get(conversationId)) return false;
      takenOver.set(conversationId, false);
      return true;
    },
    sendHandback: async (conversationId) => {
      // The agent skips a conversation a human still owns, so the release comes first.
      assert.equal(takenOver.get(conversationId), false);
      handbacks.push(conversationId);
    },
    ...overrides,
  };
  return { deps, takenOver, handbacks };
};

describe('holdAgent', () => {
  it('resume: sends a handback only for the chats a human really held', async () => {
    const { deps, handbacks } = makeDeps();

    const count = await holdAgent('mer-1', ['o1', 'o2'], false, deps);

    assert.equal(count, 2);
    assert.deepEqual(handbacks, ['conv-held']);
  });

  it('resume twice at the same time sends one handback', async () => {
    const { deps, handbacks } = makeDeps();

    await Promise.all([
      holdAgent('mer-1', ['o1', 'o2'], false, deps),
      holdAgent('mer-1', ['o1', 'o2'], false, deps),
    ]);

    assert.deepEqual(handbacks, ['conv-held']);
  });

  it('hold: takes over every chat and sends no handback', async () => {
    const { deps, takenOver, handbacks } = makeDeps();

    const count = await holdAgent('mer-1', ['o1', 'o2'], true, deps);

    assert.equal(count, 2);
    assert.deepEqual([...takenOver.values()], [true, true]);
    assert.deepEqual(handbacks, []);
  });

  it('a handback that cannot be queued does not undo or fail the resume', async () => {
    const { deps, takenOver } = makeDeps({
      sendHandback: async () => {
        throw new Error('redis is down');
      },
    });

    const count = await holdAgent('mer-1', ['o1', 'o2'], false, deps);

    assert.equal(count, 2);
    assert.equal(takenOver.get('conv-held'), false);
  });
});
