import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { processMessageDeadline } from '../agentDeadline';

const NOW = 1_000_000;

describe('ProcessMessage deadline', () => {
  it('a customer message waits for the 8 s Turn plus a small margin', () => {
    const waitMs = processMessageDeadline('TRIGGER_CUSTOMER_MESSAGE', NOW) - NOW;

    assert.ok(waitMs > 8_000, `${waitMs} ms leaves no room for the 8 s Turn`);
    assert.ok(waitMs <= 15_000, `${waitMs} ms holds a relay worker too long`);
  });

  it('an event waits 10 s', () => {
    assert.equal(processMessageDeadline('TRIGGER_HANDBACK', NOW), NOW + 10_000);
    assert.equal(processMessageDeadline('TRIGGER_ORDER_CREATED', NOW), NOW + 10_000);
  });
});
