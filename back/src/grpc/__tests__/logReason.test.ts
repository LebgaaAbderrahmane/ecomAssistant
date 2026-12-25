import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { logReason } from '../toolResponse';

describe('logReason', () => {
  it('keeps the reason', () => {
    assert.equal(logReason('All items in an order must use the same currency'), 'All items in an order must use the same currency');
  });

  it('hides every quoted value, also when the customer typed a quote', () => {
    assert.equal(logReason('No commune "Fake "Town" 9" in the wilaya "Oran"'), 'No commune "..."');
    assert.equal(logReason('No product matching "my name\nis Test" exists'), 'No product matching "..." exists');
  });

  it('is short, and absent on success', () => {
    assert.equal(logReason('x'.repeat(500))?.length, 200);
    assert.equal(logReason(''), undefined);
  });
});
