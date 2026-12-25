import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Card, SegmentedControl, Textarea } from '../../../../components/primitives/index.js'

const VARIABLES = [
  { key: 'clientName', token: '{clientName}', labelKey: 'agent.placeholderClientName', sample: 'Ahmed Benali' },
  { key: 'productName', token: '{productName}', labelKey: 'agent.placeholderProductName', sample: 'T-shirt M x1, Shoes 42 x1' },
  { key: 'totalAmount', token: '{totalAmount}', labelKey: 'agent.placeholderTotalAmount', sample: '4,500' },
  { key: 'address', token: '{address}', labelKey: 'agent.placeholderAddress', sample: 'Cité 5 juillet, Bab Ezzouar, Alger' },
  { key: 'wilaya', token: '{wilaya}', labelKey: 'agent.placeholderWilaya', sample: 'Alger' },
  { key: 'orderId', token: '{orderId}', labelKey: 'agent.placeholderOrderId', sample: 'ORD-1234' },
] as const

const TEMPLATE_KEYS = [
  { key: 'orderConfirmation', labelKey: 'agent.templateOrderConfirmation' },
  { key: 'cartFollowUp', labelKey: 'agent.templateCartFollowUp' },
] as const

type Translate = (key: string, options?: Record<string, unknown>) => string

function toDisplay(raw: string, t: Translate) {
  let text = raw
  for (const variable of VARIABLES) {
    text = text.split(variable.token).join(`[${t(variable.labelKey)}]`)
  }
  return text
}

function toRaw(display: string, t: Translate) {
  let text = display
  for (const variable of VARIABLES) {
    text = text.split(`[${t(variable.labelKey)}]`).join(variable.token)
  }
  return text
}

function renderPreview(raw: string) {
  let text = raw
  for (const variable of VARIABLES) {
    text = text.split(variable.token).join(variable.sample)
  }
  return text
}

export function TemplateEditor({
  templates,
  onChange,
  onReset,
}: {
  templates: Record<string, string>
  onChange: (templates: Record<string, string>) => void
  onReset: () => void
}) {
  const { t } = useTranslation('settings')
  const [activeTemplate, setActiveTemplate] = useState<string>('orderConfirmation')
  const raw = templates[activeTemplate] ?? ''

  const insertVariable = (token: string) => {
    onChange({ ...templates, [activeTemplate]: raw + token })
  }

  return (
    <Card className="space-y-4">
      <h3 className="text-sm font-semibold text-ink">{t('agent.messageTemplates')}</h3>

      <SegmentedControl
        value={activeTemplate}
        onValueChange={setActiveTemplate}
        aria-label={t('agent.messageTemplates')}
        options={TEMPLATE_KEYS.map((item) => ({
          value: item.key,
          label: t(item.labelKey),
        }))}
      />

      <div>
        <p className="mb-2 text-xs font-medium text-ink-muted">{t('agent.placeholders')}</p>
        <div className="flex flex-wrap gap-1.5">
          {VARIABLES.map((variable) => (
            <Button
              key={variable.key}
              type="button"
              variant="secondary"
              size="sm"
              className="h-7 px-2 text-xs"
              title={
                variable.key === 'productName'
                  ? t('agent.placeholderProductNameHint', {
                      label: t('agent.placeholderProductName'),
                    })
                  : undefined
              }
              onClick={() => insertVariable(variable.token)}
            >
              {t(variable.labelKey)}
            </Button>
          ))}
        </div>
        <p className="mt-2 text-xs text-ink-faint">
          {t('agent.placeholderProductNameHint', {
            label: t('agent.placeholderProductName'),
          })}
        </p>
      </div>

      <Textarea
        label={t('agent.templateText')}
        value={toDisplay(raw, t)}
        onChange={(event) =>
          onChange({ ...templates, [activeTemplate]: toRaw(event.target.value, t) })
        }
        rows={7}
        className="font-mono"
      />

      <div>
        <p className="mb-1.5 text-xs font-medium text-ink-muted">{t('agent.preview')}</p>
        <div className="rounded-input border border-line bg-surface-sunken p-3">
          <p className="whitespace-pre-wrap text-sm text-ink">{renderPreview(raw)}</p>
        </div>
      </div>

      <Button type="button" variant="secondary" size="sm" onClick={onReset}>
        {t('agent.resetDefault')}
      </Button>
    </Card>
  )
}
