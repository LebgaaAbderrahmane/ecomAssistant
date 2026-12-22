import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import i18n from '../src/i18n/index.js'
import { Login } from '../src/pages/auth/Login.js'
import { AppLayout } from '../src/components/layout/AppLayout.js'
import { Orders } from '../src/pages/dashboard/Orders.js'
import type { Order } from '../src/api/types.js'

const authMock = vi.hoisted(() => ({
  user: { id: 'merchant-1', name: 'Demo Shop', shopName: 'Demo Shop', email: 'demo@example.test' },
  isAuthenticated: true,
  isCheckingAuth: false,
  isLoading: false,
  login: vi.fn(async () => {}),
  signup: vi.fn(async () => {}),
  verifyEmail: vi.fn(async () => {}),
  updateShopName: vi.fn(async () => {}),
  logout: vi.fn(),
}))

const notificationsMock = vi.hoisted(() => ({
  whatsappStatus: 'connected',
  whatsappConnected: true,
  whatsappPhoneNumber: '+213555000000',
  showDisconnectModal: false,
  dismissDisconnectModal: vi.fn(),
  suppressDisconnectModal: vi.fn(),
  notifications: [],
  unreadCount: 0,
  fetchNotifications: vi.fn(async () => {}),
  markAsRead: vi.fn(async () => {}),
  markAllAsRead: vi.fn(async () => {}),
}))

const sampleOrder: Order = {
  id: 'order-1',
  platformOrderId: 'DEMO-1001',
  customerName: 'Amina Benali',
  customerPhone: '+213555000001',
  customer: { id: 'customer-1', name: 'Amina Benali', phone: '+213555000001' },
  wilaya: 'Alger',
  commune: 'Bab Ezzouar',
  address: '12 rue des Tests',
  items: [
    {
      id: 'item-1',
      orderId: 'order-1',
      productId: 'product-1',
      productName: 'Montre Connectée',
      variantId: null,
      optionLabel: '',
      quantity: 1,
      unitPrice: 12500,
      position: 0,
    },
  ],
  totalAmount: 12900,
  currency: 'DZD',
  deliveryCost: 400,
  status: 'PENDING',
  trackingNumber: null,
  deliveryProvider: null,
  noAnswerAt: null,
  conversation: { takenOverByHuman: false },
  createdAt: '2026-12-18T09:00:00.000Z',
  updatedAt: '2026-12-18T09:00:00.000Z',
}

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(async () => ({})),
  put: vi.fn(async () => ({})),
  patch: vi.fn(async () => ({})),
  delete: vi.fn(async () => ({})),
}))

vi.mock('../src/lib/auth.js', () => ({ useAuth: () => authMock }))
vi.mock('../src/lib/notifications.js', () => ({
  useNotifications: () => notificationsMock,
}))
vi.mock('../src/lib/api.js', () => ({ api: apiMock }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

async function tabUntil(
  user: ReturnType<typeof userEvent.setup>,
  matches: () => boolean,
  maxTabs = 80,
) {
  for (let index = 0; index < maxTabs; index += 1) {
    if (matches()) return true
    await user.tab()
  }
  return matches()
}

beforeEach(async () => {
  document.title = 'EcomAssistant'
  await i18n.changeLanguage('en')
  authMock.login.mockReset().mockResolvedValue(undefined)
  apiMock.get.mockReset().mockImplementation(async (path: string) => {
    if (path.startsWith('/orders?')) {
      return {
        data: [sampleOrder],
        pagination: { total: 1, hasNextPage: false, nextCursor: null },
      }
    }
    if (path === '/orders/order-1') return sampleOrder
    return {}
  })
})

describe('keyboard smoke', () => {
  it('logs in with the keyboard from the login screen', async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/dashboard" element={<div>Dashboard reached</div>} />
          <Route path="/forgot-password" element={<div>Forgot password</div>} />
          <Route path="/signup" element={<div>Sign up</div>} />
          <Route path="*" element={<div>Other</div>} />
        </Routes>
      </MemoryRouter>,
    )
    await screen.findByRole('heading', { name: 'Login' })

    const email = screen.getByLabelText(/^Email/)
    expect(await tabUntil(user, () => document.activeElement === email)).toBe(true)
    await user.keyboard('demo@example.test')

    const password = screen.getByLabelText(/^Password/)
    await user.tab()
    expect(document.activeElement).toBe(password)
    await user.keyboard('secret1234')

    const submit = screen.getByRole('button', { name: 'Sign in' })
    expect(await tabUntil(user, () => document.activeElement === submit)).toBe(true)
    await user.keyboard('{Enter}')

    await waitFor(() =>
      expect(authMock.login).toHaveBeenCalledWith('demo@example.test', 'secret1234'),
    )
    expect(await screen.findByText('Dashboard reached')).toBeInTheDocument()
  })

  it('uses skip link, navigates to Orders and opens a row from the keyboard', async () => {
    const user = userEvent.setup()
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/dashboard']}>
          <Routes>
            <Route element={<AppLayout />}>
              <Route path="/dashboard" element={<div>Dashboard content</div>} />
              <Route path="/dashboard/orders" element={<Orders />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    await screen.findByText('Dashboard content')

    await user.tab()
    const skipLink = screen.getByRole('link', { name: 'Skip to content' })
    expect(document.activeElement).toBe(skipLink)
    expect(skipLink).toHaveAttribute('href', '#main-content')

    const ordersLink = screen.getByRole('link', { name: 'Orders' })
    expect(await tabUntil(user, () => document.activeElement === ordersLink)).toBe(true)
    await user.keyboard('{Enter}')

    expect((await screen.findAllByText(/DEMO-1001/)).length).toBeGreaterThan(0)
    const row = document.querySelector('tbody tr[tabindex="0"]') as HTMLTableRowElement | null
    expect(row).not.toBeNull()
    expect(await tabUntil(user, () => document.activeElement === row)).toBe(true)
    await user.keyboard('{Enter}')

    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('DEMO-1001')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })
})
