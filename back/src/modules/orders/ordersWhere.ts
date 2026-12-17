// The part of the orders list filter that holds the merchant scope. Every list and count starts here.
export const ordersWhere = (params: { merchantId: string; status?: string; noAnswer?: boolean }) => ({
  merchantId: params.merchantId,
  ...(params.status && { status: { in: params.status.split(',') } }),
  // Only a still-waiting order is "No answer"; AND keeps a status filter intact.
  ...(params.noAnswer && { AND: [{ noAnswerAt: { not: null } }, { status: 'PENDING' }] }),
});
