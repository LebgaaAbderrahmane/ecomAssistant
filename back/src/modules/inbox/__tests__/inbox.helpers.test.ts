import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildConversationWhere,
  buildCursorWhere,
  decodeInboxCursor,
  encodeInboxCursor,
  parseInboxFilter,
  serializeMessage,
} from '../inbox.helpers'

describe('inbox helpers', () => {
  it('parses known filters and falls back to all', () => {
    assert.equal(parseInboxFilter('needs_human'), 'needs_human')
    assert.equal(parseInboxFilter('mine'), 'mine')
    assert.equal(parseInboxFilter('bogus'), 'all')
    assert.equal(parseInboxFilter(undefined), 'all')
  })

  it('builds filter and search conditions scoped to the merchant', () => {
    const where = buildConversationWhere('mer-1', 'needs_human', 'Amina')
    const conditions = (where as { AND: unknown[] }).AND
    assert.equal(conditions.length, 3)
    assert.deepEqual(conditions[0], { merchantId: 'mer-1' })
    assert.deepEqual(conditions[1], { escalatedAt: { not: null }, status: { not: 'RESOLVED' } })
    assert.ok(Array.isArray((conditions[2] as { OR: unknown[] }).OR))
  })

  it('round-trips cursors with dates and null dates', () => {
    const date = new Date('2026-12-18T10:00:00.000Z')
    const encoded = encodeInboxCursor(date, 'conv-1')
    assert.deepEqual(decodeInboxCursor(encoded), { lastMessageAt: date, id: 'conv-1' })
    const nullEncoded = encodeInboxCursor(null, 'conv-2')
    assert.deepEqual(decodeInboxCursor(nullEncoded), { lastMessageAt: null, id: 'conv-2' })
    assert.equal(decodeInboxCursor('not-a-cursor'), null)
  })

  it('builds the descending cursor condition for dated and undated rows', () => {
    const date = new Date('2026-12-18T10:00:00.000Z')
    const dated = buildCursorWhere({ lastMessageAt: date, id: 'conv-1' })
    const datedBranches = (dated as { OR: unknown[] }).OR
    assert.equal(datedBranches.length, 3)
    assert.deepEqual(buildCursorWhere({ lastMessageAt: null, id: 'conv-2' }), {
      AND: [{ lastMessageAt: null }, { id: { lt: 'conv-2' } }],
    })
  })

  it('serializes outbound messages with a default sent delivery state', () => {
    const base = {
      id: 'm1',
      conversationId: 'c1',
      content: 'Hi',
      text: 'Hi',
      contentType: 'text',
      mediaUrl: null,
      mimeType: null,
      whatsappMessageId: null,
      direction: 'OUT',
      sender: 'AI',
      role: 'assistant',
      messageType: 'text',
      deliveryStatus: null,
      deliveryError: null,
      createdAt: new Date('2026-12-18T10:00:00.000Z'),
    } as never
    assert.equal(serializeMessage(base).deliveryStatus, 'sent')
    assert.equal(
      serializeMessage({ ...(base as object), direction: 'IN', sender: 'CUSTOMER', deliveryStatus: null } as never)
        .deliveryStatus,
      null,
    )
    assert.equal(
      serializeMessage({ ...(base as object), deliveryStatus: 'failed', deliveryError: 'timeout' } as never)
        .deliveryError,
      'timeout',
    )
  })
})
