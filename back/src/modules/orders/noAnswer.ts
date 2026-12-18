// Clear the "No answer" mark of a conversation's current order when the customer writes again.
import prisma from '../../config/db.config';

export const clearNoAnswer = async (
  conversationId: string,
  update: (conversationId: string) => Promise<unknown> = (id) =>
    prisma.order.updateMany({
      where: { conversation: { is: { id } }, noAnswerAt: { not: null } },
      data: { noAnswerAt: null },
    }),
): Promise<void> => {
  // Never throws: a lost clear must not lose the customer message.
  try {
    await update(conversationId);
  } catch (err) {
    console.error(`[orders] could not clear No answer for conversation ${conversationId}:`, err);
  }
};
