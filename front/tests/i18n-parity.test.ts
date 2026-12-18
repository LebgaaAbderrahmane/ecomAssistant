import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(process.cwd(), 'src', 'i18n', 'locales')
const languages = ['fr', 'en', 'ar'] as const

function flatten(value: unknown, prefix = ''): string[] {
  if (value === null || typeof value !== 'object') return [prefix]
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
    flatten(child, prefix ? `${prefix}.${key}` : key),
  )
}

describe('i18n locale files', () => {
  it('have the same keys across fr, en, ar for every namespace', () => {
    const namespaces = readdirSync(join(root, 'fr')).filter((file) => file.endsWith('.json'))
    for (const namespace of namespaces) {
      const keysByLanguage = Object.fromEntries(
        languages.map((language) => {
          const data = JSON.parse(readFileSync(join(root, language, namespace), 'utf8'))
          return [language, flatten(data).sort()]
        }),
      ) as Record<(typeof languages)[number], string[]>
      expect(keysByLanguage.en, `${namespace} en vs fr`).toEqual(keysByLanguage.fr)
      expect(keysByLanguage.ar, `${namespace} ar vs fr`).toEqual(keysByLanguage.fr)
    }
  })
})
