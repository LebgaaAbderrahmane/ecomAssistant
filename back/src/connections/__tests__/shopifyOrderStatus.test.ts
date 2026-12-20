import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mapShopifyOrderStatus, nextShopifyStatus } from '../shopifyOrderStatus'

describe('mapShopifyOrderStatus', () => {
  it('keeps paid orders confirmed and cancelled ones cancelled', () => {
    assert.equal(mapShopifyOrderStatus('paid'), 'CONFIRMED')
    assert.equal(mapShopifyOrderStatus('refunded'), 'CANCELLED')
    assert.equal(mapShopifyOrderStatus('voided'), 'CANCELLED')
  })

  it('every other order waits for the answer of the customer', () => {
    for (const status of ['pending', 'authorized', 'unknown', 'partially_paid']) {
      assert.equal(mapShopifyOrderStatus(status), 'PENDING', status)
    }
  })
})

describe('nextShopifyStatus, for an order the app already has', () => {
  it('a sync never undoes what the customer answered in the chat', () => {
    assert.equal(nextShopifyStatus('CONFIRMED', 'pending'), null)
    assert.equal(nextShopifyStatus('CANCELLED', 'pending'), null)
    assert.equal(nextShopifyStatus('CANCELLED', 'paid'), null)
    assert.equal(nextShopifyStatus('SHIPPED', 'paid'), null)
  })

  it('a payment confirms a waiting order, a refund cancels it', () => {
    assert.equal(nextShopifyStatus('PENDING', 'paid'), 'CONFIRMED')
    assert.equal(nextShopifyStatus('CONFIRMED', 'refunded'), 'CANCELLED')
  })
})
