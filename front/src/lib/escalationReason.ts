import type { TFunction } from 'i18next'

/** The agent sends a code ("angry"). Any other text is shown as it is. */
export function escalationReasonLabel(t: TFunction<'escalations'>, reason: string): string {
  return /^[a-z_]+$/.test(reason) ? t(`reasons.${reason}`, { defaultValue: reason }) : reason
}
