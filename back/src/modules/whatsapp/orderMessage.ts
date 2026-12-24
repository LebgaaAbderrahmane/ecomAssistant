// The first message of a website order. The front keeps the same default in Settings.tsx.
import {
  formatOrderItems,
  orderSummaryName,
  totalOrderQuantity,
  type OrderLineLike,
} from '../orders/orderItems';

// The question comes last: the agent reads the next "yes" as a confirmation of the order.
const DEFAULT_TEMPLATE = [
  'Bonjour {clientName},',
  '',
  'Votre commande #{orderId} pour "{productName}" a bien été reçue.',
  '',
  'Montant: {totalAmount} {currency}',
  'Adresse: {address}',
  '',
  'Merci pour votre confiance !',
  '',
  'Confirmez-vous cette commande, avec paiement à la livraison ?',
].join('\n');

// Paid online: there is nothing to ask.
const CONFIRMED_TEMPLATE = [
  'Bonjour {clientName},',
  '',
  'Votre commande #{orderId} pour "{productName}" est confirmée.',
  '',
  'Montant: {totalAmount} {currency}',
  'Adresse: {address}',
  '',
  'Nous la préparons. Merci pour votre confiance !',
].join('\n');

export interface OrderMessageInput {
  clientName: string;
  orderId: string;
  items: readonly OrderLineLike[];
  totalAmount: number;
  currency: string;
  wilaya: string;
  commune: string;
  /** Street, building or neighbourhood. */
  address: string | null;
  /** The customer must still say yes or no. */
  waitsForAnswer: boolean;
}

/**
 * Replaces {productName} and {quantity} without printing a single line's quantity twice.
 * When {quantity} is present, it becomes the total piece count across all lines.
 */
export const applyOrderLinePlaceholders = (text: string, items: readonly OrderLineLike[]): string => {
  const hasQuantity = /\{quantity\}/.test(text);
  const productText = hasQuantity ? orderSummaryName(items) : formatOrderItems(items);
  return text
    .replace(/\{productName\}/g, productText)
    .replace(/\{quantity\}/g, String(totalOrderQuantity(items)));
};

/** The merchant's own template wins over the default one. It asks for a confirmation, so it is only for that. */
export const buildOrderMessage = (template: string | undefined, order: OrderMessageInput): string => {
  const fullAddress = [order.address?.trim(), order.commune, order.wilaya].filter(Boolean).join(', ') || '-';
  const base = (order.waitsForAnswer ? template || DEFAULT_TEMPLATE : CONFIRMED_TEMPLATE)
    // The dashboard's default template has "DA" in its text.
    .replace(/\{totalAmount\} (DA|DZD|دج)/g, '{totalAmount} {currency}')
    .replace(/\{clientName\}/g, order.clientName || 'Client')
    .replace(/\{orderId\}/g, order.orderId)
    .replace(/\{totalAmount\}/g, order.totalAmount.toLocaleString('fr-FR'))
    .replace(/\{currency\}/g, order.currency === 'DZD' ? 'DA' : order.currency)
    .replace(/\{wilaya\}/g, order.wilaya || '-')
    .replace(/\{address\}/g, () => fullAddress);
  return applyOrderLinePlaceholders(base, order.items);
};
