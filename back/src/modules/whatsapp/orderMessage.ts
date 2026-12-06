// The first message of a website order. The front keeps the same default in Settings.tsx.

// The question comes last: the agent reads the next "yes" as a confirmation of the order.
const DEFAULT_TEMPLATE = [
  'Bonjour {clientName},',
  '',
  'Votre commande #{orderId} pour "{productName}" a bien été reçue.',
  '',
  'Montant: {totalAmount} DA',
  'Wilaya: {wilaya}',
  '',
  'Merci pour votre confiance !',
  '',
  'Confirmez-vous cette commande, avec paiement à la livraison ? Répondez OUI ou NON.',
].join('\n');

export interface OrderMessageInput {
  clientName: string;
  orderId: string;
  productName: string;
  totalAmount: number;
  wilaya: string;
}

/** The merchant's own template wins over the default one. */
export const buildOrderMessage = (template: string | undefined, order: OrderMessageInput): string =>
  (template || DEFAULT_TEMPLATE)
    .replace(/\{clientName\}/g, order.clientName || 'Client')
    .replace(/\{orderId\}/g, order.orderId)
    .replace(/\{productName\}/g, order.productName)
    .replace(/\{totalAmount\}/g, order.totalAmount.toLocaleString('fr-FR'))
    .replace(/\{wilaya\}/g, order.wilaya);
