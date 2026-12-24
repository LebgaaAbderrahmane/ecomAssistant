/** Notification text per escalation reason of the agent. The dashboard has its own texts (escalations.json). */
const REASONS: Record<string, string> = {
  asked_human: 'le client demande à parler à une personne',
  angry: 'le client est mécontent',
  refund: 'le client demande un remboursement',
  stuck: "l'agent n'a pas réussi à répondre plusieurs fois de suite",
  not_understood: "l'agent n'a pas compris le client plusieurs fois de suite",
  agent_error: "un problème technique empêche l'agent de répondre",
};

/** For an agent that crashed or does not answer: no other reason is known. */
export const AGENT_ERROR = 'agent_error';

export const reasonText = (reason: string): string => REASONS[reason] ?? reason;

/**
 * "A person will answer you", for when the agent gave no text. The agent has the same texts
 * (_HUMAN_WILL_REPLY in ecom_agent/turn/ai/prompts/templates.py).
 */
export const humanWillReply = (defaultLanguage: string, customerText: string): string => {
  const writesFrench = defaultLanguage === 'auto' && /\b(je|vous|votre|avez|voudrais)\b/i.test(customerText);
  if (defaultLanguage === 'french' || writesFrench) return 'Une personne de la boutique va vous répondre bientôt.';
  if (defaultLanguage === 'arabic') return 'سيرد عليك أحد موظفي المتجر قريبًا.';
  return /[\u0600-\u06ff]/.test(customerText)
    ? 'واحد من البوتيك راه يجاوبك دركا.'
    : "Wahed men l'boutique rah yjawbek dorka.";
};
