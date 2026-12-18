import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api.js'
import type {
  AgentConfig,
  BillingSummary,
  BulkMutationResult,
  ConversationDetail,
  ConversationSummary,
  Customer,
  DeliveryProviderInfo,
  DeliveryStatus,
  Escalation,
  InboxMessage,
  ListResponse,
  NotificationItem,
  OnboardingStatus,
  Order,
  Product,
  QuickReply,
  StoreStatus,
  WhatsAppSessionStatus,
} from './types.js'

export type QueryParams = Record<string, string | number | boolean | undefined | null>

export function buildQuery(params: QueryParams = {}): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '' || value === false) continue
    search.set(key, String(value))
  }
  const query = search.toString()
  return query ? `?${query}` : ''
}

export const queryKeys = {
  orders: (params?: QueryParams) => ['orders', params ?? {}] as const,
  order: (id: string) => ['order', id] as const,
  customers: (params?: QueryParams) => ['customers', params ?? {}] as const,
  products: (params?: QueryParams) => ['products', params ?? {}] as const,
  escalations: (params?: QueryParams) => ['escalations', params ?? {}] as const,
  notifications: (unreadOnly?: boolean) => ['notifications', { unreadOnly: Boolean(unreadOnly) }] as const,
  agentConfig: () => ['agent-config'] as const,
  storeStatus: () => ['store-connection', 'status'] as const,
  whatsappStatus: () => ['whatsapp', 'status'] as const,
  onboardingStatus: () => ['onboarding', 'status'] as const,
  deliveryStatus: () => ['delivery', 'status'] as const,
  deliveryProviders: () => ['delivery', 'providers'] as const,
  dashboardSummary: () => ['dashboard', 'summary'] as const,
  billingSummary: () => ['billing', 'summary'] as const,
  quickReplies: () => ['quick-replies'] as const,
  conversations: (params?: QueryParams) => ['conversations', params ?? {}] as const,
  conversationMessages: (id: string) => ['conversation-messages', id] as const,
}

export function useOrders(params: QueryParams = {}, enabled = true) {
  return useQuery({
    queryKey: queryKeys.orders(params),
    enabled,
    queryFn: () => api.get<ListResponse<Order>>(`/orders${buildQuery(params)}`),
  })
}

export function useOrdersInfinite(params: QueryParams = {}, enabled = true) {
  return useInfiniteQuery({
    queryKey: [...queryKeys.orders(params), 'infinite'],
    enabled,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api.get<ListResponse<Order>>(`/orders${buildQuery({ ...params, cursor: pageParam })}`),
    getNextPageParam: (lastPage) =>
      lastPage.pagination.hasNextPage ? (lastPage.pagination.nextCursor ?? undefined) : undefined,
  })
}

export function useOrdersIds(params: QueryParams = {}, enabled = false) {
  return useQuery({
    queryKey: [...queryKeys.orders(params), 'ids'],
    enabled,
    queryFn: () => api.get<{ ids: string[] }>(`/orders/ids${buildQuery(params)}`),
  })
}

export function useOrder(id: string | null) {
  return useQuery({
    queryKey: queryKeys.order(id ?? ''),
    enabled: Boolean(id),
    queryFn: () => api.get<Order>(`/orders/${id}`),
  })
}

export function useCustomers(params: QueryParams = {}, enabled = true) {
  return useQuery({
    queryKey: queryKeys.customers(params),
    enabled,
    queryFn: () => api.get<ListResponse<Customer>>(`/customers${buildQuery(params)}`),
  })
}

export function useCustomersInfinite(params: QueryParams = {}, enabled = true) {
  return useInfiniteQuery({
    queryKey: [...queryKeys.customers(params), 'infinite'],
    enabled,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api.get<ListResponse<Customer>>(`/customers${buildQuery({ ...params, cursor: pageParam })}`),
    getNextPageParam: (lastPage) =>
      lastPage.pagination.hasNextPage ? (lastPage.pagination.nextCursor ?? undefined) : undefined,
  })
}

export function useProducts(params: QueryParams = {}, enabled = true) {
  return useQuery({
    queryKey: queryKeys.products(params),
    enabled,
    queryFn: () => api.get<ListResponse<Product>>(`/products${buildQuery(params)}`),
  })
}

