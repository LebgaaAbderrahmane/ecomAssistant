import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from '../src/i18n/index.js'
import { StoreSettings } from '../src/pages/dashboard/settings/StoreSettings.js'
import { useStorePreferences } from '../src/pages/dashboard/settings/useStorePreferences.js'

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
}))

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}))

vi.mock('../src/lib/api.js', () => ({ api: apiMock }))
vi.mock('sonner', () => ({ toast: toastMock }))

let connected = true
let webhooks = [
  { id: 1, topic: 'orders/create', address: 'https://app.test/orders' },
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
  webhooks = [{ id: 1, topic: 'orders/create', address: 'https://app.test/orders' }]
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
    if (path === '/store-connection/shopify/store-settings') {
      return { currency: 'DZD', defaultOrderStatus: 'PENDING' }
    }
    throw new Error(`Unexpected GET ${path}`)
  })
  apiMock.post.mockReset().mockImplementation(async (path: string) => {
    if (path === '/store-connection/shopify/disconnect') connected = false
    if (path === '/store-connection/shopify/re-register-webhooks') {
      webhooks = [
        { id: 1, topic: 'orders/create', address: 'https://app.test/orders' },
        { id: 2, topic: 'products/create', address: 'https://app.test/products' },
        { id: 3, topic: 'products/update', address: 'https://app.test/products' },
        { id: 4, topic: 'products/delete', address: 'https://app.test/products' },
      ]
    }
    return { success: true }
  })
  apiMock.patch.mockReset().mockResolvedValue({ success: true })
  toastMock.success.mockReset()
  toastMock.error.mockReset()
})

describe('StoreSettings', () => {
  it('renders connected store data, confirms disconnect and returns to connect card', async () => {
    renderStore()
    await screen.findByText('Connection info')
    expect((await screen.findAllByText('Demo Shop')).length).toBeGreaterThan(0)
    expect(await screen.findByText('shop@example.test')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    expect(screen.getByText('No changes')).toBeInTheDocument()
    expect(screen.getByText(/Product webhooks are not registered/)).toBeInTheDocument()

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
})

function PreferencesHarness() {
  const prefs = useStorePreferences(true)
  return (
    <div>
      <span data-testid="status">{prefs.status}</span>
      <span data-testid="dirty">{String(prefs.dirty)}</span>
      <button type="button" onClick={() => prefs.setStatus('CONFIRMED')}>
        set-confirmed
      </button>
      <button type="button" onClick={prefs.reset}>
        reset
      </button>
      <button type="button" onClick={() => void prefs.save()} disabled={!prefs.dirty}>
        save
      </button>
      <span data-testid="loading">{String(prefs.loading)}</span>
      <span data-testid="error">{String(prefs.error)}</span>
    </div>
  )
}

describe('useStorePreferences', () => {
  it('loads, tracks dirty state, saves only the default order status and resets', async () => {
    apiMock.get.mockReset().mockResolvedValue({ currency: 'DZD', defaultOrderStatus: 'PENDING' })
    apiMock.patch.mockReset().mockResolvedValue({ success: true })
    render(<PreferencesHarness />)
    await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('false'))
    expect(screen.getByTestId('status')).toHaveTextContent('PENDING')
    expect(screen.getByTestId('dirty')).toHaveTextContent('false')
    expect(screen.getByRole('button', { name: 'save' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'set-confirmed' }))
    expect(screen.getByTestId('dirty')).toHaveTextContent('true')
    fireEvent.click(screen.getByRole('button', { name: 'reset' }))
    expect(screen.getByTestId('status')).toHaveTextContent('PENDING')

    fireEvent.click(screen.getByRole('button', { name: 'set-confirmed' }))
    fireEvent.click(screen.getByRole('button', { name: 'save' }))
    await waitFor(() => expect(apiMock.patch).toHaveBeenCalledOnce())
    expect(apiMock.patch).toHaveBeenCalledWith('/store-connection/shopify/store-settings', {
      defaultOrderStatus: 'CONFIRMED',
    })
    expect(toastMock.success).toHaveBeenCalledWith('Settings saved')
    await waitFor(() => expect(screen.getByTestId('dirty')).toHaveTextContent('false'))
  })
})
