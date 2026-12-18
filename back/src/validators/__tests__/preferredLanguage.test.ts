import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { updatePreferredLanguageSchema } from '../auth.validator'

describe('updatePreferredLanguageSchema', () => {
  it('accepts the supported dashboard languages', () => {
    for (const language of ['fr', 'en', 'ar']) {
      assert.equal(
        updatePreferredLanguageSchema.safeParse({ preferredLanguage: language }).success,
        true,
      )
    }
  })

  it('rejects unsupported languages and missing values', () => {
    assert.equal(updatePreferredLanguageSchema.safeParse({ preferredLanguage: 'es' }).success, false)
    assert.equal(updatePreferredLanguageSchema.safeParse({}).success, false)
  })
})
