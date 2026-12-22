import type { ReactNode } from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import axe from 'axe-core'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import i18n from '../src/i18n/index.js'
import { Login } from '../src/pages/auth/Login.js'
import { Design } from '../src/pages/design/Design.js'
import { AppLayout } from '../src/components/layout/AppLayout.js'
import { Orders } from '../src/pages/dashboard/Orders.js'
import { SettingsLayout } from '../src/pages/dashboard/settings/SettingsLayout.js'
import { AgentSettings } from '../src/pages/dashboard/settings/AgentSettings.js'
import { Inbox } from '../src/pages/dashboard/inbox/Inbox.js'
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

function configureApi() {
  apiMock.get.mockImplementation(async (path: string) => {
    if (path.startsWith('/orders?')) {
      return {
        data: [sampleOrder],
        pagination: { total: 1, hasNextPage: false, nextCursor: null },
      }
    }
    if (path === '/orders/order-1') return sampleOrder
    if (path === '/agent-config') {
      return {
        isActive: true,
        defaultLanguage: 'auto',
        tone: 'friendly',
        followUpsEnabled: true,
        followUpDelays: [2, 24, 48],
        escalationThreshold: 3,
      }
    }
    if (path === '/whatsapp/session/status') {
      return { status: 'connected', phoneNumber: '+213555000000', hasSession: true }
    }
    if (path.startsWith('/conversations?')) {
      return {
        data: [],
        pagination: { total: 0, hasNextPage: false, nextCursor: null },
      }
    }
    return {}
  })
}

async function expectNoSeriousAxeViolations() {
  const results = await axe.run(document, {
    rules: {
      // jsdom has no layout/paint; token contrast is covered by contrast.test.ts and live axe audits.
      'color-contrast': { enabled: false },
    },
  })
  const blocking = results.violations
    .filter((violation) => violation.impact === 'critical' || violation.impact === 'serious')
    .map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      help: violation.help,
      targets: violation.nodes.map((node) => node.target.join(' ')),
    }))
  expect(blocking).toEqual([])
}

function renderAt(path: string, routes: ReactNode, withShell = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          {withShell ? (
            <Route element={<AppLayout />}>
              <Route path="*" element={routes} />
            </Route>
          ) : (
            <Route path="*" element={routes} />
          )}
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(async () => {
  document.title = 'EcomAssistant'
  await i18n.changeLanguage('en')
  configureApi()
})

describe('accessibility gate (axe)', () => {
  it('login screen has no critical or serious violations', async () => {
    renderAt('/login', <Login />, false)
    await screen.findByRole('heading', { name: 'Login' })
    await expectNoSeriousAxeViolations()
  })

  it('shows the sidebar shell inside AppLayout without violations', async () => {
    renderAt('/dashboard', <div>Dashboard content</div>)
    await screen.findByText('Dashboard content')
    expect(screen.getByRole('link', { name: 'Skip to content' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Billing' })).toHaveAttribute('href', '/dashboard/billing')
    expect(screen.getByRole('main')).toBeInTheDocument()
    await expectNoSeriousAxeViolations()
  })

  it('orders page has no critical or serious violations', async () => {
    renderAt('/dashboard/orders', <Orders />)
    expect((await screen.findAllByText(/DEMO-1001/)).length).toBeGreaterThan(0)
    await expectNoSeriousAxeViolations()
  })

  it('design page has no critical or serious violations', async () => {
    renderAt('/design', <Design />, false)
    await screen.findByText('Design system')
    await expectNoSeriousAxeViolations()
  })

  it('inbox page has no critical or serious violations', async () => {
    renderAt('/dashboard/inbox', <Inbox />)
    await screen.findByText('No conversations')
    await expectNoSeriousAxeViolations()
  })
})

describe('accessibility gate (settings route)', () => {
  it('renders settings layout and agent section without violations', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/dashboard/settings/agent']}>
          <Routes>
            <Route element={<AppLayout />}>
              <Route path="/dashboard/settings" element={<SettingsLayout />}>
                <Route path="agent" element={<AgentSettings />} />
              </Route>
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    await screen.findByLabelText('Shop name')
    await expectNoSeriousAxeViolations()
  })
})
