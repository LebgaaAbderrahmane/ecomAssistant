// Templated, not LLM-generated — this is the one message where stated facts
// (product, quantity, total, wilaya, commune) must be exact every time, with nothing
// to interpret from the customer. Returns 1-3 messages split at natural conversational
// boundaries, matching the multi-message format of LLM #2 replies.
// The yes/no COD question comes last: the agent reads the next "yes" as a confirmation.

interface ConfirmationTemplateInput {
  productName: string;
  quantity: number;
  totalAmount: number;
  currency: string;
  wilaya: string;
  commune: string;
  clientName: string | null;
}

export function buildOrderConfirmationText(
  input: ConfirmationTemplateInput,
  language: string,
): string[] {
  const {
    productName,
    quantity,
    totalAmount,
    currency,
    wilaya,
    commune,
    clientName
  } = input;

  const location = `${commune}, ${wilaya}`;
  const name = clientName ? ` ${clientName}` : '';

  // Algerian Darija (Latin) - default
  if (
    language === "ar-dz" ||
    language === "darija" ||
    language === "auto"
  ) {
    return [
      `Salam${name}, nta li dit 3lina ${quantity} ${productName}?`,
      `Total ja: ${totalAmount} ${currency} w la livraison l ${location}.`,
      `Choufha mlih, ila kayn kch 7aja khasa ttbadel 9olli.\nTconfirmi la commande, w tkhalles ki toslek? Jawbni b "wah" ola "la".`,
    ];
  }

  // French
  if (language === "fr") {
    return [
      `Bonjour${name}, voici le récapitulatif de votre commande :`,
      `Produit : ${productName}\nQuantité : ${quantity}\nPrix total : ${totalAmount} ${currency}\nLivraison : ${location}`,
      `Vérifiez les informations. S'il y a quelque chose à modifier, dites-le-moi.\nConfirmez-vous cette commande, avec paiement à la livraison ? Répondez OUI ou NON.`,
    ];
  }

  // Arabic (MSA)
  return [
    `مرحباً${name}، هذا ملخص طلبك:`,
    `المنتج: ${productName}\nالكمية: ${quantity}\nالسعر الإجمالي: ${totalAmount} ${currency}\nمكان التوصيل: ${location}`,
    `راجع المعلومات، وإذا كان هناك أي شيء يحتاج إلى تعديل أخبرني به.\nهل تؤكد هذا الطلب، مع الدفع عند الاستلام؟ أجب بـ«نعم» أو «لا».`,
  ];
}
