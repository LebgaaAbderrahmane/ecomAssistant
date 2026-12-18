export type PreviewLanguage = 'french' | 'derdja' | 'arabic'
export type PreviewTone = 'friendly' | 'formal'

interface PreviewSample {
  customer: string
  friendly: string
  formal: string
}

const SAMPLES: Record<PreviewLanguage, PreviewSample> = {
  french: {
    customer: 'Bonjour, je veux confirmer ma commande #1042.',
    friendly:
      'Bonjour ! Merci pour votre commande #1042 chez {{shopName}}. Confirmez-vous le paiement à la livraison ? Répondez OUI ou NON 😊',
    formal:
      'Bonjour. Votre commande #1042 chez {{shopName}} est enregistrée. Confirmez-vous le paiement à la livraison ? Veuillez répondre OUI ou NON.',
  },
  derdja: {
    customer: "Salam, nheb n'confirmi la commande ta3i #1042.",
    friendly:
      'Saha ! Merci 3la la commande #1042 ta3ek 3and {{shopName}}. T\'confirmi le paiement à la livraison ? Jawb b OUI wela NON 😊',
    formal:
      'Salam. La commande #1042 ta3ek 3and {{shopName}} tsajlat. T\'confirmi le paiement à la livraison ? Jawb b OUI wela NON.',
  },
  arabic: {
    customer: 'مرحباً، أريد تأكيد طلبي رقم #1042.',
    friendly:
      'مرحباً! شكراً على طلبك #1042 لدى {{shopName}}. هل تؤكد الدفع عند الاستلام؟ أجب بنعم أو لا 😊',
    formal:
      'مرحباً. تم تسجيل طلبك #1042 لدى {{shopName}}. هل تؤكد الدفع عند الاستلام؟ يرجى الإجابة بنعم أو لا.',
  },
}

export function resolvePreviewLanguage(language: string, uiLanguage: string): PreviewLanguage {
  if (language === 'french' || language === 'arabic' || language === 'derdja') return language
  return uiLanguage.split('-')[0] === 'ar' ? 'arabic' : 'french'
}

export function getAgentPreview({
  language,
  tone,
  uiLanguage,
  shopName,
}: {
  language: string
  tone: string
  uiLanguage: string
  shopName: string
}) {
  const previewLanguage = resolvePreviewLanguage(language, uiLanguage)
  const sample = SAMPLES[previewLanguage]
  const reply = tone === 'formal' ? sample.formal : sample.friendly
  return {
    language: previewLanguage,
    customer: sample.customer.replace(/\{\{shopName\}\}/g, shopName),
    reply: reply.replace(/\{\{shopName\}\}/g, shopName),
  }
}
