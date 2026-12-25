import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { parseWilayaCosts, WilayaCostError } from '../wilayaCosts'

describe('parseWilayaCosts', () => {
  it('normalizes known wilayas including 59–69, sorts by code and rounds to two decimals', () => {
    const rows = parseWilayaCosts([
      { wilayaCode: 69, cost: 1200 },
      { wilayaCode: 16, cost: 500.456 },
      { wilayaCode: 59, cost: 900 },
    ])
    assert.deepEqual(rows, [
      { wilayaCode: 16, wilaya: 'Alger', cost: 500.46 },
      { wilayaCode: 59, wilaya: 'Aflou', cost: 900 },
      { wilayaCode: 69, wilaya: 'El Abiodh Sidi Cheikh', cost: 1200 },
    ])
  })

  it('keeps the last entry for a duplicated wilaya', () => {
    const rows = parseWilayaCosts([
      { wilayaCode: 16, cost: 500 },
      { wilayaCode: 16, cost: 650 },
    ])
    assert.deepEqual(rows, [{ wilayaCode: 16, wilaya: 'Alger', cost: 650 }])
  })

  it('accepts an empty list', () => {
    assert.deepEqual(parseWilayaCosts([]), [])
  })

  it('rejects unknown codes, non-numeric costs and non-array input', () => {
    assert.throws(() => parseWilayaCosts([{ wilayaCode: 999, cost: 500 }]), WilayaCostError)
    assert.throws(() => parseWilayaCosts([{ wilayaCode: 16, cost: -1 }]), WilayaCostError)
    assert.throws(() => parseWilayaCosts([{ wilayaCode: 16, cost: '500' }]), WilayaCostError)
    assert.throws(() => parseWilayaCosts(null), WilayaCostError)
  })
})
