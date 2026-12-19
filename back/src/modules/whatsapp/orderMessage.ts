// The first message of a website order. The front keeps the same default in Settings.tsx.

// The question comes last: the agent reads the next "yes" as a confirmation of the order.
const DEFAULT_TEMPLATE = [
  'Bonjour {clientName},',
  '',
  'Votre commande #{orderId} pour "{productName}" a bien été reçue.',
  '',
  'Montant: {totalAmount} {currency}',
  'Wilaya: {wilaya}',
  '',
  'Merci pour votre confiance !',
  '',
  'Confirmez-vous cette commande, avec paiement à la livraison ?',
].join('\n');

// Paid online, or the shop confirms every order itself: there is nothing to ask.
const CONFIRMED_TEMPLATE = [
  'Bonjour {clientName},',
  '',
  'Votre commande #{orderId} pour "{productName}" est confirmée.',
  '',
  'Montant: {totalAmount} {currency}',
  'Wilaya: {wilaya}',
  '',
  'Nous la préparons. Merci pour votre confiance !',
].join('\n');

export interface OrderMessageInput {
  clientName: string;
  orderId: string;
  productName: string;
  totalAmount: number;
  currency: string;
  wilaya: string;
  /** The customer must still say yes or no. */
  waitsForAnswer: boolean;
}

/** The merchant's own template wins over the default one. It asks for a confirmation, so it is only for that. */
export const buildOrderMessage = (template: string | undefined, order: OrderMessageInput): string =>
  (order.waitsForAnswer ? template || DEFAULT_TEMPLATE : CONFIRMED_TEMPLATE)
    // The dashboard's default template has "DA" in its text.
    .replace(/\{totalAmount\} (DA|DZD|دج)/g, '{totalAmount} {currency}')
    .replace(/\{clientName\}/g, order.clientName || 'Client')
    .replace(/\{orderId\}/g, order.orderId)
    .replace(/\{productName\}/g, order.productName)
    .replace(/\{totalAmount\}/g, order.totalAmount.toLocaleString('fr-FR'))
    .replace(/\{currency\}/g, order.currency === 'DZD' ? 'DA' : order.currency)
    .replace(/\{wilaya\}/g, order.wilaya || '-');
