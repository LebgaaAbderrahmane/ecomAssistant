import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { clearNoAnswer } from '../noAnswer';

describe('clearNoAnswer', () => {
  it('clears the mark of the conversation', async () => {
    const seen: string[] = [];
    await clearNoAnswer('c1', async (id) => void seen.push(id));
    assert.deepEqual(seen, ['c1']);
  });

  it('does not throw when the update fails', async () => {
    await clearNoAnswer('c1', async () => {
      throw new Error('db down');
    });
  });
});
