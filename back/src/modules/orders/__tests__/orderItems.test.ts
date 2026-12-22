import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatOrderItems,
  formatOrderLineName,
  orderSummaryName,
  recalculateOrderTotal,
  totalOrderQuantity,
} from '../orderItems';

describe('formatOrderLineName', () => {
  it('appends a non-empty option label to the product name', () => {
    assert.equal(formatOrderLineName({ productName: 'Shoes', optionLabel: '42 / Black' }), 'Shoes 42 / Black');
    assert.equal(formatOrderLineName({ productName: 'Shirt', optionLabel: '  L  ' }), 'Shirt L');
  });

  it('returns only the product name when there is no option', () => {
    assert.equal(formatOrderLineName({ productName: 'Shoes', optionLabel: '' }), 'Shoes');
    assert.equal(formatOrderLineName({ productName: 'Shoes', optionLabel: null }), 'Shoes');
    assert.equal(formatOrderLineName({ productName: 'Shoes' }), 'Shoes');
  });
});

describe('formatOrderItems', () => {
  it('formats multiple lines with options and quantities', () => {
    assert.equal(
      formatOrderItems([
        { productName: 'Shoes', optionLabel: '42 / Black', quantity: 1 },
        { productName: 'Shirt', optionLabel: 'L', quantity: 1 },
      ]),
      'Shoes 42 / Black x1, Shirt L x1',
    );
  });

  it('formats a single line without option', () => {
    assert.equal(formatOrderItems([{ productName: 'Nike Air', optionLabel: '', quantity: 2 }]), 'Nike Air x2');
  });

  it('returns empty string for empty list', () => {
    assert.equal(formatOrderItems([]), '');
  });
});

describe('orderSummaryName and totalOrderQuantity', () => {
  it('uses the line name without xN for a single line so UIs with a separate quantity do not duplicate it', () => {
    assert.equal(
      orderSummaryName([{ productName: 'Shoes', optionLabel: '42 / Black', quantity: 2 }]),
      'Shoes 42 / Black',
    );
    assert.equal(
      orderSummaryName([{ productName: 'Casque Bluetooth', optionLabel: '', quantity: 1 }]),
      'Casque Bluetooth',
    );
  });

  it('uses the full formatted list for multiple lines', () => {
    assert.equal(
      orderSummaryName([
        { productName: 'Shoes', optionLabel: '42 / Black', quantity: 1 },
        { productName: 'Shirt', optionLabel: 'L', quantity: 2 },
      ]),
      'Shoes 42 / Black x1, Shirt L x2',
    );
  });

  it('sums quantities across all lines', () => {
    assert.equal(totalOrderQuantity([{ quantity: 1 }, { quantity: 3 }]), 4);
    assert.equal(totalOrderQuantity([]), 0);
  });
});

describe('recalculateOrderTotal', () => {
  it('adds the line delta when quantity changes', () => {
    const total = recalculateOrderTotal({
      oldTotal: 12600,
      oldLines: [{ quantity: 1, unitPrice: 12000 }],
      newLines: [{ quantity: 3, unitPrice: 12000 }],
      oldDeliveryCost: 600,
      newDeliveryCost: 600,
    });
    assert.equal(total, 36600);
  });

  it('keeps an order-level Shopify discount when a line changes', () => {
    // 2 items @ 5000 each = 10000 + 600 delivery - 1000 coupon = 9600
    const total = recalculateOrderTotal({
      oldTotal: 9600,
      oldLines: [
        { quantity: 1, unitPrice: 5000 },
        { quantity: 1, unitPrice: 5000 },
      ],
      newLines: [
        { quantity: 2, unitPrice: 5000 },
        { quantity: 1, unitPrice: 5000 },
      ],
      oldDeliveryCost: 600,
      newDeliveryCost: 600,
    });
    assert.equal(total, 14600);
  });

  it('adds the delivery delta when wilaya changes', () => {
    const total = recalculateOrderTotal({
      oldTotal: 9600,
      oldLines: [
        { quantity: 1, unitPrice: 5000 },
        { quantity: 1, unitPrice: 5000 },
      ],
      newLines: [
        { quantity: 1, unitPrice: 5000 },
        { quantity: 1, unitPrice: 5000 },
      ],
      oldDeliveryCost: 600,
      newDeliveryCost: 400,
    });
    assert.equal(total, 9400);
  });

  it('rounds to 2 decimal places', () => {
    const total = recalculateOrderTotal({
      oldTotal: 39.98,
      oldLines: [{ quantity: 2, unitPrice: 19.99 }],
      newLines: [{ quantity: 3, unitPrice: 19.99 }],
      oldDeliveryCost: 0,
      newDeliveryCost: 5.555,
    });
    assert.equal(total, 65.53);
  });

  it('never drops below the new delivery cost when a big discount exceeds the remaining lines', () => {
    // 2 items @ 5000 + 600 delivery - 6000 coupon = 4600. Removing one item gives 4600 - 5000 = -400 -> clamped to 600.
    const total = recalculateOrderTotal({
      oldTotal: 4600,
      oldLines: [
        { quantity: 1, unitPrice: 5000 },
        { quantity: 1, unitPrice: 5000 },
      ],
      newLines: [{ quantity: 1, unitPrice: 5000 }],
      oldDeliveryCost: 600,
      newDeliveryCost: 600,
    });
    assert.equal(total, 600);

    // Delivery drops to 400 too: still clamped at 400.
    const cheaperDelivery = recalculateOrderTotal({
      oldTotal: 4600,
      oldLines: [
        { quantity: 1, unitPrice: 5000 },
        { quantity: 1, unitPrice: 5000 },
      ],
      newLines: [{ quantity: 1, unitPrice: 5000 }],
      oldDeliveryCost: 600,
      newDeliveryCost: 400,
    });
    assert.equal(cheaperDelivery, 400);
  });
});
