// The COD confirmation question only makes sense for an order nobody decided yet. A chat order is confirmed
// by the agent in the chat, so a late or repeated job must not ask the customer again.
export const waitsForCodConfirmation = (status: string): boolean => status === 'PENDING';
