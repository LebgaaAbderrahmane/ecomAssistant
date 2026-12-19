const localeFor = (language?: string) => {
  if (!language) return 'fr-DZ'
  const base = language.split('-')[0]
  if (base === 'ar') return 'ar-DZ'
  if (base === 'en') return 'en-DZ'
  return 'fr-DZ'
}

export function formatNumber(
  value: number,
  language?: string,
  options: Intl.NumberFormatOptions = { maximumFractionDigits: 0 },
): string {
  return new Intl.NumberFormat(localeFor(language), options).format(value)
}

export function formatCurrency(amount: number, language?: string, currency = 'DZD'): string {
  return new Intl.NumberFormat(localeFor(language), {
    style: 'currency',
    currency,
    maximumFractionDigits: currency === 'DZD' ? 0 : 2,
  }).format(amount)
}

export function formatDate(value: string | Date, language?: string, options?: Intl.DateTimeFormatOptions): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat(localeFor(language), options ?? { dateStyle: 'medium' }).format(date)
}

export function formatDateTime(value: string | Date, language?: string): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat(localeFor(language), {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date)
}

export function formatRelativeTime(value: string | Date, language?: string): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  const diffSeconds = Math.round((date.getTime() - Date.now()) / 1000)
  const formatter = new Intl.RelativeTimeFormat(localeFor(language), { numeric: 'auto' })
  const thresholds: Array<[Intl.RelativeTimeFormatUnit, number]> = [
    ['second', 60],
    ['minute', 60],
    ['hour', 24],
    ['day', 30],
    ['month', 12],
    ['year', Infinity],
  ]
  let unitValue = diffSeconds
  for (const [unit, span] of thresholds) {
    if (Math.abs(unitValue) < span) return formatter.format(Math.round(unitValue), unit)
    unitValue /= span
  }
  return formatter.format(Math.round(unitValue), 'year')
}

export function formatPhone(phone: string): string {
  if (!phone) return '—'
  const clean = phone.replace(/\s+/g, '')
  if (clean.startsWith('+')) return clean.replace(/(\+\d{3})(\d{2,3})(\d{2,3})(\d{2,3})/, '$1 $2 $3 $4')
  return clean
}

export function formatTime(value: string | Date, language?: string): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat(localeFor(language), { timeStyle: 'short' }).format(date)
}
