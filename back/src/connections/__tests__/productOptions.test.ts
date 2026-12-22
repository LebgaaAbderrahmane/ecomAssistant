import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  lowestProductPrice,
  optionNamesFromShopify,
  productOptions,
  resolveOrderVariant,
} from '../productOptions';

describe('productOptions', () => {
  it('returns no options when the only variant is Default Title or variants are empty', () => {
    assert.deepEqual(productOptions([]), []);
    assert.deepEqual(productOptions(null), []);
    assert.deepEqual(
      productOptions([
        { id: 1, title: 'Default Title', option1: 'Default Title', price: '4500.00', inventory_management: null },
      ]),
      [],
    );
  });

  it('reads option1..3, label, price and stock using variantCanBuy', () => {
    const variants = [
      {
        id: 101,
        title: '42 / Black',
        option1: '42',
        option2: 'Black',
        option3: null,
        price: '12000.00',
        inventory_management: 'shopify',
        inventory_policy: 'deny',
        inventory_quantity: 4,
      },
      {
        id: 102,
        title: '43 / White',
        option1: '43',
        option2: 'White',
        price: '13500.50',
        inventory_management: 'shopify',
        inventory_policy: 'deny',
        inventory_quantity: 0,
      },
      {
        id: 103,
        title: '44 / Red',
        option1: '44',
        option2: 'Red',
        price: '12500',
        inventory_management: 'shopify',
        inventory_policy: 'continue',
        inventory_quantity: 0,
      },
    ];

    assert.deepEqual(productOptions(variants), [
      { variantId: '101', values: ['42', 'Black'], label: '42 / Black', price: 12000, inStock: true },
      { variantId: '102', values: ['43', 'White'], label: '43 / White', price: 13500.5, inStock: false },
      { variantId: '103', values: ['44', 'Red'], label: '44 / Red', price: 12500, inStock: true },
    ]);
  });

  it('falls back to splitting title when option1..3 are absent', () => {
    const variants = [{ id: 'v1', title: 'M / Blue', price: '6000', inventory_management: null }];

    assert.deepEqual(productOptions(variants), [
      { variantId: 'v1', values: ['M', 'Blue'], label: 'M / Blue', price: 6000, inStock: true },
    ]);
  });

  it('keeps a single variant whose title is not Default Title', () => {
    const variants = [{ id: 55, title: 'Unique 50ml', option1: 'Unique 50ml', price: '3200', inventory_management: null }];

    assert.deepEqual(productOptions(variants), [
      { variantId: '55', values: ['Unique 50ml'], label: 'Unique 50ml', price: 3200, inStock: true },
    ]);
  });

  it('uses fallback product price when a variant has no price instead of 0', () => {
    const variants = [
      { id: 70, title: 'M', option1: 'M', inventory_management: null },
      { id: 71, title: 'L', option1: 'L', price: '', inventory_management: null },
      { id: 72, title: 'XL', option1: 'XL', price: null as unknown as string, inventory_management: null },
    ];

    assert.deepEqual(productOptions(variants, 6500), [
      { variantId: '70', values: ['M'], label: 'M', price: 6500, inStock: true },
      { variantId: '71', values: ['L'], label: 'L', price: 6500, inStock: true },
      { variantId: '72', values: ['XL'], label: 'XL', price: 6500, inStock: true },
    ]);

    const resolved = resolveOrderVariant(
      { name: 'Shirt', price: 6500, stockStatus: 'in_stock', variants },
      '70',
    );
    assert.deepEqual(resolved, { ok: true, variantId: '70', optionLabel: 'M', unitPrice: 6500 });
  });
});

describe('optionNamesFromShopify', () => {
  it('returns option names in position order when the product has real options', () => {
    const raw = [
      { name: 'Color', position: 2, values: ['Black', 'White'] },
      { name: 'Size', position: 1, values: ['42', '43'] },
    ];
    assert.deepEqual(optionNamesFromShopify(raw, true), ['Size', 'Color']);
  });

  it('returns an empty list for Default Title or missing options', () => {
    assert.deepEqual(optionNamesFromShopify([{ name: 'Title', position: 1, values: ['Default Title'] }], false), []);
    assert.deepEqual(optionNamesFromShopify(undefined, true), []);
  });
});

