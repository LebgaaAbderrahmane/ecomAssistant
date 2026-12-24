import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  contactFromOrder,
  normalizePhone,
  orderNumberFromShopify,
  orderLinesFromShopify,
  orderTotalFromShopify,
  productFromShopify,
} from '../shopifyMapping';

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

  it('a missing inventory_management is not read as "stock is not tracked"', () => {
    assert.equal(stock({ inventory_management: undefined, inventory_quantity: 0 }), 'out_of_stock');
    assert.equal(stock({ inventory_management: undefined, inventory_quantity: 2 }), 'in_stock');
  });

  it('draft, archived and unpublished products are not for sale', () => {
    const available = (change: object) => productFromShopify({ ...snowboard, ...change }, 'DZD').available;
    assert.equal(available({}), true);
    assert.equal(available({ status: 'draft' }), false);
    assert.equal(available({ status: 'archived' }), false);
    assert.equal(available({ published_at: null }), false);
  });

  it('sets price to the lowest in-stock variant price and saves optionNames', () => {
    const shoes = {
      ...snowboard,
      title: 'Shoes',
      options: [
        { name: 'Size', position: 1, values: ['41', '42', '43'] },
        { name: 'Color', position: 2, values: ['Black'] },
      ],
      variants: [
        { id: 1, title: '41 / Black', option1: '41', option2: 'Black', price: '10000.00', inventory_management: 'shopify', inventory_policy: 'deny', inventory_quantity: 0 },
        { id: 2, title: '42 / Black', option1: '42', option2: 'Black', price: '13000.00', inventory_management: 'shopify', inventory_policy: 'deny', inventory_quantity: 2 },
        { id: 3, title: '43 / Black', option1: '43', option2: 'Black', price: '12000.00', inventory_management: 'shopify', inventory_policy: 'deny', inventory_quantity: 1 },
      ],
    };
    const product = productFromShopify(shoes, 'DZD');
    assert.equal(product.price, 12000);
    assert.deepEqual(product.optionNames, ['Size', 'Color']);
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

describe('orderNumberFromShopify', () => {
  for (const [order, expected] of [
    [{ id: 1, name: '#1001', order_number: 1001 }, '1001'],
    [{ id: 1, name: 'DZ-1001', order_number: 1001 }, 'DZ-1001'],
    [{ id: 1, order_number: 1001 }, '1001'],
    [{ id: 1 }, null],
  ] as const) {
    it(`${JSON.stringify(order)} -> ${expected}`, () => assert.equal(orderNumberFromShopify(order), expected));
  }
});

describe('orderLinesFromShopify', () => {
  it('maps every line with option, variantId, position, and unit price after discounts', () => {
    const order = {
      line_items: [
        {
          product_id: 101,
          variant_id: 201,
          title: 'Shoes',
          variant_title: '42 / Black',
          quantity: 2,
          price: '5000.00',
          discount_allocations: [{ amount: '1000.00' }],
        },
        {
          product_id: 102,
          variant_id: 202,
          title: 'Shirt',
          variant_title: 'Default Title',
          quantity: 1,
          price: '3000.00',
          discount_allocations: [],
        },
        {
          product_id: null,
          variant_id: null,
          title: 'Gift wrap',
          variant_title: null,
          quantity: 3,
          price: '100.00',
          discount_allocations: [{ amount: '10.00' }, { amount: '5.00' }],
        },
      ],
    };

    assert.deepEqual(orderLinesFromShopify(order), [
      {
        platformProductId: '101',
        title: 'Shoes',
        variantId: '201',
        optionLabel: '42 / Black',
        quantity: 2,
        unitPrice: 4500,
        rawPrice: '5000.00',
        position: 0,
      },
      {
        platformProductId: '102',
        title: 'Shirt',
        variantId: '202',
        optionLabel: '',
        quantity: 1,
        unitPrice: 3000,
        rawPrice: '3000.00',
        position: 1,
      },
      {
        platformProductId: null,
        title: 'Gift wrap',
        variantId: null,
        optionLabel: '',
        quantity: 3,
        unitPrice: 95,
        rawPrice: '100.00',
        position: 2,
      },
    ]);
  });

  it('rounds discounted unit price to 2 decimals and never goes below zero', () => {
    const order = {
      line_items: [
        { product_id: 1, variant_id: 2, title: 'Pen', variant_title: '', quantity: 3, price: '100.00', discount_allocations: [{ amount: '10.00' }] },
        { product_id: 3, variant_id: 4, title: 'Free', variant_title: 'Default Title', quantity: 1, price: '50.00', discount_allocations: [{ amount: '80.00' }] },
      ],
    };

    const lines = orderLinesFromShopify(order);
    assert.equal(lines[0].unitPrice, 96.67);
    assert.equal(lines[1].unitPrice, 0);
  });

  it('uses current_quantity, drops zero-quantity lines, and divides discounts by original quantity', () => {
    const order = {
      total_price: '16000.00',
      current_total_price: '5100.00',
      line_items: [
        {
          product_id: 101,
          variant_id: 201,
          title: 'Removed',
          variant_title: 'M',
          quantity: 2,
          current_quantity: 0,
          price: '3000.00',
          discount_allocations: [],
        },
        {
          product_id: 102,
          variant_id: 202,
          title: 'ZeroQty',
          variant_title: '',
          quantity: 0,
          price: '1000.00',
          discount_allocations: [],
        },
        {
          product_id: 103,
          variant_id: 203,
          title: 'Shoes',
          variant_title: '42',
          quantity: 2,
          current_quantity: 1,
          price: '5000.00',
          discount_allocations: [{ amount: '1000.00' }],
        },
      ],
    };

    assert.deepEqual(orderLinesFromShopify(order), [
      {
        platformProductId: '103',
        title: 'Shoes',
        variantId: '203',
        optionLabel: '42',
        quantity: 1,
        unitPrice: 4500,
        rawPrice: '5000.00',
        position: 0,
      },
    ]);
    assert.equal(orderTotalFromShopify(order), 5100);
    assert.equal(orderTotalFromShopify({ total_price: '9000.00' }), 9000);
  });
});
