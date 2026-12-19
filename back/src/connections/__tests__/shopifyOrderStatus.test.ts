import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mapShopifyOrderStatus, nextShopifyStatus } from '../shopifyOrderStatus'

describe('mapShopifyOrderStatus', () => {
  it('keeps paid orders confirmed and cancelled ones cancelled', () => {
    assert.equal(mapShopifyOrderStatus('paid', 'PENDING'), 'CONFIRMED')
    assert.equal(mapShopifyOrderStatus('refunded', 'CONFIRMED'), 'CANCELLED')
    assert.equal(mapShopifyOrderStatus('voided', 'PENDING'), 'CANCELLED')
  })

  it('uses the configured default status for other financial statuses', () => {
    assert.equal(mapShopifyOrderStatus('pending', 'PENDING'), 'PENDING')
    assert.equal(mapShopifyOrderStatus('pending', 'CONFIRMED'), 'CONFIRMED')
    assert.equal(mapShopifyOrderStatus('authorized', 'CONFIRMED'), 'CONFIRMED')
    assert.equal(mapShopifyOrderStatus('unknown', 'CONFIRMED'), 'CONFIRMED')
    assert.equal(mapShopifyOrderStatus('partially_paid'), 'PENDING')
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