export function useProductsInfinite(params: QueryParams = {}, enabled = true) {
  return useInfiniteQuery({
    queryKey: [...queryKeys.products(params), 'infinite'],
    enabled,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api.get<ListResponse<Product>>(`/products${buildQuery({ ...params, cursor: pageParam })}`),
    getNextPageParam: (lastPage) =>
      lastPage.pagination.hasNextPage ? (lastPage.pagination.nextCursor ?? undefined) : undefined,
  })
}

export function useEscalations(params: QueryParams = {}) {
  return useQuery({
    queryKey: queryKeys.escalations(params),
    queryFn: () => api.get<ListResponse<Escalation>>(`/escalations${buildQuery(params)}`),
  })
}

export function useEscalationsInfinite(params: QueryParams = {}) {
  return useInfiniteQuery({
    queryKey: [...queryKeys.escalations(params), 'infinite'],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api.get<ListResponse<Escalation>>(`/escalations${buildQuery({ ...params, cursor: pageParam })}`),
    getNextPageParam: (lastPage) =>
      lastPage.pagination.hasNextPage ? (lastPage.pagination.nextCursor ?? undefined) : undefined,
  })
}

export function useNotificationsList(unreadOnly = false) {
  return useQuery({
    queryKey: queryKeys.notifications(unreadOnly),
    queryFn: () =>
      api.get<{ data: NotificationItem[]; unreadCount: number; pagination?: { hasMore: boolean; nextOffset: number | null } }>(
        `/whatsapp/notifications${buildQuery({ unread: unreadOnly, limit: 20 })}`,
      ),
  })
}

export interface NotificationsPage {
  data: NotificationItem[]
  unreadCount: number
  pagination: { hasMore: boolean; nextOffset: number | null }
}

export function useNotificationsInfinite(unreadOnly = false) {
  return useInfiniteQuery({
    queryKey: [...queryKeys.notifications(unreadOnly), 'infinite'],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      api.get<NotificationsPage>(
        `/whatsapp/notifications${buildQuery({ unread: unreadOnly, limit: 20, offset: pageParam })}`,
      ),
    getNextPageParam: (lastPage) =>
      lastPage.pagination?.hasMore ? (lastPage.pagination.nextOffset ?? undefined) : undefined,
  })
}

export function useBillingSummary() {
  return useQuery({
    queryKey: queryKeys.billingSummary(),
    queryFn: () => api.get<BillingSummary>('/billing/summary'),
    refetchInterval: 30000,
  })
}

export function useCreateBillingCheckout() {
  return useMutation({
    mutationFn: (plan: string) =>
      api.post<{ checkoutUrl: string }>('/billing/checkout', { plan }),
  })
}

export function useCancelBillingSubscription() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.post<BillingSummary>('/billing/cancel', {}),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.billingSummary() })
      void client.invalidateQueries({ queryKey: queryKeys.onboardingStatus() })
    },
  })
}

export function useReactivateBillingSubscription() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.post<BillingSummary>('/billing/reactivate', {}),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.billingSummary() })
      void client.invalidateQueries({ queryKey: queryKeys.onboardingStatus() })
    },
  })
}

export function useConversationsInfinite(params: QueryParams = {}) {
  return useInfiniteQuery({
    queryKey: [...queryKeys.conversations(params), 'infinite'],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api.get<ListResponse<ConversationSummary>>(
        `/conversations${buildQuery({ ...params, cursor: pageParam })}`,
      ),
    getNextPageParam: (lastPage) =>
      lastPage.pagination.hasNextPage ? (lastPage.pagination.nextCursor ?? undefined) : undefined,
    refetchInterval: 5000,
  })
}

export function useConversationMessages(id: string | null) {
  return useQuery({
    queryKey: queryKeys.conversationMessages(id ?? ''),
    enabled: Boolean(id),
    queryFn: () => api.get<ConversationDetail>(`/conversations/${id}/messages`),
    refetchInterval: 5000,
  })
}

