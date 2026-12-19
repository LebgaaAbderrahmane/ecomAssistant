// What the app keeps from a Shopify product or order. Pure, so the rules can be tested without a database.

interface ShopifyVariant {
  price?: string;
  inventory_management?: string | null;
  inventory_policy?: string;
  inventory_quantity?: number;
}

const canBuy = (v: ShopifyVariant): boolean =>
  // No inventory_management: the merchant does not count the stock, so it is always for sale.
  !v.inventory_management || v.inventory_policy === 'continue' || (v.inventory_quantity ?? 0) > 0;

export const productFromShopify = (p: any, currency: string) => {
  const variants: ShopifyVariant[] = p.variants ?? [];
  return {
    name: p.title as string,
    description: (p.body_html ?? '') as string,
    // shortcut: the first option's price, until a product can be sold by option.
    price: parseFloat(variants[0]?.price ?? '0'),
    currency,
    images: (p.images ?? []).map((img: { src: string }) => img.src),
    variants: p.variants ?? [],
    stockStatus: variants.some(canBuy) ? 'in_stock' : 'out_of_stock',
    // Draft, archived and unpublished products are not for sale.
    available: p.status === 'active' && Boolean(p.published_at),
    category: (p.product_type || null) as string | null,
  };
};

/** WhatsApp needs the country code: "0550 12 34 56" is "+213550123456". Null when it is not a number. */
export const normalizePhone = (phone: string | null | undefined): string | null => {
  const digits = (phone ?? '').replace(/\D/g, '').replace(/^00/, '');
  if (digits.length < 8) return null;
  if (/^0\d{9}$/.test(digits)) return `+213${digits.slice(1)}`;
  if (/^[567]\d{8}$/.test(digits)) return `+213${digits}`;
  return `+${digits}`;
};

/** Shopify keeps the phone and the address in several places. The customer fills only one of them. */
export const contactFromOrder = (o: any) => {
  const address = o.shipping_address ?? o.billing_address ?? o.customer?.default_address ?? null;
  const phones = [
    o.customer?.phone, o.shipping_address?.phone, o.phone, o.billing_address?.phone, o.customer?.default_address?.phone,
  ];
  const name = [o.customer?.first_name ?? address?.first_name, o.customer?.last_name ?? address?.last_name];
  return {
    phone: phones.map(normalizePhone).find(Boolean) ?? null,
    name: name.filter(Boolean).join(' ') || 'Client',
    wilaya: (address?.province ?? '') as string,
    commune: (address?.city ?? '') as string,
    address: [address?.address1, address?.address2].filter(Boolean).join(', '),
  };
};
