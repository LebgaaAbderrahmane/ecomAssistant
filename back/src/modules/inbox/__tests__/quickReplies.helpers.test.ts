import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  defaultQuickReplies,
  normalizeQuickReplyText,
  QuickReplyError,
} from '../quickReplies.helpers'

describe('quick reply helpers', () => {
  it('returns localized defaults with French fallback', () => {
    assert.equal(defaultQuickReplies('en')[0], 'Thank you for your message!')
    assert.equal(defaultQuickReplies('ar-DZ')[0], 'شكراً على رسالتك!')
    assert.equal(defaultQuickReplies('fr')[0], 'Merci pour votre message !')
    assert.equal(defaultQuickReplies('de')[0], 'Merci pour votre message !')
    assert.equal(defaultQuickReplies(null).length, 3)
  })

  it('trims and validates quick reply text', () => {
    assert.equal(normalizeQuickReplyText('  Bonjour  '), 'Bonjour')
    assert.throws(() => normalizeQuickReplyText('   '), QuickReplyError)
    assert.throws(() => normalizeQuickReplyText(42), QuickReplyError)
    assert.throws(() => normalizeQuickReplyText('x'.repeat(501)), QuickReplyError)
    assert.equal(normalizeQuickReplyText('x'.repeat(500)).length, 500)
  })
})
