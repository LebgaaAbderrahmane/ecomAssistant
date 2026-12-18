import { WILAYAS } from '@ecomassistant/shared'

export interface WilayaCostRow {
  wilayaCode: number
  wilaya: string
  cost: number
}

export class WilayaCostError extends Error {}

const byCode = new Map(WILAYAS.map((wilaya) => [wilaya.code, wilaya]))

export function parseWilayaCosts(raw: unknown): WilayaCostRow[] {
  if (!Array.isArray(raw)) {
    throw new WilayaCostError('costs must be an array')
  }

  const byWilaya = new Map<number, number>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      throw new WilayaCostError('Each cost entry must be an object')
    }
    const { wilayaCode, cost } = item as Record<string, unknown>
    const known = typeof wilayaCode === 'number' && Number.isInteger(wilayaCode) ? byCode.get(wilayaCode) : undefined
    if (!known) {
      throw new WilayaCostError(`Unknown wilaya code: ${String(wilayaCode)}`)
    }
    if (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0) {
      throw new WilayaCostError(`Invalid cost for wilaya ${wilayaCode}`)
    }
    byWilaya.set(wilayaCode as number, Math.round(cost * 100) / 100)
  }

  return [...byWilaya.entries()]
    .sort(([a], [b]) => a - b)
    .map(([wilayaCode, cost]) => ({ wilayaCode, wilaya: byCode.get(wilayaCode)!.name, cost }))
}
