import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { canModifyOrder } from '../tools/orderRules';

describe('canModifyOrder', () => {
  it('lets a chat order change after the customer said yes (CONFIRMED)', () => {
    assert.equal(canModifyOrder('PENDING'), true);
    assert.equal(canModifyOrder('CONFIRMED'), true);
  });

  it('blocks a change once the parcel has left', () => {
    assert.equal(canModifyOrder('SHIPPED'), false);
    assert.equal(canModifyOrder('DELIVERED'), false);
    assert.equal(canModifyOrder('CANCELLED'), false);
  });
});
