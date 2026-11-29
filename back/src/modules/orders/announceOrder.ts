// Tell the agent about a new website order. The Shopify path sends no event while WhatsApp is not
// connected, so a simulated order must not either.
// No Prisma or queue in this file: the caller passes those steps, so it can be tested with fakes.

export interface AnnounceOrderDeps {
  findWhatsAppStatus: (merchantId: string) => Promise<string | null>;
  sendOrderCreated: (conversationId: string, orderId: string) => Promise<unknown>;
}

export const announceOrderCreated = async (
  order: { merchantId: string; conversationId: string; orderId: string },
  deps: AnnounceOrderDeps,
): Promise<void> => {
  const status = await deps.findWhatsAppStatus(order.merchantId);
  if (status !== 'connected' && status !== 'ready') {
    console.log(`[orders] WhatsApp not connected for merchant ${order.merchantId}, order_created not sent`);
    return;
  }
  await deps.sendOrderCreated(order.conversationId, order.orderId);
};
