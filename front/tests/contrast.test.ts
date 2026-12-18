import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(join(process.cwd(), 'src', 'styles', 'tokens.css'), 'utf8')

function parseBlock(selector: string): Record<string, string> {
  const start = css.indexOf(selector)
  if (start === -1) throw new Error(`Missing block ${selector}`)
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start))
  const tokens: Record<string, string> = {}
  for (const match of body.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) {
    tokens[match[1]] = match[2].trim()
  }
  return tokens
}

function resolve(tokens: Record<string, string>, rawName: string): string {
  const name = rawName.startsWith('--') ? rawName.slice(2) : rawName
  let value = tokens[name]
  if (value === undefined) throw new Error(`Missing token ${rawName}`)
  const visited = new Set<string>()
  while (value.startsWith('var(--')) {
    const ref = value.slice(6, -1)
    if (visited.has(ref)) throw new Error(`Circular token ${name}`)
    visited.add(ref)
    value = tokens[ref]
  }
  return value
}

function channels(tokens: Record<string, string>, name: string): [number, number, number] {
  const parts = resolve(tokens, name).split(/\s+/).map(Number)
  return [parts[0], parts[1], parts[2]]
}

function luminance([r, g, b]: [number, number, number]) {
  const linear = (channel: number) => {
    const value = channel / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}

function ratio(a: [number, number, number], b: [number, number, number]) {
  const first = luminance(a)
  const second = luminance(b)
  const [light, dark] = first > second ? [first, second] : [second, first]
  return (light + 0.05) / (dark + 0.05)
}

const pairs: Array<[string, string, string]> = [
  ['ink', 'canvas', '--ink'],
  ['ink', 'surface', '--ink'],
  ['muted text', 'surface', '--ink-muted'],
  ['muted text', 'canvas', '--ink-muted'],
  ['faint text', 'surface', '--ink-faint'],
  ['faint text', 'canvas', '--ink-faint'],
  ['brand text', 'brand-soft', '--brand-700'],
  ['success', 'success-soft', '--success'],
  ['danger', 'danger-soft', '--danger'],
  ['signal', 'signal-soft', '--signal'],
  ['info', 'info-soft', '--info'],
]

describe('design tokens contrast', () => {
  const light = parseBlock(':root')
  const dark = parseBlock('html.dark')

  it.each(pairs)('light: %s on %s >= 4.5:1', (_label, background, foreground) => {
    expect(ratio(channels(light, background), channels(light, foreground))).toBeGreaterThanOrEqual(4.5)
  })

  const darkPairs: Array<[string, string, string]> = [
    ['ink', 'canvas', '--ink'],
    ['ink', 'surface', '--ink'],
    ['muted text', 'surface', '--ink-muted'],
    ['muted text', 'canvas', '--ink-muted'],
    ['faint text', 'surface', '--ink-faint'],
    ['faint text', 'canvas', '--ink-faint'],
    ['brand text', 'brand-soft', '--brand-300'],
    ['success', 'success-soft', '--success'],
    ['danger', 'danger-soft', '--danger'],
    ['signal', 'signal-soft', '--signal'],
    ['info', 'info-soft', '--info'],
  ]

  it.each(darkPairs)('dark: %s on %s >= 4.5:1', (_label, background, foreground) => {
    expect(ratio(channels(dark, background), channels(dark, foreground))).toBeGreaterThanOrEqual(4.5)
  })
})
