import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../src/i18n/index.js'
import { DashboardHome } from '../src/pages/dashboard/DashboardHome.js'
import { CommandPalette } from '../src/components/layout/CommandPalette.js'
import { TooltipProvider } from '../src/components/primitives/index.js'
import type { DashboardSummary, Order, OrderLine } from '../src/api/types.js'

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(async () => ({})),
  put: vi.fn(async () => ({})),
  patch: vi.fn(async () => ({})),
  delete: vi.fn(async () => ({})),
}))

const authMock = vi.hoisted(() => ({
  user: { id: 'merchant-1', name: 'Demo Shop', shopName: 'Demo Shop', email: 'demo@example.test' },
  isAuthenticated: true,
  isCheckingAuth: false,
  isLoading: false,
}))

vi.mock('../src/lib/api.js', () => ({ api: apiMock }))
vi.mock('../src/lib/auth.js', () => ({ useAuth: () => authMock }))

function makeLine(overrides: Partial<OrderLine> = {}): OrderLine {
  return {
    id: 'line-1',
    orderId: 'order-1',
    productId: 'prod-1',
    productName: 'Watch',
    variantId: null,
    optionLabel: '',
    quantity: 1,
    unitPrice: 4000,
    position: 0,
    ...overrides,
  }
}

function makeOrder(overrides: Partial<Order> = {}): Order {
  const id = overrides.id ?? 'order-1'
  return {
    id,
    platformOrderId: 'ORD-101',
    customerName: 'Amina Benali',
    customerPhone: '+213555000001',
    customer: { id: 'cus-1', name: 'Amina Benali', phone: '+213555000001' },
    wilaya: 'Alger',
    commune: 'Bab Ezzouar',
    address: '12 rue des Tests',
    items: [makeLine({ orderId: id })],
    totalAmount: 4400,
    currency: 'DZD',
    deliveryCost: 400,
    status: 'PENDING',
    trackingNumber: null,
    deliveryProvider: null,
    noAnswerAt: null,
    conversation: { takenOverByHuman: false },
    createdAt: '2026-12-18T09:00:00.000Z',
    updatedAt: '2026-12-18T09:00:00.000Z',
    ...overrides,
  }
}

const sampleOrders: Order[] = [
  makeOrder({
    id: 'ord-multi',
    platformOrderId: 'ORD-MULTI',
    customerName: 'Amina Benali',
    items: [
      makeLine({
        id: 'l-1',
        orderId: 'ord-multi',
        productName: 'Shoes',
        optionLabel: '42 / Black',
        quantity: 2,
        unitPrice: 4500,
        position: 0,
      }),
      makeLine({
        id: 'l-2',
        orderId: 'ord-multi',
        productName: 'Shirt',
        optionLabel: 'L',
        quantity: 1,
        unitPrice: 3000,
        position: 1,
      }),
    ],
    totalAmount: 12400,
  }),
  makeOrder({
    id: 'ord-qty',
    platformOrderId: 'ORD-QTY',
    customerName: 'Karim Saadi',
    items: [
      makeLine({
        id: 'l-3',
        orderId: 'ord-qty',
        productName: 'Jacket',
        optionLabel: '',
        quantity: 2,
        unitPrice: 6000,
        position: 0,
      }),
    ],
    totalAmount: 12400,
  }),
  makeOrder({
    id: 'ord-single',
    platformOrderId: 'ORD-SINGLE',
    customerName: 'Nadia Ali',
    items: [
      makeLine({
        id: 'l-4',
        orderId: 'ord-single',
        productName: 'Watch',
        optionLabel: '',
        quantity: 1,
        unitPrice: 4000,
        position: 0,
      }),
    ],
    totalAmount: 4400,
  }),
]

beforeEach(async () => {
  await i18n.changeLanguage('en')
  apiMock.get.mockReset()
})

describe('DashboardHome recent orders', () => {
  it('shows first product +N for multi-line orders and ×N for single multi-piece orders', async () => {
    const summary: DashboardSummary = {
      attention: [],
      pulse: {
        confirmedToday: 2,
        waitingOnCustomer: 1,
        escalations: 0,
        medianResponseSeconds: 30,
      },
      charts: {
        orderTrend: [],
        statusBreakdown: [],
      },
      recentOrders: sampleOrders,
    }

    apiMock.get.mockImplementation(async (path: string) => {
      if (path === '/dashboard/summary') return summary
      if (path === '/agent-config') return { isActive: true }
      if (path === '/whatsapp/session/status') return { status: 'connected', phoneNumber: '+213555000000' }
      return {}
    })

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <MemoryRouter initialEntries={['/dashboard']}>
            <DashboardHome />
          </MemoryRouter>
        </TooltipProvider>
      </QueryClientProvider>,
    )

    const table = await screen.findByRole('table', { name: 'Your last 8 orders' })
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(3)

    const multi = within(rows[0]).getByTitle('Shoes (42 / Black) ×2, Shirt (L) ×1')
    expect(multi).toHaveTextContent('Shoes')
    expect(multi).toHaveTextContent('+1')
    expect(multi.textContent).not.toContain('×3')

    const qty = within(rows[1]).getByTitle('Jacket ×2')
    expect(qty).toHaveTextContent('Jacket')
    expect(qty).toHaveTextContent('×2')

    const single = within(rows[2]).getByTitle('Watch ×1')
    expect(single).toHaveTextContent('Watch')
    expect(single.textContent).not.toContain('×1')
  })
})

describe('CommandPalette order search results', () => {
  it('shows first product +N for multi-line orders and ×N for single multi-piece orders', async () => {
    apiMock.get.mockImplementation(async (path: string) => {
      if (path.startsWith('/orders?')) return { data: sampleOrders }
      if (path.startsWith('/customers?')) return { data: [] }
      if (path.startsWith('/products?')) return { data: [] }
      return { data: [] }
    })

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/dashboard']}>
          <CommandPalette open onOpenChange={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const input = await screen.findByRole('searchbox')
    fireEvent.change(input, { target: { value: 'Shoes' } })

    const multiSub = await screen.findByTitle('Shoes (42 / Black) ×2, Shirt (L) ×1')
    expect(multiSub).toHaveTextContent('Shoes')
    expect(multiSub).toHaveTextContent('+1')
    expect(multiSub.textContent).not.toContain('×3')

    await waitFor(() => {
      const qtySub = screen.getByTitle('Jacket ×2')
      expect(qtySub).toHaveTextContent('Jacket')
      expect(qtySub).toHaveTextContent('×2')
      const singleSub = screen.getByTitle('Watch ×1')
      expect(singleSub).toHaveTextContent('Watch')
      expect(singleSub.textContent).not.toContain('×1')
    })
  })
})
