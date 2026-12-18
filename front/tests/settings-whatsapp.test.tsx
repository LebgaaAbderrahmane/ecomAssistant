import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18n from '../src/i18n/index.js'
import { WhatsAppSettings } from '../src/pages/dashboard/settings/WhatsAppSettings.js'

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  delete: vi.fn(),
}))

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}))

const notificationsMock = vi.hoisted(() => ({
  suppressDisconnectModal: vi.fn(),
}))

vi.mock('../src/lib/api.js', () => ({ api: apiMock }))
vi.mock('../src/lib/notifications.js', () => ({
  useNotifications: () => notificationsMock,
}))
vi.mock('sonner', () => ({ toast: toastMock }))

type Status = { status: string; phoneNumber: string | null; hasSession: boolean }

async function renderWhatsApp(status: Status | Error) {
  apiMock.get.mockImplementation(async (path: string) => {
    if (path === '/whatsapp/session/status') {
      if (status instanceof Error) throw status
      return status
    }
    throw new Error(`Unexpected GET ${path}`)
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <WhatsAppSettings />
    </QueryClientProvider>,
  )
  if (!(status instanceof Error)) await screen.findByText('Session status')
}

beforeEach(async () => {
  await i18n.changeLanguage('en')
  apiMock.get.mockReset()
  apiMock.post.mockReset().mockResolvedValue({})
  apiMock.delete.mockReset().mockResolvedValue({})
  toastMock.success.mockReset()
  toastMock.error.mockReset()
  notificationsMock.suppressDisconnectModal.mockReset()
})

describe('WhatsAppSettings', () => {
  it('confirms disconnect explaining consequences and then offers reconnect actions', async () => {
    const state: Status = { status: 'connected', phoneNumber: '+213555123456', hasSession: true }
    await renderWhatsApp(state)

    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Disconnect WhatsApp?')).toBeInTheDocument()
    expect(within(dialog).getByText(/agent will not receive or send messages/)).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(apiMock.post).not.toHaveBeenCalled()

    apiMock.post.mockImplementation(async (path: string) => {
      if (path === '/whatsapp/session/disconnect') {
        state.status = 'disconnected'
      }
      return {}
    })

    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
    const confirm = await screen.findByRole('dialog')
    fireEvent.click(within(confirm).getByRole('button', { name: 'Disconnect' }))
    await waitFor(() =>
      expect(apiMock.post).toHaveBeenCalledWith('/whatsapp/session/disconnect', {}),
    )
    expect(notificationsMock.suppressDisconnectModal).toHaveBeenCalled()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Scan a new QR code' })).toBeInTheDocument(),
    )
    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeInTheDocument()
    expect(toastMock.success).toHaveBeenCalledWith('Session deactivated')
  })

  it('confirms deleting the session and then shows the connect action', async () => {
    const state: Status = { status: 'connected', phoneNumber: '+213555123456', hasSession: true }
    await renderWhatsApp(state)

    fireEvent.click(screen.getByRole('button', { name: 'Delete Session' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Delete WhatsApp session?')).toBeInTheDocument()
    expect(within(dialog).getByText(/permanently deleted/)).toBeInTheDocument()

    apiMock.delete.mockImplementation(async (path: string) => {
      if (path === '/whatsapp/session') {
        state.hasSession = false
        state.status = 'disconnected'
      }
      return {}
    })

    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete Session' }))
    await waitFor(() => expect(apiMock.delete).toHaveBeenCalledWith('/whatsapp/session'))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Connect WhatsApp' })).toBeInTheDocument(),
    )
    expect(toastMock.success).toHaveBeenCalledWith('Session deleted')
  })

  it('starts the QR flow, shows the QR card and can cancel back to the session card', async () => {
    const state: Status = { status: 'disconnected', phoneNumber: null, hasSession: false }
    await renderWhatsApp(state)
    apiMock.post.mockResolvedValue({ qrBase64: 'ZmFrZQ==' })

    fireEvent.click(screen.getByRole('button', { name: 'Connect WhatsApp' }))
    await waitFor(() =>
      expect(apiMock.post).toHaveBeenCalledWith('/whatsapp/session', {}),
    )
    const image = await screen.findByAltText('WhatsApp QR code')
    expect(image).toHaveAttribute('src', 'data:image/png;base64,ZmFrZQ==')

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.getByText('Session status')).toBeInTheDocument())
  })

  it('shows an error state with retry when status fails', async () => {
    let fail = true
    apiMock.get.mockImplementation(async (path: string) => {
      if (path !== '/whatsapp/session/status') throw new Error(`Unexpected GET ${path}`)
      if (fail) throw new Error('down')
      return { status: 'connected', phoneNumber: '+213555000000', hasSession: true }
    })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <WhatsAppSettings />
      </QueryClientProvider>,
    )
    const retry = await screen.findByRole('button', { name: 'Retry' })
    fail = false
    fireEvent.click(retry)
    await waitFor(() => expect(screen.getByText('Session status')).toBeInTheDocument())
  })
})
