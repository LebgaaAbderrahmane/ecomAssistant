export const MAX_QUICK_REPLIES = 20
export const MAX_QUICK_REPLY_LENGTH = 500

export type QuickReplyLanguage = 'fr' | 'en' | 'ar'

const DEFAULTS: Record<QuickReplyLanguage, readonly string[]> = {
  fr: [
    'Merci pour votre message !',
    'Je vérifie cela et je reviens vers vous.',
    'Je vous envoie les détails de votre commande.',
  ],
  en: [
    'Thank you for your message!',
    'Let me check that and get back to you.',
    "I'll send you your order details.",
  ],
  ar: [
    'شكراً على رسالتك!',
    'سأتحقق من ذلك وأعود إليك.',
    'سأرسل لك تفاصيل طلبك.',
  ],
}

export class QuickReplyError extends Error {
  status = 400
  constructor(
    public code: string,
    message: string,
  ) {
    super(message)
    this.name = 'QuickReplyError'
  }
}

function normalizeLanguage(language?: string | null): QuickReplyLanguage {
  const base = (language ?? '').split('-')[0].toLowerCase()
  if (base === 'en' || base === 'ar') return base
  return 'fr'
}

export function defaultQuickReplies(language?: string | null): string[] {
  return [...DEFAULTS[normalizeLanguage(language)]]
}

export function normalizeQuickReplyText(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new QuickReplyError('INVALID_QUICK_REPLY', 'Quick reply text is required')
  }
  const text = raw.trim()
  if (!text) {
    throw new QuickReplyError('INVALID_QUICK_REPLY', 'Quick reply text is required')
  }
  if (text.length > MAX_QUICK_REPLY_LENGTH) {
    throw new QuickReplyError(
      'INVALID_QUICK_REPLY',
      `Quick reply must be at most ${MAX_QUICK_REPLY_LENGTH} characters`,
    )
  }
  return text
}
