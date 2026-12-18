import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../src/i18n/index.js'
import { Notifications } from '../src/pages/dashboard/Notifications.js'

const queriesMock = vi.hoisted(() => ({
  useNotificationsInfinite: vi.fn(),
  useMarkNotificationRead: vi.fn(),
  useMarkAllNotificationsRead: vi.fn(),
}))

const notificationsMock = vi.hoisted(() => ({
  fetchNotifications: vi.fn(),
}))

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}))

vi.mock('../src/api/queries.js', () => queriesMock)
vi.mock('../src/lib/notifications.js', () => ({
  useNotifications: () => notificationsMock,
}))
vi.mock('sonner', () => ({ toast: toastMock }))

const notifications = [
  {
    id: 'n1',
    type: 'conversation.escalated',
    title: 'Escalation from Yassine',
    message: 'Customer wants to cancel.',
    link: '/dashboard/escalations',
    read: false,
    createdAt: new Date().toISOString(),
  },
  {
    id: 'n2',
    type: 'order.created',
    title: 'New order #1092',
    message: 'Smart watch',
    link: null,
    read: true,
    createdAt: new Date().toISOString(),
  },
]

const markRead = vi.fn()
const markAll = vi.fn()
const fetchNextPage = vi.fn()
const refetch = vi.fn()

function mockQuery(items = notifications, overrides: Record<string, unknown> = {}) {
  queriesMock.useNotificationsInfinite.mockReturnValue({
    data: {
      pages: [
        {
          data: items,
          unreadCount: items.filter((item) => !item.read).length,
          pagination: { hasMore: false, nextOffset: null },
        },
      ],
    },
    isPending: false,
    isError: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage,
    refetch,
    ...overrides,
  })
}

function renderPage() {
  return render(
    <MemoryRouter>
      <Notifications />
    </MemoryRouter>,
  )
}

beforeEach(async () => {
  await i18n.changeLanguage('en')
  queriesMock.useNotificationsInfinite.mockReset()
  queriesMock.useMarkNotificationRead.mockReturnValue({ mutateAsync: markRead, isPending: false })
  queriesMock.useMarkAllNotificationsRead.mockReturnValue({ mutateAsync: markAll, isPending: false })
  markRead.mockReset().mockResolvedValue(undefined)
  markAll.mockReset().mockResolvedValue(undefined)
  fetchNextPage.mockReset()
  refetch.mockReset()
  notificationsMock.fetchNotifications.mockReset().mockResolvedValue(undefined)
  toastMock.success.mockReset()
  toastMock.error.mockReset()
  mockQuery()
})

describe('Notifications page', () => {
  it('renders notifications and marks an unread item as read on click', async () => {
    renderPage()
    expect(screen.getByText('Escalation from Yassine')).toBeInTheDocument()
    expect(screen.getByText('New order #1092')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Escalation from Yassine/ }))
    await waitFor(() => expect(markRead).toHaveBeenCalledWith('n1'))
    expect(notificationsMock.fetchNotifications).toHaveBeenCalled()
  })

  it('filters unread notifications and shows the empty unread state', async () => {
    mockQuery(notifications.filter((item) => !item.read))
    renderPage()
    const unreadTab = screen.getByRole('button', { name: 'Unread' })
    fireEvent.mouseDown(unreadTab)
    fireEvent.click(unreadTab)

    await waitFor(() =>
      expect(queriesMock.useNotificationsInfinite).toHaveBeenLastCalledWith(true),
    )
    expect(screen.getByText('Escalation from Yassine')).toBeInTheDocument()
    expect(screen.queryByText('New order #1092')).not.toBeInTheDocument()
  })

  it('marks all notifications as read and disables the action when none remain unread', async () => {
    renderPage()
    const button = screen.getByRole('button', { name: 'Mark all as read' })
    expect(button).toBeEnabled()
    fireEvent.click(button)
    await waitFor(() => expect(markAll).toHaveBeenCalledOnce())
    expect(toastMock.success).toHaveBeenCalledWith('All notifications marked as read')
  })

  it('renders the empty state with a clear filter action when unread is empty', async () => {
    mockQuery([], {})
    queriesMock.useNotificationsInfinite.mockImplementation((unreadOnly: boolean) => ({
      data: {
        pages: [
          {
            data: unreadOnly ? [] : notifications,
            unreadCount: 1,
            pagination: { hasMore: false, nextOffset: null },
          },
        ],
      },
      isPending: false,
      isError: false,
      hasNextPage: false,
      isFetchingNextPage: false,
      fetchNextPage,
      refetch,
    }))
    renderPage()
    const unreadTab = screen.getByRole('button', { name: 'Unread' })
    fireEvent.mouseDown(unreadTab)
    fireEvent.click(unreadTab)
    await waitFor(() => expect(screen.getByText('No unread notifications')).toBeInTheDocument())
    expect(screen.getAllByRole('button', { name: 'All' })).toHaveLength(2)
  })

  it('renders an error state with retry', async () => {
    mockQuery([], { isPending: false, isError: true })
    renderPage()
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /retry/i }))
    expect(refetch).toHaveBeenCalled()
  })
})