export function useTakeOverConversation() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.post(`/conversations/${id}/takeover`, {}),
    onSuccess: (_data, id) => {
      void client.invalidateQueries({ queryKey: ['conversations'] })
      void client.invalidateQueries({ queryKey: queryKeys.conversationMessages(id) })
    },
  })
}

export function useHandBackConversation() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.post(`/conversations/${id}/handback`, {}),
    onSuccess: (_data, id) => {
      void client.invalidateQueries({ queryKey: ['conversations'] })
      void client.invalidateQueries({ queryKey: queryKeys.conversationMessages(id) })
      void client.invalidateQueries({ queryKey: ['escalations'] })
      void client.invalidateQueries({ queryKey: ['dashboard'] })
    },
  })
}

export function useSendConversationMessage() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ conversationId, text }: { conversationId: string; text: string }) =>
      api.post<{ message: InboxMessage }>(`/conversations/${conversationId}/messages`, { text }),
    onSuccess: (_data, variables) => {
      void client.invalidateQueries({ queryKey: ['conversations'] })
      void client.invalidateQueries({
        queryKey: queryKeys.conversationMessages(variables.conversationId),
      })
    },
  })
}

export function useSendConversationImage() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({
      conversationId,
      file,
      caption,
    }: {
      conversationId: string
      file: File
      caption: string
    }) =>
      api.upload<{ message: InboxMessage }>(
        `/conversations/${conversationId}/messages/image`,
        file,
        caption ? { 'X-Caption': encodeURIComponent(caption) } : {},
      ),
    onSuccess: (_data, variables) => {
      void client.invalidateQueries({ queryKey: ['conversations'] })
      void client.invalidateQueries({
        queryKey: queryKeys.conversationMessages(variables.conversationId),
      })
    },
  })
}

export function useQuickReplies(enabled = true) {
  return useQuery({
    queryKey: queryKeys.quickReplies(),
    enabled,
    queryFn: () => api.get<QuickReply[]>('/conversations/quick-replies'),
  })
}

export function useCreateQuickReply() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (text: string) => api.post<QuickReply>('/conversations/quick-replies', { text }),
    onSuccess: () => void client.invalidateQueries({ queryKey: queryKeys.quickReplies() }),
  })
}

export function useUpdateQuickReply() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, text }: { id: string; text: string }) =>
      api.patch<QuickReply>(`/conversations/quick-replies/${id}`, { text }),
    onSuccess: () => void client.invalidateQueries({ queryKey: queryKeys.quickReplies() }),
  })
}

export function useDeleteQuickReply() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.delete(`/conversations/quick-replies/${id}`),
    onSuccess: () => void client.invalidateQueries({ queryKey: queryKeys.quickReplies() }),
  })
}

export function useRetryConversationMessage() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({
      conversationId,
      messageId,
    }: {
      conversationId: string
      messageId: string
    }) => api.post<{ message: InboxMessage }>(`/conversations/${conversationId}/messages/${messageId}/retry`, {}),
    onSuccess: (_data, variables) => {
      void client.invalidateQueries({ queryKey: ['conversations'] })
      void client.invalidateQueries({
        queryKey: queryKeys.conversationMessages(variables.conversationId),
      })
    },
  })
}

export function useMarkConversationRead() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.post(`/conversations/${id}/read`, {}),
    onSuccess: (_data, id) => {
      void client.invalidateQueries({ queryKey: ['conversations'] })
      void client.invalidateQueries({ queryKey: queryKeys.conversationMessages(id) })
    },
  })
}

export function useMarkConversationUnread() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.post(`/conversations/${id}/unread`, {}),
    onSuccess: (_data, id) => {
      void client.invalidateQueries({ queryKey: ['conversations'] })
      void client.invalidateQueries({ queryKey: queryKeys.conversationMessages(id) })
    },
  })
}

export function useAgentConfig() {
  return useQuery({
    queryKey: queryKeys.agentConfig(),
    queryFn: () => api.get<AgentConfig>('/agent-config'),
  })
}

export function useStoreStatus() {
  return useQuery({
    queryKey: queryKeys.storeStatus(),
    queryFn: () => api.get<StoreStatus>('/store-connection/status'),
  })
}

