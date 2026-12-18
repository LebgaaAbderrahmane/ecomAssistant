import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from '../src/i18n/index.js'
import { DeliverySettings } from '../src/pages/dashboard/settings/DeliverySettings.js'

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

type Status = { connected: boolean; provider: string | null }

function renderDelivery() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <DeliverySettings />
    </QueryClientProvider>,
  )
}

beforeEach(async () => {
  await i18n.changeLanguage('en')
  apiMock.get.mockReset()
  apiMock.post.mockReset()
  toastMock.success.mockReset()
  toastMock.error.mockReset()
})

describe('DeliverySettings', () => {
  it('confirms disconnecting the connected provider and refreshes the cards', async () => {
    const state: Status = { connected: true, provider: 'yalidine' }
    apiMock.get.mockImplementation(async (path: string) => {
      if (path === '/delivery/status') return state
      throw new Error(`Unexpected GET ${path}`)
    })
    apiMock.post.mockImplementation(async (path: string) => {
      if (path === '/delivery/disconnect') state.connected = false
      return {}
    })

    renderDelivery()
    const yalidineCard = (await screen.findByText('Yalidine')).closest('.rounded-card') as HTMLElement
    const disconnect = within(yalidineCard).getByRole('button', { name: 'Disconnect' })

    fireEvent.click(disconnect)
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Disconnect Yalidine?')).toBeInTheDocument()
    expect(within(dialog).getByText(/won't be able to create shipments/)).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(apiMock.post).not.toHaveBeenCalled()

    fireEvent.click(disconnect)
    const confirm = await screen.findByRole('dialog')
    fireEvent.click(within(confirm).getByRole('button', { name: 'Disconnect' }))
    await waitFor(() => expect(apiMock.post).toHaveBeenCalledWith('/delivery/disconnect', {}))
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith('Provider disconnected'))
    await waitFor(() =>
      expect(within(yalidineCard).getByRole('button', { name: 'Connect' })).toBeInTheDocument(),
    )
  })

  it('validates credentials, shows clear test failure and connects on success', async () => {
    const state: Status = { connected: false, provider: null }
    apiMock.get.mockImplementation(async (path: string) => {
      if (path === '/delivery/status') return state
      throw new Error(`Unexpected GET ${path}`)
    })
    let failConnect = true
    apiMock.post.mockImplementation(async (path: string, body: { provider: string }) => {
      if (path !== '/delivery/connect') throw new Error(`Unexpected POST ${path}`)
      if (failConnect) throw new Error('Invalid credentials')
      state.connected = true
      state.provider = body.provider
      return {}
    })

    renderDelivery()
    const yalidineCard = (await screen.findByText('Yalidine')).closest('.rounded-card') as HTMLElement
    fireEvent.click(within(yalidineCard).getByRole('button', { name: 'Connect' }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Connect Yalidine')).toBeInTheDocument()
    const apiId = within(dialog).getByLabelText('API ID')
    const apiToken = within(dialog).getByLabelText('API Token')
    const submit = () => within(dialog).getByRole('button', { name: /Connect|Testing/ })
    expect(submit()).toBeDisabled()

    fireEvent.blur(apiId)
    expect(within(dialog).getByText('Required')).toBeInTheDocument()
    fireEvent.change(apiId, { target: { value: 'my-id' } })
    expect(within(dialog).queryByText('Required')).not.toBeInTheDocument()
    expect(submit()).toBeDisabled()

    fireEvent.blur(apiToken)
    expect(within(dialog).getByText('Required')).toBeInTheDocument()
    fireEvent.change(apiToken, { target: { value: 'my-token' } })
    expect(within(dialog).queryByText('Required')).not.toBeInTheDocument()
    expect(submit()).toBeEnabled()

    fireEvent.click(submit())
    expect(await within(dialog).findByText('Credential check failed')).toBeInTheDocument()
    expect(within(dialog).getByText('Invalid credentials')).toBeInTheDocument()
    expect(apiMock.post).toHaveBeenCalledWith('/delivery/connect', {
      provider: 'yalidine',
      apiId: 'my-id',
      apiToken: 'my-token',
    })

    failConnect = false
    fireEvent.click(submit())
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith('Connected successfully'))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() =>
      expect(within(yalidineCard).getByRole('button', { name: 'Disconnect' })).toBeInTheDocument(),
    )
  })

  it('shows an error state with retry when status fails', async () => {
    let fail = true
    apiMock.get.mockImplementation(async (path: string) => {
      if (path !== '/delivery/status') throw new Error(`Unexpected GET ${path}`)
      if (fail) throw new Error('down')
      return { connected: false, provider: null }
    })
    renderDelivery()
    const retry = await screen.findByRole('button', { name: 'Retry' })
    fail = false
    fireEvent.click(retry)
    await waitFor(() => expect(screen.getByText('Yalidine')).toBeInTheDocument())
  })
})
