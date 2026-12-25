import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ordersWhere } from '../ordersWhere';

describe('ordersWhere', () => {
  it('always scopes to the merchant', () => {
    assert.equal(ordersWhere({ merchantId: 'm1' }).merchantId, 'm1');
    assert.equal(ordersWhere({ merchantId: 'm2', noAnswer: true }).merchantId, 'm2');
  });

  it('keeps only marked orders that still wait for the No answer filter', () => {
    assert.deepEqual(ordersWhere({ merchantId: 'm1', noAnswer: true }), {
      merchantId: 'm1',
      AND: [{ noAnswerAt: { not: null } }, { status: 'PENDING' }],
    });
    const both = ordersWhere({ merchantId: 'm1', status: 'CONFIRMED', noAnswer: true });
    assert.deepEqual(both.status, { in: ['CONFIRMED'] });
    assert.deepEqual(ordersWhere({ merchantId: 'm1', noAnswer: false }), { merchantId: 'm1' });
  });

  it('ignores unknown statuses instead of passing invalid enum values to Prisma', () => {
    assert.deepEqual(ordersWhere({ merchantId: 'm1', status: 'PENDING,PROCESSING' }).status, {
      in: ['PENDING'],
    });
    assert.equal(ordersWhere({ merchantId: 'm1', status: 'NOPE' }).status, undefined);
  });

  it('finds an order by the number people see, with or without the #', () => {
    for (const search of ['1001', '#1001', ' #1001 ']) {
      const { OR } = ordersWhere({ merchantId: 'm1', search });
      assert.deepEqual(OR![0], { orderNumber: { contains: '1001', mode: 'insensitive' } });
    }
    assert.equal(ordersWhere({ merchantId: 'm1', search: '#' }).OR, undefined);
  });
});