describe('lowestProductPrice', () => {
  it('uses the lowest price among options that can be bought', () => {
    const variants = [
      { id: 1, title: 'S', price: '5000.00', inventory_management: 'shopify', inventory_policy: 'deny', inventory_quantity: 0 },
      { id: 2, title: 'M', price: '6500.00', inventory_management: 'shopify', inventory_policy: 'deny', inventory_quantity: 3 },
      { id: 3, title: 'L', price: '6000.00', inventory_management: 'shopify', inventory_policy: 'deny', inventory_quantity: 2 },
    ];
    assert.equal(lowestProductPrice(variants), 6000);
  });

  it('falls back to the lowest price of all options when all are sold out', () => {
    const variants = [
      { id: 1, title: 'S', price: '7000.00', inventory_management: 'shopify', inventory_policy: 'deny', inventory_quantity: 0 },
      { id: 2, title: 'M', price: '5500.00', inventory_management: 'shopify', inventory_policy: 'deny', inventory_quantity: 0 },
    ];
    assert.equal(lowestProductPrice(variants), 5500);
  });
});

describe('resolveOrderVariant', () => {
  const shoes = {
    name: 'Shoes',
    price: 12000,
    stockStatus: 'in_stock',
    variants: [
      { id: 'v42', title: '42 / Black', option1: '42', option2: 'Black', price: '13000', inventory_management: 'shopify', inventory_quantity: 2 },
      { id: 'v43', title: '43 / Red', option1: '43', option2: 'Red', price: '13500', inventory_management: 'shopify', inventory_quantity: 0 },
    ],
  };

  it('rejects a missing or unknown variantId on a product with options as INVALID_ARGUMENT', () => {
    const missing = resolveOrderVariant(shoes, undefined);
    assert.equal(missing.ok, false);
    if (!missing.ok) {
      assert.equal(missing.errorCode, 'INVALID_ARGUMENT');
      assert.match(missing.error, /Shoes/);
    }

    const foreign = resolveOrderVariant(shoes, 'v-other-product');
    assert.equal(foreign.ok, false);
    if (!foreign.ok) {
      assert.equal(foreign.errorCode, 'INVALID_ARGUMENT');
      assert.match(foreign.error, /Shoes/);
    }
  });

  it('rejects a sold-out variant as OUT_OF_STOCK and names the product and option', () => {
    const soldOut = resolveOrderVariant(shoes, 'v43');
    assert.equal(soldOut.ok, false);
    if (!soldOut.ok) {
      assert.equal(soldOut.errorCode, 'OUT_OF_STOCK');
      assert.match(soldOut.error, /Shoes/);
      assert.match(soldOut.error, /43 \/ Red/);
    }
  });

  it('returns variant price and option label for a valid in-stock variant', () => {
    const ok = resolveOrderVariant(shoes, 'v42');
    assert.deepEqual(ok, { ok: true, variantId: 'v42', optionLabel: '42 / Black', unitPrice: 13000 });
  });

  it('allows a product with no options without variantId and rejects an unknown variantId', () => {
    const simple = {
      name: 'Watch',
      price: 4500,
      stockStatus: 'in_stock',
      variants: [{ id: 'v-def', title: 'Default Title', price: '4500', inventory_management: null }],
    };
    assert.deepEqual(resolveOrderVariant(simple, undefined), {
      ok: true,
      variantId: null,
      optionLabel: '',
      unitPrice: 4500,
    });

    const bad = resolveOrderVariant(simple, 'v-foreign');
    assert.equal(bad.ok, false);
    if (!bad.ok) assert.equal(bad.errorCode, 'INVALID_ARGUMENT');
  });
});
