import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../src/i18n/index.js'
import { Orders } from '../src/pages/dashboard/Orders.js'
import type { Order, OrderLine } from '../src/api/types.js'

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(async () => ({})),
  put: vi.fn(async () => ({})),
  patch: vi.fn(async () => ({})),
  delete: vi.fn(async () => ({})),
}))

vi.mock('../src/lib/api.js', () => ({ api: apiMock }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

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

function renderOrders(initialEntry = '/dashboard/orders') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Orders />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(async () => {
  await i18n.changeLanguage('en')
  apiMock.get.mockReset()
})

describe('Orders page and OrderDrawer order lines', () => {
  it('shows first product with +N for extra lines, ×N for single multi-piece line, and full tooltip', async () => {
    const orders: Order[] = [
      makeOrder({
        id: 'ord-multi',
        platformOrderId: 'ORD-MULTI',
        createdAt: '2026-12-18T11:00:00.000Z',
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
        createdAt: '2026-12-18T10:00:00.000Z',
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
        createdAt: '2026-12-18T09:00:00.000Z',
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

    apiMock.get.mockImplementation(async (path: string) => {
      if (path.startsWith('/orders?')) {
        return { data: orders, pagination: { total: orders.length, hasNextPage: false, nextCursor: null } }
      }
      const match = path.match(/^\/orders\/([^/]+)$/)
      if (match) return orders.find((o) => o.id === match[1])
      return {}
    })

    renderOrders()

    const table = await screen.findByRole('table')
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(3)

    // Multi-line order: shows "Shoes" + "+1" (extra lines, NOT total pieces ×3) and full tooltip
    const multiSummary = within(rows[0]).getByTitle('Shoes (42 / Black) ×2, Shirt (L) ×1')
    expect(multiSummary).toHaveTextContent('Shoes')
    expect(multiSummary).toHaveTextContent('+1')
    expect(multiSummary.textContent).not.toContain('×3')
    expect(multiSummary.textContent).not.toContain('×2')

    // Single line with quantity 2: shows "Jacket" + "×2"
    const qtySummary = within(rows[1]).getByTitle('Jacket ×2')
    expect(qtySummary).toHaveTextContent('Jacket')
    expect(qtySummary).toHaveTextContent('×2')

    // Single line with quantity 1: shows "Watch" without "×1"
    const singleSummary = within(rows[2]).getByTitle('Watch ×1')
    expect(singleSummary).toHaveTextContent('Watch')
    expect(singleSummary.textContent).not.toContain('×1')
  })

  it('sorts orders by product line and passes product search to the API', async () => {
    const orders: Order[] = [
      makeOrder({
        id: 'ord-z',
        platformOrderId: 'ORD-Z',
        items: [makeLine({ id: 'lz', orderId: 'ord-z', productName: 'Zebra Bag' })],
      }),
      makeOrder({
        id: 'ord-a',
        platformOrderId: 'ORD-A',
        items: [makeLine({ id: 'la', orderId: 'ord-a', productName: 'Alpha Shoes' })],
      }),
    ]

    apiMock.get.mockImplementation(async (path: string) => {
      if (path.startsWith('/orders?')) {
        const url = new URL(path, 'http://localhost')
        const search = (url.searchParams.get('search') ?? '').toLowerCase()
        const filtered = search
          ? orders.filter((order) =>
              order.items.some(
                (item) =>
                  item.productName.toLowerCase().includes(search) ||
                  item.optionLabel.toLowerCase().includes(search),
              ),
            )
          : orders
        return {
          data: filtered,
          pagination: { total: filtered.length, hasNextPage: false, nextCursor: null },
        }
      }
      return {}
    })

    renderOrders()
    const table = await screen.findByRole('table')

    // Sort ascending by Product
    fireEvent.click(screen.getByRole('button', { name: 'Product' }))
    await waitFor(() => {
      const rows = within(table).getAllByRole('row').slice(1)
      expect(rows[0]).toHaveTextContent('Alpha Shoes')
      expect(rows[1]).toHaveTextContent('Zebra Bag')
    })

    // Sort descending by Product
    fireEvent.click(screen.getByRole('button', { name: 'Product' }))
    await waitFor(() => {
      const rows = within(table).getAllByRole('row').slice(1)
      expect(rows[0]).toHaveTextContent('Zebra Bag')
      expect(rows[1]).toHaveTextContent('Alpha Shoes')
    })

    // Search by product name
    fireEvent.change(screen.getByLabelText('Search orders'), { target: { value: 'Alpha' } })
    await waitFor(() => {
      expect(apiMock.get).toHaveBeenCalledWith(expect.stringContaining('search=Alpha'))
    })
    await waitFor(() => {
      const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1)
      expect(rows).toHaveLength(1)
      expect(rows[0]).toHaveTextContent('Alpha Shoes')
    })
  })

  it('shows every order line in the drawer with name, optional option, quantity and unit price in the order currency', async () => {
    const order = makeOrder({
      id: 'ord-eur',
      platformOrderId: 'EUR-55',
      currency: 'EUR',
      deliveryCost: 10,
      totalAmount: 130,
      items: [
        makeLine({
          id: 'l-1',
          orderId: 'ord-eur',
          productName: 'Running Shoes',
          optionLabel: '42 / Black',
          quantity: 2,
          unitPrice: 45,
          position: 0,
        }),
        makeLine({
          id: 'l-2',
          orderId: 'ord-eur',
          productName: 'Plain Cap',
          optionLabel: '',
          quantity: 1,
          unitPrice: 30,
          position: 1,
        }),
      ],
    })

    apiMock.get.mockImplementation(async (path: string) => {
      if (path.startsWith('/orders?')) {
        return { data: [order], pagination: { total: 1, hasNextPage: false, nextCursor: null } }
      }
      if (path === '/orders/ord-eur') return order
      return {}
    })

    renderOrders('/dashboard/orders?order=ord-eur')

    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('Running Shoes')).toBeInTheDocument()
    const lines = within(dialog).getAllByRole('listitem')

    const shoesItem = within(dialog).getByText('Running Shoes').closest('li')!
    expect(within(shoesItem).getByText('42 / Black')).toBeInTheDocument()
    expect(within(shoesItem).getByText('×2')).toBeInTheDocument()
    expect(within(shoesItem).getByText(/45.*€|€.*45|EUR.*45|45.*EUR/)).toBeInTheDocument()

    const plainCapItem = within(dialog).getByText('Plain Cap').closest('li')!
    expect(within(plainCapItem).getByText('×1')).toBeInTheDocument()
    expect(within(plainCapItem).getByText(/30.*€|€.*30|EUR.*30|30.*EUR/)).toBeInTheDocument()

    // Delivery cost and total remain shown in the order's currency
    expect(within(dialog).getByText(/€10\.00|10.*€|EUR.*10/)).toBeInTheDocument()
    expect(within(dialog).getByText(/€130\.00|130.*€|EUR.*130/)).toBeInTheDocument()

    // Line with option has name + option; line without option has only its name
    expect(shoesItem.children[0].querySelectorAll('p')).toHaveLength(2)
    expect(plainCapItem.children[0].querySelectorAll('p')).toHaveLength(1)
    expect(lines.length).toBeGreaterThanOrEqual(2)
  })
})
