import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { waitsForCodConfirmation } from '../confirmationRules';

describe('waitsForCodConfirmation', () => {
  it('asks only for an order that is still PENDING', () => {
    assert.equal(waitsForCodConfirmation('PENDING'), true);
  });

  it('does not ask for an order that is already decided or on its way', () => {
    for (const status of ['CONFIRMED', 'CANCELLED', 'SHIPPED', 'DELIVERED']) {
      assert.equal(waitsForCodConfirmation(status), false, status);
    }
  });
});
