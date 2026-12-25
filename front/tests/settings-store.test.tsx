import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from '../src/i18n/index.js'
import { StoreSettings } from '../src/pages/dashboard/settings/StoreSettings.js'

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}))

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}))

vi.mock('../src/lib/api.js', () => ({ api: apiMock }))
vi.mock('sonner', () => ({ toast: toastMock }))

let connected = true
let webhooks = [
  { id: 1, topic: 'orders/create', address: 'https://app.test/orders', current: true },
]

function renderStore() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <StoreSettings />
    </QueryClientProvider>,
  )
}

beforeEach(async () => {
  await i18n.changeLanguage('en')
  connected = true
  webhooks = [{ id: 1, topic: 'orders/create', address: 'https://app.test/orders', current: true }]
  apiMock.get.mockReset().mockImplementation(async (path: string) => {
    if (path === '/store-connection/status') {
      return connected
        ? { connected: true, source: 'SHOPIFY', storeName: 'Demo Shop', storeUrl: 'demo-shop.myshopify.com' }
        : { connected: false }
    }
    if (path === '/store-connection/shopify/shop-info') {
      return {
        name: 'Demo Shop',
        email: 'shop@example.test',
        phone: '+213555000000',
        currency: 'DZD',
        timezone: 'Africa/Algiers',
        plan_name: 'Basic',
        domain: 'demo-shop.myshopify.com',
      }
    }
    if (path === '/store-connection/shopify/webhooks') return webhooks
    throw new Error(`Unexpected GET ${path}`)
  })
  apiMock.post.mockReset().mockImplementation(async (path: string) => {
    if (path === '/store-connection/shopify/disconnect') connected = false
    if (path === '/store-connection/shopify/re-register-webhooks') {
      webhooks = [
        { id: 1, topic: 'orders/create', address: 'https://app.test/orders', current: true },
        { id: 5, topic: 'orders/cancelled', address: 'https://app.test/orders', current: true },
        { id: 2, topic: 'products/create', address: 'https://app.test/products', current: true },
        { id: 3, topic: 'products/update', address: 'https://app.test/products', current: true },
        { id: 4, topic: 'products/delete', address: 'https://app.test/products', current: true },
      ]
    }
    return { success: true }
  })
  toastMock.success.mockReset()
  toastMock.error.mockReset()
})

describe('StoreSettings', () => {
  it('renders connected store data, confirms disconnect and returns to connect card', async () => {
    renderStore()
    await screen.findByText('Connection info')
    expect((await screen.findAllByText('Demo Shop')).length).toBeGreaterThan(0)
    expect(await screen.findByText('shop@example.test')).toBeInTheDocument()
    expect(screen.queryByText('Default order status')).not.toBeInTheDocument()
    expect(screen.getByText(/Some webhooks are not registered/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Re-register webhooks' }))
    await waitFor(() =>
      expect(apiMock.post).toHaveBeenCalledWith('/store-connection/shopify/re-register-webhooks', {}),
    )
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith('Webhooks re-registered successfully'))

    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Disconnect the store?')).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(apiMock.post).not.toHaveBeenCalledWith('/store-connection/shopify/disconnect', {})

    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
    const confirmDialog = await screen.findByRole('dialog')
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Disconnect' }))
    await waitFor(() =>
      expect(apiMock.post).toHaveBeenCalledWith('/store-connection/shopify/disconnect', {}),
    )
    await waitFor(() => expect(screen.getByText('Connect a Shopify store')).toBeInTheDocument())
    expect(toastMock.success).toHaveBeenCalledWith('Store disconnected')
  })

  it('validates the Shopify domain before connecting', async () => {
    connected = false
    renderStore()
    const title = await screen.findByText('Connect a Shopify store')
    expect(title).toBeInTheDocument()
    const input = screen.getByLabelText('Shopify store name')
    const connect = screen.getByRole('button', { name: 'Connect a store' })
    expect(connect).toBeDisabled()

    fireEvent.change(input, { target: { value: 'not a domain' } })
    fireEvent.blur(input)
    expect(screen.getByText(/Enter a valid Shopify domain/)).toBeInTheDocument()
    expect(connect).toBeDisabled()

    fireEvent.change(input, { target: { value: 'demo-shop' } })
    expect(screen.queryByText(/Enter a valid Shopify domain/)).not.toBeInTheDocument()
    expect(connect).toBeEnabled()
  })

  it('shows a webhook that points to an old address as missing', async () => {
    const topics = ['orders/create', 'orders/cancelled', 'products/create', 'products/update', 'products/delete']
    webhooks = topics.map((topic, id) => ({ id, topic, address: 'https://app.test/x', current: topic !== 'orders/create' }))
    renderStore()
    const row = (await screen.findByText('orders/create')).parentElement!
    expect(within(row).getByText('Missing')).toBeInTheDocument()
    expect(screen.getAllByText('Registered')).toHaveLength(4)
    expect(screen.getByText(/Some webhooks are not registered/)).toBeInTheDocument()
  })

  it('syncs the products again, and says when it failed', async () => {
    renderStore()
    const button = await screen.findByRole('button', { name: 'Sync products' })
    fireEvent.click(button)
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith('Products synced'))
    expect(apiMock.post).toHaveBeenCalledWith('/store-connection/shopify/sync-products', {})

    apiMock.post.mockRejectedValueOnce(new Error('down'))
    fireEvent.click(button)
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith('Could not sync the products. Try again.'))
  })

  it('writes the French webhook button correctly', async () => {
    await i18n.changeLanguage('fr')
    renderStore()
    expect(await screen.findByRole('button', { name: 'Réenregistrer les webhooks' })).toBeInTheDocument()
  })
})
