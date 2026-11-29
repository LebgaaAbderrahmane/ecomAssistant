// Give a chat back to the agent. Used by "Resolve" and by "Resume agent".
// No Prisma or queue in this file: the caller passes those steps, so it can be tested with fakes.

export interface HandBackDeps {
  // Releases the chat if a human holds it, in one guarded write. True only when this call released it.
  release: (conversationId: string) => Promise<boolean>;
  sendHandback: (conversationId: string) => Promise<void>;
}

export interface ResolveDeps extends HandBackDeps {
  // Marks a chat resolved only while the agent owns it, so a new escalation stays open.
  closeReleased: (conversationId: string) => Promise<void>;
}

/** Returns false when no human held the chat. */
export const handBack = async (conversationId: string, deps: HandBackDeps): Promise<boolean> => {
  if (!(await deps.release(conversationId))) return false;
  try {
    await deps.sendHandback(conversationId);
  } catch (err) {
    // The chat is already released, so a failed handback is only logged.
    console.error(`[handback] conversation ${conversationId} was not queued:`, err);
  }
  return true;
};

export const resolveChat = async (conversationId: string, deps: ResolveDeps): Promise<void> => {
  if (!(await handBack(conversationId, deps))) await deps.closeReleased(conversationId);
};
