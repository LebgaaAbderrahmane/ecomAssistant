import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider, useAuth } from '../src/lib/auth.js'
import { NotificationProvider, useNotifications } from '../src/lib/notifications.js'
import { queryClient } from '../src/lib/queryClient.js'

const apiMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }))
vi.mock('../src/lib/api.js', () => ({ api: apiMock }))

const me = { id: 'mer-1', email: 'a@example.test', name: 'Shop A', shopName: 'Shop A' }

function Probe() {
  const { user, logout } = useAuth()
  const { notifications, unreadCount } = useNotifications()
  return (
    <>
      <p>user: {user?.name ?? 'none'}</p>
      <p>unread: {unreadCount}</p>
      {notifications.map((n) => (
        <p key={n.id}>{n.title}</p>
      ))}
      <button onClick={logout}>Log out</button>
    </>
  )
}

const renderSession = () =>
  render(
    <AuthProvider>
      <NotificationProvider>
        <Probe />
      </NotificationProvider>
    </AuthProvider>,
  )

const answer = (meAnswer: () => Promise<unknown>) =>
  apiMock.get.mockImplementation((path: string) =>
    path === '/auth/me'
      ? meAnswer()
      : Promise.resolve({ data: [{ id: 'n-1', title: 'Order of shop A' }], unreadCount: 1 }),
  )

beforeEach(() => {
  vi.stubGlobal('EventSource', class { close() {} })
  localStorage.setItem('user', JSON.stringify(me))
  queryClient.clear()
  queryClient.setQueryData(['orders'], ['order of shop A'])
  apiMock.post.mockReset().mockResolvedValue({})
  answer(() => Promise.resolve(me))
})

describe('end of a session', () => {
  for (const [name, end] of [
    ['logout', () => fireEvent.click(screen.getByRole('button', { name: 'Log out' }))],
    ['an expired session', () => act(() => void window.dispatchEvent(new CustomEvent('auth:expired')))],
  ] as const) {
    it(`${name} clears the saved data and the notifications`, async () => {
      renderSession()
      expect(await screen.findByText('Order of shop A')).toBeInTheDocument()

      end()

      expect(screen.getByText('user: none')).toBeInTheDocument()
      expect(queryClient.getQueryData(['orders'])).toBeUndefined()
      expect(screen.queryByText('Order of shop A')).not.toBeInTheDocument()
      expect(screen.getByText('unread: 0')).toBeInTheDocument()
      expect(localStorage.getItem('user')).toBeNull()
    })
  }

  it('a session refused by the server at start clears the saved data', async () => {
    answer(() => Promise.reject({ status: 401, message: 'Unauthorized' }))
    renderSession()
    await waitFor(() => expect(screen.getByText('user: none')).toBeInTheDocument())
    expect(queryClient.getQueryData(['orders'])).toBeUndefined()
  })
})
