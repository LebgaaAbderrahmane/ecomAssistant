import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { updateShopNameSchema } from '../auth.validator';

describe('updateShopNameSchema', () => {
  it('trims the shop name and drops every other field', () => {
    assert.deepEqual(updateShopNameSchema.parse({ shopName: '  Dar Sneakers ', email: 'x@example.test' }), {
      shopName: 'Dar Sneakers',
    });
  });

  it('refuses an empty, blank, short or too long name', () => {
    for (const shopName of [undefined, '', '    ', 'a', 'a'.repeat(65)]) {
      assert.equal(updateShopNameSchema.safeParse({ shopName }).success, false, String(shopName));
    }
  });
});
