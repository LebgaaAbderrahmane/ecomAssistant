import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(process.cwd(), 'src', 'i18n', 'locales')
const languages = ['fr', 'en', 'ar'] as const

function flatten(value: unknown, prefix = ''): Record<string, string | boolean> {
  if (value === null || typeof value !== 'object') {
    return { [prefix]: typeof value === 'string' ? value : String(value) }
  }
  return Object.entries(value as Record<string, unknown>).reduce<Record<string, string | boolean>>(
    (result, [key, child]) => ({
      ...result,
      ...flatten(child, prefix ? `${prefix}.${key}` : key),
    }),
    {},
  )
}

function readNamespace(language: (typeof languages)[number], namespace: string) {
  return flatten(JSON.parse(readFileSync(join(root, language, namespace), 'utf8')))
}

// Short labels, brand names and form placeholders are intentionally identical across locales.
const ALLOWED_IDENTICAL = new Set([
  '123456',
  '—',
  '+213 555 12 34 56',
  'Action',
  'Activation',
  'Actions',
  'Active',
  'Agent',
  'API ID',
  'API Token',
  'Commune',
  'Conversations',
  'Messages',
  'Date',
  'Derja',
  'Derdja',
  'Email',
  'English',
  'Français',
  'Image',
  'Menu',
  'Notifications',
  'Plan',
  'Shopify',
  'SKU',
  'Stock',
  'Total',
  'WhatsApp',
  'WhatsApp Business',
  'Wilaya',
  'العربية',
  'my-store',
  'you@example.com',
  'Page {{page}}',
  '{{value}} min',
  '{{value}}s',
])

const ALLOWED_IDENTICAL_KEYS = new Set([
  'topbar.languages.fr',
  'topbar.languages.en',
  'topbar.languages.ar',
  'account.languageFr',
  'account.languageEn',
  'account.languageAr',
])

describe('i18n locale files', () => {
  it('have the same keys across fr, en, ar for every namespace', () => {
    const namespaces = readdirSync(join(root, 'fr')).filter((file) => file.endsWith('.json'))
    for (const namespace of namespaces) {
      const keysByLanguage = Object.fromEntries(
        languages.map((language) => {
          const data = JSON.parse(readFileSync(join(root, language, namespace), 'utf8'))
          return [language, Object.keys(flatten(data)).sort()]
        }),
      ) as Record<(typeof languages)[number], string[]>
      expect(keysByLanguage.en, `${namespace} en vs fr`).toEqual(keysByLanguage.fr)
      expect(keysByLanguage.ar, `${namespace} ar vs fr`).toEqual(keysByLanguage.fr)
    }
  })

  it('does not leave untranslated fr/en copies in en/ar', () => {
    const namespaces = readdirSync(join(root, 'fr')).filter((file) => file.endsWith('.json'))
    const suspicious: string[] = []
    for (const namespace of namespaces) {
      const fr = readNamespace('fr', namespace)
      const en = readNamespace('en', namespace)
      const ar = readNamespace('ar', namespace)
      for (const key of Object.keys(fr)) {
        if (ALLOWED_IDENTICAL_KEYS.has(key)) continue
        const frValue = fr[key]
        const enValue = en[key]
        const arValue = ar[key]
        if (
          typeof frValue === 'string' &&
          frValue === enValue &&
          !ALLOWED_IDENTICAL.has(frValue)
        ) {
          suspicious.push(`${namespace}: ${key} (fr = en = ${JSON.stringify(frValue)})`)
        }
        if (
          typeof frValue === 'string' &&
          frValue === arValue &&
          !ALLOWED_IDENTICAL.has(frValue)
        ) {
          suspicious.push(`${namespace}: ${key} (fr = ar = ${JSON.stringify(frValue)})`)
        }
        if (
          typeof enValue === 'string' &&
          enValue === arValue &&
          !ALLOWED_IDENTICAL.has(enValue)
        ) {
          suspicious.push(`${namespace}: ${key} (en = ar = ${JSON.stringify(enValue)})`)
        }
      }
    }
    expect(suspicious).toEqual([])
  })
})
