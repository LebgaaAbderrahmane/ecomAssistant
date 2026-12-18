import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RotateCcw, Save } from 'lucide-react'
import { toast } from 'sonner'
import { WILAYAS } from '@ecomassistant/shared'
import { api } from '../../../lib/api.js'
import { cn } from '../../../lib/cn.js'
import {
  Banner,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from '../../../components/primitives/index.js'

interface WilayaCost {
  wilayaCode: number
  wilaya: string
  cost: number
}

type CostDraft = Record<number, string>

function toDraft(costs: WilayaCost[]): CostDraft {
  return Object.fromEntries(costs.map((row) => [row.wilayaCode, String(row.cost)]))
}

function parseCost(value: string): number | null | 'invalid' {
  const trimmed = value.trim()
  if (trimmed === '') return null
  const parsed = Number(trimmed)
  if (!Number.isFinite(parsed) || parsed < 0) return 'invalid'
  return Math.round(parsed * 100) / 100
}

function normalizedCosts(draft: CostDraft): { costs: Array<{ wilayaCode: number; cost: number }>; invalid: boolean } {
  const costs: Array<{ wilayaCode: number; cost: number }> = []
  let invalid = false
  for (const [code, value] of Object.entries(draft)) {
    const parsed = parseCost(value)
    if (parsed === 'invalid') {
      invalid = true
      continue
    }
    if (parsed !== null) costs.push({ wilayaCode: Number(code), cost: parsed })
  }
  costs.sort((a, b) => a.wilayaCode - b.wilayaCode)
  return { costs, invalid }
}

export function WilayaSettings() {
  const { t, i18n } = useTranslation('settings')
  const language = i18n.language
  const [saved, setSaved] = useState<WilayaCost[]>([])
  const [draft, setDraft] = useState<CostDraft>({})
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [saving, setSaving] = useState(false)
  const [search, setSearch] = useState('')
  const [bulkValue, setBulkValue] = useState('')

  const load = async () => {
    setLoading(true)
    setLoadError(false)
    try {
      const res = await api.get<{ costs: WilayaCost[] }>('/delivery/wilaya-costs')
      setSaved(res.costs)
      setDraft(toDraft(res.costs))
    } catch {
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const savedByCode = useMemo(
    () => Object.fromEntries(saved.map((row) => [row.wilayaCode, row.cost])),
    [saved],
  )
  const current = useMemo(() => normalizedCosts(draft), [draft])
  const changedCount = useMemo(() => {
    let count = 0
    for (const wilaya of WILAYAS) {
      const parsed = parseCost(draft[wilaya.code] ?? '')
      const previous = savedByCode[wilaya.code] ?? null
      if (parsed !== previous) count++
    }
    return count
  }, [draft, savedByCode])
  const dirty = changedCount > 0
  const invalid = current.invalid

  const configuredCount = current.costs.length
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase()
    if (!query) return WILAYAS
    return WILAYAS.filter(
      (wilaya) =>
        String(wilaya.code).includes(query) ||
        wilaya.name.toLowerCase().includes(query) ||
        wilaya.nameAscii.toLowerCase().includes(query) ||
        wilaya.nameAr.includes(query),
    )
  }, [search])

  const handleSave = async () => {
    if (!dirty || invalid) return
    setSaving(true)
    try {
      const res = await api.put<{ costs: WilayaCost[] }>('/delivery/wilaya-costs', {
        costs: current.costs,
      })
      setSaved(res.costs)
      setDraft(toDraft(res.costs))
      toast.success(t('wilaya.saved'))
    } catch {
      toast.error(t('wilaya.saveError'))
    } finally {
      setSaving(false)
    }
  }

  const handleReset = () => {
    setDraft(toDraft(saved))
  }

  const applyBulk = () => {
    const parsed = parseCost(bulkValue)
    if (parsed === 'invalid' || parsed === null) return
    setDraft((prev) => {
      const next = { ...prev }
      for (const wilaya of WILAYAS) next[wilaya.code] = String(parsed)
      return next
    })
  }

  const bulkParsed = parseCost(bulkValue)
  const bulkDisabled = bulkParsed === null || bulkParsed === 'invalid'

  const wilayaName = (wilaya: (typeof WILAYAS)[number]) =>
    language.startsWith('ar') ? wilaya.nameAr : wilaya.name

  return (
    <div className="space-y-5 pb-2">
      <div>
        <h1 className="text-2xl font-bold text-ink">{t('tabs.wilaya')}</h1>
        <p className="mt-1 text-sm text-ink-muted">{t('wilaya.description')}</p>
      </div>

      {loading ? (
        <Card className="space-y-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <div key={index} className="flex items-center gap-4">
              <Skeleton className="h-4 w-10" />
              <Skeleton className="h-4 flex-1 max-w-xs" />
              <Skeleton className="h-9 w-28" />
            </div>
          ))}
        </Card>
      ) : loadError ? (
        <Card>
          <ErrorState
            title={t('wilaya.loadError')}
            onRetry={() => void load()}
            retryLabel={t('retry', { ns: 'common' })}
          />
        </Card>
      ) : (
        <>
          <Banner tone="info">{t('wilaya.fallbackHint')}</Banner>

          <Card className="space-y-4">
            <div className="flex flex-wrap items-end gap-3">
              <Input
                label={t('wilaya.searchLabel')}
                placeholder={t('wilaya.searchPlaceholder')}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                wrapperClassName="min-w-52 flex-1"
              />
              <div className="flex items-end gap-2">
                <Input
                  label={t('wilaya.bulkLabel')}
                  placeholder={t('wilaya.bulkPlaceholder')}
                  value={bulkValue}
                  inputMode="decimal"
                  dir="ltr"
                  className="w-36 text-end font-mono tabular"
                  onChange={(event) => setBulkValue(event.target.value)}
                  error={bulkParsed === 'invalid' ? t('wilaya.invalidCost') : undefined}
                />
                <Button
                  variant="secondary"
                  onClick={applyBulk}
                  disabled={bulkDisabled}
                >
                  {t('wilaya.bulkApply')}
                </Button>
              </div>
            </div>

            <p className="text-xs text-ink-muted">
              {t('wilaya.configured', { count: configuredCount, total: WILAYAS.length })}
            </p>

            {filtered.length === 0 ? (
              <EmptyState title={t('wilaya.emptySearch')} />
            ) : (
              <div className="rounded-card border border-line">
                <TableContainer>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-16">{t('wilaya.codeColumn')}</TableHead>
                        <TableHead>{t('wilaya.wilayaColumn')}</TableHead>
                        <TableHead className="w-40 text-end">{t('wilaya.costColumn')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filtered.map((wilaya) => {
                        const value = draft[wilaya.code] ?? ''
                        const parsed = parseCost(value)
                        const name = wilayaName(wilaya)
                        return (
                          <TableRow key={wilaya.code}>
                            <TableCell className="font-mono text-xs text-ink-muted tabular">
                              {String(wilaya.code).padStart(2, '0')}
                            </TableCell>
                            <TableCell>
                              <span className="font-medium text-ink">{name}</span>
                              {wilaya.nameAscii !== name && (
                                <span className="ms-2 text-xs text-ink-faint">{wilaya.nameAscii}</span>
                              )}
                            </TableCell>
                            <TableCell>
                              <input
                                aria-label={t('wilaya.costFor', { name })}
                                inputMode="decimal"
                                dir="ltr"
                                value={value}
                                placeholder={t('wilaya.notSet')}
                                onChange={(event) =>
                                  setDraft((prev) => ({
                                    ...prev,
                                    [wilaya.code]: event.target.value,
                                  }))
                                }
                                aria-invalid={parsed === 'invalid' || undefined}
                                className={cn(
                                  'h-9 w-full rounded-input border bg-surface px-2.5 text-end font-mono text-[13px] tabular text-ink placeholder:text-ink-faint focus:outline-none focus:ring-2 focus:ring-brand-600/25',
                                  parsed === 'invalid'
                                    ? 'border-danger focus:border-danger focus:ring-danger/20'
                                    : 'border-line-strong focus:border-brand-600',
                                )}
                              />
                            </TableCell>
                          </TableRow>
                        )
                      })}
                    </TableBody>
                  </Table>
                </TableContainer>
              </div>
            )}
          </Card>

          <div className="sticky bottom-0 z-20 flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface/95 p-3 shadow-pop backdrop-blur">
            <p className="text-sm text-ink-muted" aria-live="polite">
              {invalid
                ? t('wilaya.invalidCost')
                : dirty
                  ? t('wilaya.saveBar', { count: changedCount })
                  : t('wilaya.upToDate')}
            </p>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                onClick={handleReset}
                disabled={!dirty || saving}
              >
                <RotateCcw className="size-4" aria-hidden />
                {t('wilaya.reset')}
              </Button>
              <Button
                onClick={() => void handleSave()}
                disabled={!dirty || invalid}
                loading={saving}
              >
                <Save className="size-4" aria-hidden />
                {t('save', { ns: 'common' })}
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
