import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { contactFromOrder, normalizePhone, productFromShopify } from '../shopifyMapping';

const snowboard = {
  id: 1, title: 'Snowboard', status: 'active', published_at: '2026-01-01', images: [{ src: 'https://x/1.png' }],
  variants: [{ price: '600.00', inventory_management: 'shopify', inventory_policy: 'deny', inventory_quantity: 3 }],
};
const stock = (variant: object) =>
  productFromShopify({ ...snowboard, variants: [{ ...snowboard.variants[0], ...variant }] }, 'DZD').stockStatus;

describe('productFromShopify', () => {
  it('keeps the currency of the store', () => {
    const product = productFromShopify(snowboard, 'USD');
    assert.deepEqual([product.price, product.currency, product.images], [600, 'USD', ['https://x/1.png']]);
  });

  it('a product with no stock count, or sold without stock, can be bought', () => {
    assert.equal(stock({ inventory_management: null, inventory_quantity: 0 }), 'in_stock');
    assert.equal(stock({ inventory_policy: 'continue', inventory_quantity: 0 }), 'in_stock');
    assert.equal(stock({ inventory_quantity: 0 }), 'out_of_stock');
  });

  it('draft, archived and unpublished products are not for sale', () => {
    const available = (change: object) => productFromShopify({ ...snowboard, ...change }, 'DZD').available;
    assert.equal(available({}), true);
    assert.equal(available({ status: 'draft' }), false);
    assert.equal(available({ status: 'archived' }), false);
    assert.equal(available({ published_at: null }), false);
  });
});

describe('normalizePhone', () => {
  for (const [written, expected] of [
    ['0550 12 34 56', '+213550123456'],
    ['550123456', '+213550123456'],
    ['+213 550 12 34 56', '+213550123456'],
    ['00213550123456', '+213550123456'],
    ['+33612345678', '+33612345678'],
    ['', null],
    ['non', null],
  ] as const) {
    it(`"${written}" -> ${expected}`, () => assert.equal(normalizePhone(written), expected));
  }
});

describe('contactFromOrder', () => {
  it('takes the phone from the delivery address when the customer profile has none', () => {
    const order = { customer: { first_name: 'Ali', phone: null }, shipping_address: { phone: '0550123456', city: 'Oran', address1: 'rue 1' } };
    assert.deepEqual(contactFromOrder(order), {
      phone: '+213550123456', name: 'Ali', wilaya: '', commune: 'Oran', address: 'rue 1',
    });
  });

  it('an order with no address and no customer is still readable', () => {
    assert.deepEqual(contactFromOrder({}), { phone: null, name: 'Client', wilaya: '', commune: '', address: '' });
  });
});