export function useWhatsAppStatus() {
  return useQuery({
    queryKey: queryKeys.whatsappStatus(),
    queryFn: () => api.get<WhatsAppSessionStatus>('/whatsapp/session/status'),
  })
}

export function useOnboardingStatus() {
  return useQuery({
    queryKey: queryKeys.onboardingStatus(),
    queryFn: () => api.get<OnboardingStatus>('/onboarding/status'),
  })
}

export function useDeliveryStatus() {
  return useQuery({
    queryKey: queryKeys.deliveryStatus(),
    queryFn: () => api.get<DeliveryStatus>('/delivery/status'),
  })
}

export function useDeliveryProviders(enabled = true) {
  return useQuery({
    queryKey: queryKeys.deliveryProviders(),
    enabled,
    queryFn: () => api.get<DeliveryProviderInfo[]>('/delivery/providers'),
  })
}

export function useBulkOrderStatus() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: { orderIds: string[]; status: string }) =>
      api.patch<BulkMutationResult>('/orders/bulk-status', body),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['orders'] })
      void client.invalidateQueries({ queryKey: ['order'] })
      void client.invalidateQueries({ queryKey: ['dashboard'] })
    },
  })
}

export function useBulkOrderHold() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: { orderIds: string[]; hold: boolean }) =>
      api.patch<BulkMutationResult>('/orders/bulk-hold', body),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['orders'] })
      void client.invalidateQueries({ queryKey: ['order'] })
      void client.invalidateQueries({ queryKey: ['dashboard'] })
    },
  })
}

export function useBulkOrderTracking() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: { orderIds: string[]; trackingNumber: string; deliveryProvider: string }) =>
      api.patch<BulkMutationResult>('/orders/bulk-tracking', body),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['orders'] })
      void client.invalidateQueries({ queryKey: ['order'] })
      void client.invalidateQueries({ queryKey: ['dashboard'] })
    },
  })
}

export function useShipOrder() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ orderId, provider, weight }: { orderId: string; provider: string; weight: number }) =>
      api.post<unknown>(`/delivery/ship-order/${orderId}`, { provider, weight }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['orders'] })
      void client.invalidateQueries({ queryKey: ['order'] })
      void client.invalidateQueries({ queryKey: ['dashboard'] })
    },
  })
}

export function useBulkProductAgent() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: { productIds: string[]; agentEnabled: boolean }) =>
      api.patch<{ count: number }>('/products/bulk-agent', body),
    onSuccess: () => void client.invalidateQueries({ queryKey: ['products'] }),
  })
}

export function useBulkCustomerBlock() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: { customerIds: string[]; blocked: boolean }) =>
      api.patch<{ count: number }>('/customers/bulk-block', body),
    onSuccess: () => void client.invalidateQueries({ queryKey: ['customers'] }),
  })
}

export function useResolveEscalation() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.post(`/escalations/${id}/resolve`, {}),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['escalations'] })
      void client.invalidateQueries({ queryKey: ['dashboard'] })
    },
  })
}

export function useResolveAllEscalations() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.post('/escalations/resolve-all', {}),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['escalations'] })
      void client.invalidateQueries({ queryKey: ['dashboard'] })
    },
  })
}

export function useResolveSelectedEscalations() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (ids: string[]) => {
      const results = await Promise.allSettled(
        ids.map((id) => api.post(`/escalations/${id}/resolve`, {})),
      )
      const resolved = results.filter((result) => result.status === 'fulfilled').length
      return { resolved, failed: ids.length - resolved }
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['escalations'] })
      void client.invalidateQueries({ queryKey: ['dashboard'] })
    },
  })
}

export function useSaveAgentConfig() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: AgentConfig) => api.put<AgentConfig>('/agent-config', body),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.agentConfig() })
      void client.invalidateQueries({ queryKey: queryKeys.onboardingStatus() })
    },
  })
}

export function useMarkNotificationRead() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.post(`/whatsapp/notifications/${id}/read`, {}),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['notifications'] })
    },
  })
}

export function useMarkAllNotificationsRead() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.post('/whatsapp/notifications/read-all', {}),
    onSuccess: () => void client.invalidateQueries({ queryKey: ['notifications'] }),
  })
}
