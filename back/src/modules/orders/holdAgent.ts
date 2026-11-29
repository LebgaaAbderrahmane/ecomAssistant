// Pause or resume the agent for the chats behind some orders. Resuming a chat is a handback.
// No Prisma or queue in this file: the caller passes those steps, so it can be tested with fakes.

export interface HoldAgentDeps {
  // The conversations behind these orders that a human holds right now.
  findHeld: (merchantId: string, orderIds: string[]) => Promise<string[]>;
  setHold: (merchantId: string, orderIds: string[], hold: boolean) => Promise<number>;
  sendHandback: (conversationId: string) => Promise<void>;
}

export const holdAgent = async (
  merchantId: string,
  orderIds: string[],
  hold: boolean,
  deps: HoldAgentDeps,
): Promise<number> => {
  const released = hold ? [] : await deps.findHeld(merchantId, orderIds);
  const count = await deps.setHold(merchantId, orderIds, hold);
  // The chats are already released, so a failed handback is only logged.
  const sent = await Promise.allSettled(released.map((id) => deps.sendHandback(id)));
  sent.forEach((result, i) => {
    if (result.status === 'rejected') {
      console.error(`[orders] handback for conversation ${released[i]} was not queued:`, result.reason);
    }
  });
  return count;
};
