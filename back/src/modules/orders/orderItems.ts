// Shared pure helpers for order lines: display text, quantities, and changed-order totals.

export interface OrderLineLike {
  productName: string;
  optionLabel?: string | null;
  quantity: number;
}

export interface PricedLine {
  quantity: number;
  unitPrice: number;
}

export const formatOrderLineName = (item: { productName: string; optionLabel?: string | null }): string => {
  const option = item.optionLabel?.trim();
  return option ? `${item.productName} ${option}` : item.productName;
};

/** Full order-line text, e.g. "Shoes 42 / Black x1, Shirt L x1". */
export const formatOrderItems = (items: readonly OrderLineLike[]): string =>
  items.map((item) => `${formatOrderLineName(item)} x${item.quantity}`).join(', ');

/**
 * Display name for places that show a separate quantity field beside the name.
 * One line omits "xN" so the quantity is not printed twice; many lines keep each line's count.
 */
export const orderSummaryName = (items: readonly OrderLineLike[]): string => {
  if (items.length === 0) return '';
  if (items.length === 1) return formatOrderLineName(items[0]);
  return formatOrderItems(items);
};

export const totalOrderQuantity = (items: readonly { quantity: number }[]): number =>
  items.reduce((sum, item) => sum + item.quantity, 0);

export const linesSubtotal = (lines: readonly PricedLine[]): number =>
  lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);

export const roundMoney = (value: number): number => {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
};

/** Keeps discounts and prices of untouched lines: only line and delivery deltas move the total. */
export const recalculateOrderTotal = (input: {
  oldTotal: number;
  oldLines: readonly PricedLine[];
  newLines: readonly PricedLine[];
  oldDeliveryCost: number;
  newDeliveryCost: number;
}): number => {
  const deltaLines = linesSubtotal(input.newLines) - linesSubtotal(input.oldLines);
  const deltaDelivery = input.newDeliveryCost - input.oldDeliveryCost;
  return roundMoney(Math.max(input.newDeliveryCost, input.oldTotal + deltaLines + deltaDelivery));
};
