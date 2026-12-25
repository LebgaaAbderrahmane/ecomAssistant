import { roundMoney } from '../modules/orders/orderItems';
import { lowestProductPrice, optionNamesFromShopify, productOptions } from './productOptions';

// What the app keeps from a Shopify product or order. Pure, so the rules can be tested without a database.

export interface ShopifyVariant {
  id?: string | number;
  title?: string | null;
  price?: string | number;
  option1?: string | null;
  option2?: string | null;
  option3?: string | null;
  inventory_management?: string | null;
  inventory_policy?: string;
  inventory_quantity?: number;
}

export const variantCanBuy = (v: ShopifyVariant): boolean =>
  // Null: the merchant does not count the stock, so it is always for sale. A missing field says nothing.
  v.inventory_management === null || v.inventory_policy === 'continue' || (v.inventory_quantity ?? 0) > 0;

/** Shopify names the single default variant "Default Title"; treat that as no option. */
export const cleanOptionLabel = (raw: string | null | undefined): string => {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  return !trimmed || trimmed.toLowerCase() === 'default title' ? '' : trimmed;
};

export interface MappedShopifyOrderLine {
  platformProductId: string | null;
  title: string;
  variantId: string | null;
  optionLabel: string;
  quantity: number;
  unitPrice: number;
  rawPrice: string;
  position: number;
}

/** The number the merchant sees in Shopify. Every screen and message adds its own "#". */
export const orderNumberFromShopify = (o: any): string | null =>
  String(o?.name ?? o?.order_number ?? '').replace(/^#/, '') || null;

/** The day the customer ordered. A first sync brings orders that are years old. */
export const orderDateFromShopify = (o: any): Date | null => {
  const date = new Date(o?.created_at ?? NaN);
  return Number.isNaN(date.getTime()) ? null : date;
};

export const orderTotalFromShopify = (o: any): number =>
  parseFloat(String(o?.current_total_price ?? o?.total_price ?? '0'));

export const orderLinesFromShopify = (o: any): MappedShopifyOrderLine[] => {
  const rawItems: any[] = Array.isArray(o?.line_items) ? o.line_items : [];
  const mapped: MappedShopifyOrderLine[] = [];
  for (const item of rawItems) {
    const originalQuantity = Number(item.quantity ?? 0);
    // A cancel can empty every line. The order is still kept, so a late "create" webhook finds it cancelled.
    const quantity = Number((o.cancelled_at ? null : item.current_quantity) ?? item.quantity ?? 0);
    if (!Number.isFinite(quantity) || quantity <= 0) continue;
    const rawPriceStr = String(item.price ?? '0');
    const basePrice = parseFloat(rawPriceStr) || 0;
    const allocations: any[] = Array.isArray(item.discount_allocations) ? item.discount_allocations : [];
    const totalDiscount = allocations.reduce(
      (sum, alloc) => sum + (parseFloat(alloc?.amount ?? alloc?.amount_set?.shop_money?.amount ?? '0') || 0),
      0,
    );
    const discountedUnit = originalQuantity > 0 ? basePrice - totalDiscount / originalQuantity : basePrice;
    mapped.push({
      platformProductId: item.product_id != null ? String(item.product_id) : null,
      title: String(item.title ?? ''),
      variantId: item.variant_id != null ? String(item.variant_id) : null,
      optionLabel: cleanOptionLabel(item.variant_title),
      quantity,
      unitPrice: Math.max(0, roundMoney(discountedUnit)),
      rawPrice: rawPriceStr,
      position: mapped.length,
    });
  }
  return mapped;
};

export const productFromShopify = (p: any, currency: string) => {
  const variants: ShopifyVariant[] = p.variants ?? [];
  const options = productOptions(variants);
  return {
    name: p.title as string,
    description: (p.body_html ?? '') as string,
    price: lowestProductPrice(variants),
    currency,
    images: (p.images ?? []).map((img: { src: string }) => img.src),
    variants: p.variants ?? [],
    optionNames: optionNamesFromShopify(p.options, options.length > 0),
    stockStatus: variants.some(variantCanBuy) ? 'in_stock' : 'out_of_stock',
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
