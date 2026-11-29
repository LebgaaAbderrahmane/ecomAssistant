import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveChat, type ResolveDeps } from '../handBack';

// One chat a human holds, one the agent already owns.
const makeDeps = (overrides: Partial<ResolveDeps> = {}) => {
  const chats = new Map([
    ['conv-held', { takenOverByHuman: true, resolved: false }],
    ['conv-free', { takenOverByHuman: false, resolved: false }],
  ]);
  const handbacks: string[] = [];
  const deps: ResolveDeps = {
    release: async (id) => {
      const chat = chats.get(id)!;
      if (!chat.takenOverByHuman) return false;
      Object.assign(chat, { takenOverByHuman: false, resolved: true });
      return true;
    },
    closeReleased: async (id) => {
      const chat = chats.get(id)!;
      if (!chat.takenOverByHuman) chat.resolved = true;
    },
    sendHandback: async (id) => {
      // The agent skips a conversation a human still owns, so the release comes first.
      assert.equal(chats.get(id)!.takenOverByHuman, false);
      handbacks.push(id);
    },
    ...overrides,
  };
  return { deps, chats, handbacks };
};

describe('resolveChat', () => {
  it('a held chat goes back to the agent, then gets a handback', async () => {
    const { deps, chats, handbacks } = makeDeps();

    await resolveChat('conv-held', deps);

    assert.deepEqual(chats.get('conv-held'), { takenOverByHuman: false, resolved: true });
    assert.deepEqual(handbacks, ['conv-held']);
  });

  it('a chat the agent already owns is only marked resolved, with no handback', async () => {
    const { deps, chats, handbacks } = makeDeps();

    await resolveChat('conv-free', deps);

    assert.equal(chats.get('conv-free')!.resolved, true);
    assert.deepEqual(handbacks, []);
  });

  it('two resolves at the same time send one handback', async () => {
    const { deps, handbacks } = makeDeps();

    await Promise.all([resolveChat('conv-held', deps), resolveChat('conv-held', deps)]);

    assert.deepEqual(handbacks, ['conv-held']);
  });

  it('a handback that cannot be queued does not undo or fail the resolve', async () => {
    const { deps, chats } = makeDeps({
      sendHandback: async () => {
        throw new Error('redis is down');
      },
    });

    await resolveChat('conv-held', deps);

    assert.deepEqual(chats.get('conv-held'), { takenOverByHuman: false, resolved: true });
  });
});
