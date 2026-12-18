import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import i18n from '../src/i18n/index.js'

const root = join(process.cwd(), 'src', 'i18n', 'locales')
const namespaces = readdirSync(join(root, 'fr'))
  .filter((file) => file.endsWith('.json'))
  .map((file) => file.replace(/\.json$/, ''))

function flattenKeys(value: unknown, prefix = ''): string[] {
  if (value === null || typeof value !== 'object') return [prefix]
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
    flattenKeys(child, prefix ? `${prefix}.${key}` : key),
  )
}

function pseudoize(value: unknown): unknown {
  if (typeof value === 'string') {
    // Keep interpolation tokens intact while expanding Latin text for layout checks.
    return `⟦${value
      .replace(/\{\{([^}]+)\}\}/g, '{{$1}}')
      .replace(/([A-Za-z])/g, (letter) => `${letter}${letter}`)}⟧`
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, child]) => [key, pseudoize(child)]),
    )
  }
  return value
}

afterAll(async () => {
  await i18n.changeLanguage('en')
  for (const namespace of namespaces) {
    i18n.removeResourceBundle('ar-XB', namespace)
  }
})

describe('pseudo-locale ar-XB', () => {
  it('resolves every locale key and catches missing keys', async () => {
    for (const namespace of namespaces) {
      const fr = JSON.parse(readFileSync(join(root, 'fr', `${namespace}.json`), 'utf8'))
      i18n.addResourceBundle('ar-XB', namespace, pseudoize(fr), true, true)
    }
    await i18n.changeLanguage('ar-XB')

    const missing: string[] = []
    for (const namespace of namespaces) {
      const fr = JSON.parse(readFileSync(join(root, 'fr', `${namespace}.json`), 'utf8'))
      for (const key of flattenKeys(fr)) {
        const translated = i18n.t(key, { ns: namespace, lng: 'ar-XB' })
        if (translated === key || !translated.includes('⟦')) {
          missing.push(`${namespace}:${key}`)
        }
      }
    }
    expect(missing).toEqual([])
  })

  it('sets RTL direction for pseudo-Arabic language codes', async () => {
    document.documentElement.lang = ''
    document.documentElement.dir = ''
    const { applyDocumentLanguage } = await import('../src/i18n/index.js')
    applyDocumentLanguage('ar-XB')
    expect(document.documentElement.lang).toBe('ar')
    expect(document.documentElement.dir).toBe('rtl')
    applyDocumentLanguage('en')
    expect(document.documentElement.lang).toBe('en')
    expect(document.documentElement.dir).toBe('ltr')
  })
})
