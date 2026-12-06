// Pause or resume the agent for the chats behind some orders. Resuming a chat is a handback.
// No Prisma or queue in this file: the caller passes those steps, so it can be tested with fakes.
import { handBack, type HandBackDeps } from '../escalations/handBack';

export interface HoldAgentDeps extends HandBackDeps {
  findConversations: (merchantId: string, orderIds: string[]) => Promise<string[]>;
  pause: (merchantId: string, orderIds: string[]) => Promise<number>;
}

export const holdAgent = async (
  merchantId: string,
  orderIds: string[],
  hold: boolean,
  deps: HoldAgentDeps,
): Promise<number> => {
  if (hold) return deps.pause(merchantId, orderIds);

  const conversationIds = await deps.findConversations(merchantId, orderIds);
  for (const id of conversationIds) await handBack(id, deps);
  return conversationIds.length;
};
