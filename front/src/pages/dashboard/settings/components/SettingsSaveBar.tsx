import { RotateCcw, Save } from 'lucide-react'
import { Button } from '../../../../components/primitives/index.js'

export function SettingsSaveBar({
  dirty,
  invalid = false,
  invalidMessage,
  message,
  saving = false,
  resetLabel,
  saveLabel,
  onReset,
  onSave,
}: {
  dirty: boolean
  invalid?: boolean
  invalidMessage?: string
  message: string
  saving?: boolean
  resetLabel: string
  saveLabel: string
  onReset: () => void
  onSave: () => void
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-ink-muted" aria-live="polite">
        {invalid ? invalidMessage : message}
      </p>
      <div className="flex items-center gap-2">
        <Button variant="secondary" onClick={onReset} disabled={!dirty || saving}>
          <RotateCcw className="size-4" aria-hidden />
          {resetLabel}
        </Button>
        <Button onClick={onSave} disabled={!dirty || invalid} loading={saving}>
          <Save className="size-4" aria-hidden />
          {saveLabel}
        </Button>
      </div>
    </div>
  )
}
