// Templated, not LLM-generated — this is the one message where stated facts
// (product, quantity, total, wilaya, commune) must be exact every time, with nothing
// to interpret from the customer. Returns 1-3 messages split at natural conversational
// boundaries, matching the multi-message format of LLM #2 replies.
// The yes/no COD question comes last: the agent reads the next "yes" as a confirmation.
import { formatOrderItems, formatOrderLineName, type OrderLineLike } from './orderItems';

interface ConfirmationTemplateInput {
  items: readonly OrderLineLike[];
  totalAmount: number;
  currency: string;
  wilaya: string;
  commune: string;
  address: string | null;
  clientName: string | null;
}

/** language: the merchant's reply language in the agent settings (auto, derdja, french, arabic). */
export function buildOrderConfirmationText(
  input: ConfirmationTemplateInput,
  language: string,
): string[] {
  const {
    items,
    totalAmount,
    currency,
    wilaya,
    commune,
    address,
    clientName,
  } = input;

  const location = [address?.trim(), commune, wilaya].filter(Boolean).join(', ');
  const name = clientName ? ` ${clientName}` : '';
  const single = items.length === 1 ? items[0] : null;
  const singleName = single ? formatOrderLineName(single) : '';
  const itemsText = formatOrderItems(items);

  // "auto" too: the customer has not written yet.
  if (language !== 'french' && language !== 'arabic') {
    const what = single ? `${single.quantity} ${singleName}` : itemsText;
    return [
      `Salam${name}, nta li dit 3lina ${what}?`,
      `Total ja: ${totalAmount} ${currency} w la livraison l ${location}.`,
      `Choufha mlih, ila kayn kch 7aja khasa ttbadel 9olli.\nTconfirmi la commande, w tkhalles ki toslek?`,
    ];
  }

  // French
  if (language === 'french') {
    const body = single
      ? `Produit : ${singleName}\nQuantité : ${single.quantity}`
      : `Produits : ${itemsText}`;
    return [
      `Bonjour${name}, voici le récapitulatif de votre commande :`,
      `${body}\nPrix total : ${totalAmount} ${currency}\nLivraison : ${location}`,
      `Vérifiez les informations. S'il y a quelque chose à modifier, dites-le-moi.\nConfirmez-vous cette commande, avec paiement à la livraison ?`,
    ];
  }

  // Arabic (MSA)
  const body = single
    ? `المنتج: ${singleName}\nالكمية: ${single.quantity}`
    : `المنتجات: ${itemsText}`;
  return [
    `مرحباً${name}، هذا ملخص طلبك:`,
    `${body}\nالسعر الإجمالي: ${totalAmount} ${currency}\nمكان التوصيل: ${location}`,
    `راجع المعلومات، وإذا كان هناك أي شيء يحتاج إلى تعديل أخبرني به.\nهل تؤكد هذا الطلب، مع الدفع عند الاستلام؟`,
  ];
}
