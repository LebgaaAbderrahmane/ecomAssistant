import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mapShopifyOrderStatus } from '../shopifyOrderStatus'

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
