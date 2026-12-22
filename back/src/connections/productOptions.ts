import { roundMoney } from '../modules/orders/orderItems';
import { cleanOptionLabel, variantCanBuy, type ShopifyVariant } from './shopifyMapping';

export interface ProductOption {
  variantId: string;
  values: string[];
  label: string;
  price: number;
  inStock: boolean;
}

const rawVariants = (variants: unknown): ShopifyVariant[] =>
  Array.isArray(variants) ? (variants as ShopifyVariant[]).filter((v) => v && typeof v === 'object') : [];

const variantValues = (v: ShopifyVariant, cleanedTitle: string): string[] => {
  const fromFields = [v.option1, v.option2, v.option3]
    .map((val) => cleanOptionLabel(val))
    .filter(Boolean);
  if (fromFields.length > 0) return fromFields;
  if (!cleanedTitle) return [];
  return cleanedTitle
    .split(' / ')
    .map((part) => cleanOptionLabel(part))
    .filter(Boolean);
};

const variantPrice = (v: ShopifyVariant, fallback = 0): number => {
  if (v.price == null || String(v.price).trim() === '') return roundMoney(fallback);
  const parsed = parseFloat(String(v.price));
  return Number.isFinite(parsed) ? roundMoney(parsed) : roundMoney(fallback);
};

/** Reads Shopify Product.variants into clean options. Only "Default Title" -> []. */
export const productOptions = (variants: unknown, fallbackPrice = 0): ProductOption[] => {
  const list = rawVariants(variants);
  if (list.length === 0) return [];
  const mapped: ProductOption[] = [];
  for (const v of list) {
    const cleaned = cleanOptionLabel(v.title);
    const values = variantValues(v, cleaned);
    const label = cleaned || values.join(' / ');
    if (!label && values.length === 0) continue;
    if (v.id == null) continue;
    mapped.push({
      variantId: String(v.id),
      values,
      label,
      price: variantPrice(v, fallbackPrice),
      inStock: variantCanBuy(v),
    });
  }
  return mapped;
};

/** Extracts Shopify product option names ("Size", "Color") in position order. */
export const optionNamesFromShopify = (rawOptions: unknown, hasOptions: boolean): string[] => {
  if (!hasOptions || !Array.isArray(rawOptions)) return [];
  return [...rawOptions]
    .filter((o): o is { name?: unknown; position?: unknown } => Boolean(o && typeof o === 'object'))
    .sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0))
    .map((o) => (typeof o.name === 'string' ? o.name.trim() : ''))
    .filter(Boolean);
};

/** Lowest price of the options that can be bought; all sold out -> lowest price of all options. */
export const lowestProductPrice = (variants: unknown, fallbackPrice = 0): number => {
  const list = rawVariants(variants);
  if (list.length === 0) return roundMoney(fallbackPrice);
  const buyable = list.filter(variantCanBuy);
  const pool = buyable.length > 0 ? buyable : list;
  const prices = pool
    .filter((v) => v.price != null && String(v.price).trim() !== '')
    .map((v) => parseFloat(String(v.price)))
    .filter((n) => Number.isFinite(n));
  return prices.length > 0 ? roundMoney(Math.min(...prices)) : roundMoney(fallbackPrice);
};

export type OptionErrorReason = 'missing_option' | 'unknown_option' | 'out_of_stock';

export type ResolvedOrderVariant =
  | { ok: true; variantId: string | null; optionLabel: string; unitPrice: number }
  | { ok: false; errorCode: 'INVALID_ARGUMENT' | 'OUT_OF_STOCK'; reason: OptionErrorReason; error: string };

/** Checks option validity, stock and unit price for a line written by our app. */
export const resolveOrderVariant = (
  product: { name: string; price: number; stockStatus: string; variants: unknown },
  wantedVariantId?: string | null,
): ResolvedOrderVariant => {
  const options = productOptions(product.variants, product.price);
  const list = rawVariants(product.variants);

  if (options.length > 0) {
    if (!wantedVariantId) {
      return {
        ok: false,
        errorCode: 'INVALID_ARGUMENT',
        reason: 'missing_option',
        error: `Missing option for product "${product.name}"`,
      };
    }
    const found = options.find((o) => o.variantId === wantedVariantId);
    if (!found) {
      return {
        ok: false,
        errorCode: 'INVALID_ARGUMENT',
        reason: 'unknown_option',
        error: `Unknown option for product "${product.name}"`,
      };
    }
    if (!found.inStock) {
      return {
        ok: false,
        errorCode: 'OUT_OF_STOCK',
        reason: 'out_of_stock',
        error: `Product "${product.name}" (${found.label}) is out of stock`,
      };
    }
    return {
      ok: true,
      variantId: found.variantId,
      optionLabel: found.label,
      unitPrice: found.price,
    };
  }

  // Product has no options (empty variants or only "Default Title").
  if (wantedVariantId) {
    const match = list.find((v) => v.id != null && String(v.id) === wantedVariantId);
    if (!match) {
      return {
        ok: false,
        errorCode: 'INVALID_ARGUMENT',
        reason: 'unknown_option',
        error: `Unknown option for product "${product.name}"`,
      };
    }
    if (!variantCanBuy(match)) {
      return {
        ok: false,
        errorCode: 'OUT_OF_STOCK',
        reason: 'out_of_stock',
        error: `Product "${product.name}" is out of stock`,
      };
    }
    return {
      ok: true,
      variantId: String(match.id),
      optionLabel: '',
      unitPrice: variantPrice(match, product.price),
    };
  }

  if (list.length > 0) {
    const defaultVariant = list[0];
    if (!variantCanBuy(defaultVariant) || product.stockStatus === 'out_of_stock') {
      return {
        ok: false,
        errorCode: 'OUT_OF_STOCK',
        reason: 'out_of_stock',
        error: `Product "${product.name}" is out of stock`,
      };
    }
    return {
      ok: true,
      variantId: null,
      optionLabel: '',
      unitPrice: variantPrice(defaultVariant, product.price),
    };
  }

  if (product.stockStatus === 'out_of_stock') {
    return {
      ok: false,
      errorCode: 'OUT_OF_STOCK',
      reason: 'out_of_stock',
      error: `Product "${product.name}" is out of stock`,
    };
  }

  return {
    ok: true,
    variantId: null,
    optionLabel: '',
    unitPrice: roundMoney(product.price),
  };
};
