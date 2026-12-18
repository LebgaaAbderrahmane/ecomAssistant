import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import i18n from '../src/i18n/index.js'
import { WhatsAppSetup } from '../src/pages/onboarding/WhatsAppSetup.js'
import { AgentConfig } from '../src/pages/onboarding/AgentConfig.js'
import { Activation } from '../src/pages/onboarding/Activation.js'
import { OnboardingResume } from '../src/pages/onboarding/OnboardingLayout.js'
import { getAgentPreview, resolvePreviewLanguage } from '../src/pages/onboarding/agentPreview.js'
import type { OnboardingStatus, WhatsAppSessionStatus } from '../src/api/types.js'

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}))

const authMock = vi.hoisted(() => ({
  updateShopName: vi.fn(),
}))

vi.mock('../src/lib/api.js', () => ({ api: apiMock }))
vi.mock('../src/lib/auth.js', () => ({
  useAuth: () => ({
    user: { id: 'm1', name: 'Demo', shopName: 'Demo Shop', email: 'demo@test' },
    updateShopName: authMock.updateShopName,
  }),
}))

function renderApp(
  element: React.ReactNode,
  entry = '/onboarding/whatsapp',
  path = '/onboarding/whatsapp',
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/onboarding" element={<OnboardingResume />} />
          <Route
            path="/onboarding/whatsapp"
            element={path === '/onboarding/whatsapp' ? element : <div>WhatsApp step</div>}
          />
          <Route
            path="/onboarding/agent"
            element={path === '/onboarding/agent' ? element : <div>Agent step</div>}
          />
          <Route path="/onboarding/store" element={<div>Store step</div>} />
          <Route
            path="/onboarding/activate"
            element={path === '/onboarding/activate' ? element : <div>Activate step</div>}
          />
          <Route path="/dashboard" element={<div>Dashboard home</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

async function settle() {
  await flush(0)
  await flush(0)
  await flush(0)
}

const idleStatus: WhatsAppSessionStatus = {
  status: 'disconnected',
  phoneNumber: null,
  hasSession: false,
}

beforeEach(async () => {
  await i18n.changeLanguage('en')
  apiMock.get.mockReset()
  apiMock.post.mockReset()
  apiMock.put.mockReset()
  apiMock.patch.mockReset()
  apiMock.delete.mockReset()
  authMock.updateShopName.mockReset().mockResolvedValue(undefined)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('WhatsApp onboarding flow', () => {
  it('auto-refreshes the QR before expiry and stops polling on unmount', async () => {
    vi.useFakeTimers()
    let started = false
    let statusCalls = 0
    apiMock.get.mockImplementation(async (path: string) => {
      if (path === '/whatsapp/session/status') {
        statusCalls += 1
        return started
          ? { status: 'connecting', phoneNumber: null, hasSession: true }
          : idleStatus
      }
      if (path === '/whatsapp/session/qr') return { qrBase64: 'QR_TWO' }
      throw new Error(`Unexpected GET ${path}`)
    })
    apiMock.post.mockImplementation(async () => {
      started = true
      return { qrBase64: 'QR_ONE' }
    })

    const { unmount } = renderApp(<WhatsAppSetup />)
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Show QR code' }))
    await settle()
    const image = screen.getByAltText('WhatsApp QR code')
    expect(image).toHaveAttribute('src', 'data:image/png;base64,QR_ONE')
    expect(screen.getByText('The code refreshes automatically in 20s')).toBeInTheDocument()

    await flush(17000)
    await flush(0)
    expect(apiMock.get).toHaveBeenCalledWith('/whatsapp/session/qr')
    expect(screen.getByAltText('WhatsApp QR code')).toHaveAttribute(
      'src',
      'data:image/png;base64,QR_TWO',
    )
    expect(screen.getByText('The code refreshes automatically in 20s')).toBeInTheDocument()

    unmount()
    const callsAfterUnmount = statusCalls
    await flush(30000)
    expect(statusCalls).toBe(callsAfterUnmount)
  })

  it('shows a still-waiting hint and stops polling after the timeout', async () => {
    vi.useFakeTimers()
    let started = false
    let statusCalls = 0
    apiMock.get.mockImplementation(async (path: string) => {
      if (path === '/whatsapp/session/status') {
        statusCalls += 1
        return started
          ? { status: 'connecting', phoneNumber: null, hasSession: true }
          : idleStatus
      }
      if (path === '/whatsapp/session/qr') return { qrBase64: 'QR_ONE' }
      throw new Error(`Unexpected GET ${path}`)
    })
    apiMock.post.mockImplementation(async () => {
      started = true
      return { qrBase64: 'QR_ONE' }
    })

    renderApp(<WhatsAppSetup />)
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Show QR code' }))
    await settle()
    expect(screen.getByAltText('WhatsApp QR code')).toBeInTheDocument()

    await flush(15500)
    await flush(0)
    expect(screen.getByText('Still waiting?')).toBeInTheDocument()

    await flush(110000)
    await flush(0)
    expect(screen.getByText('Timed out')).toBeInTheDocument()
    expect(statusCalls).toBeLessThan(25)
    const callsAtTimeout = statusCalls
    await flush(30000)
    expect(statusCalls).toBe(callsAtTimeout)
  })

  it('stops polling and confirms when the session connects', async () => {
    vi.useFakeTimers()
    let started = false
    let connected = false
    let statusCalls = 0
    apiMock.get.mockImplementation(async (path: string) => {
      if (path === '/whatsapp/session/status') {
        statusCalls += 1
        if (!started) return idleStatus
        return connected
          ? { status: 'connected', phoneNumber: '+213555123456', hasSession: true }
          : { status: 'connecting', phoneNumber: null, hasSession: true }
      }
      if (path === '/whatsapp/session/qr') return { qrBase64: 'QR_ONE' }
      throw new Error(`Unexpected GET ${path}`)
    })
    apiMock.post.mockImplementation(async () => {
      started = true
      return { qrBase64: 'QR_ONE' }
    })

    renderApp(<WhatsAppSetup />)
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Show QR code' }))
    await settle()
    expect(screen.getByAltText('WhatsApp QR code')).toBeInTheDocument()

    connected = true
    await flush(2000)
    await settle()
    expect(screen.getByText('WhatsApp connected!')).toBeInTheDocument()
    const callsAfterConnect = statusCalls
    await flush(30000)
    await settle()
    expect(statusCalls).toBe(callsAfterConnect)
    expect(screen.getByText('Agent step')).toBeInTheDocument()
  })

  it('resumes an in-progress session after refresh without creating a new one', async () => {
    vi.useFakeTimers()
    apiMock.get.mockImplementation(async (path: string) => {
      if (path === '/whatsapp/session/status') {
        return { status: 'qr_ready', phoneNumber: null, hasSession: true }
      }
      if (path === '/whatsapp/session/qr') return { qrBase64: 'QR_RESUMED' }
      throw new Error(`Unexpected GET ${path}`)
    })

    renderApp(<WhatsAppSetup />)
    await settle()
    const image = screen.getByAltText('WhatsApp QR code')
    expect(image).toHaveAttribute('src', 'data:image/png;base64,QR_RESUMED')
    expect(apiMock.post).not.toHaveBeenCalledWith('/whatsapp/session', {})
  })

  it('generates a new QR code on manual refresh', async () => {
    vi.useFakeTimers()
    apiMock.get.mockResolvedValue(idleStatus)
    apiMock.post
      .mockResolvedValueOnce({ qrBase64: 'QR_ONE' })
      .mockResolvedValueOnce({ qrBase64: 'QR_MANUAL' })

    renderApp(<WhatsAppSetup />)
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Show QR code' }))
    await settle()
    expect(screen.getByAltText('WhatsApp QR code')).toHaveAttribute(
      'src',
      'data:image/png;base64,QR_ONE',
    )

    fireEvent.click(screen.getByRole('button', { name: 'New QR code' }))
    await settle()
    expect(apiMock.post).toHaveBeenCalledTimes(2)
    expect(screen.getByAltText('WhatsApp QR code')).toHaveAttribute(
      'src',
      'data:image/png;base64,QR_MANUAL',
    )
  })

  it('shows an actionable error with retry when QR creation fails', async () => {
    vi.useFakeTimers()
    apiMock.get.mockResolvedValue(idleStatus)
    apiMock.post
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValueOnce({ qrBase64: 'QR_RETRY' })

    renderApp(<WhatsAppSetup />)
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Show QR code' }))
    await settle()
    expect(screen.getByText('Connection error')).toBeInTheDocument()
    expect(
      screen.getByText('Could not start the WhatsApp session. Try again.'),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await settle()
    expect(screen.getByAltText('WhatsApp QR code')).toHaveAttribute(
      'src',
      'data:image/png;base64,QR_RETRY',
    )
  })
})

describe('Agent preview', () => {
  it('resolves preview language from the setting and dashboard language', () => {
    expect(resolvePreviewLanguage('french', 'en')).toBe('french')
    expect(resolvePreviewLanguage('arabic', 'fr')).toBe('arabic')
    expect(resolvePreviewLanguage('derdja', 'ar')).toBe('derdja')
    expect(resolvePreviewLanguage('auto', 'ar')).toBe('arabic')
    expect(resolvePreviewLanguage('auto', 'en')).toBe('french')
    const preview = getAgentPreview({
      language: 'french',
      tone: 'formal',
      uiLanguage: 'en',
      shopName: 'Demo',
    })
    expect(preview.reply).toContain('Bonjour.')
  })

  it('reflects the configured language and tone in the preview card', async () => {
    apiMock.get.mockResolvedValue({
      defaultLanguage: 'arabic',
      tone: 'formal',
      isActive: false,
      followUpsEnabled: true,
      followUpDelays: [2, 24],
    })
    renderApp(<AgentConfig />, '/onboarding/agent', '/onboarding/agent')
    expect(await screen.findByText(/مرحباً\. تم تسجيل طلبك #1042 لدى Demo Shop/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Friendly' }))
    expect(await screen.findByText(/مرحباً! شكراً على طلبك #1042 لدى Demo Shop/)).toBeInTheDocument()
  })
})

describe('Activation checklist and resume', () => {
  it('derives checklist rows from server state and links missing items', async () => {
    const status: OnboardingStatus = {
      steps: {
        store: { done: true },
        whatsapp: { done: false, status: 'disconnected', hasSession: false },
        agent: { done: true, isActive: false },
        catalog: { done: false, productsCount: 0 },
      },
      nextStep: 'whatsapp',
      complete: false,
    }
    apiMock.get.mockResolvedValue(status)
    renderApp(<Activation />, '/onboarding/activate', '/onboarding/activate')
    expect(await screen.findByText('WhatsApp linked')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Connect WhatsApp' })).toHaveAttribute(
      'href',
      '/onboarding/whatsapp',
    )
    expect(screen.getByText('Catalog synced')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Sync catalog' })).toHaveAttribute(
      'href',
      '/onboarding/store',
    )
    expect(screen.getByText(/No products are synced yet/)).toBeInTheDocument()
    expect(screen.getAllByText('Done').length).toBeGreaterThanOrEqual(2)
  })

  it('retries activation and navigates to the dashboard on success', async () => {
    apiMock.get.mockResolvedValue({
      steps: {
        store: { done: true },
        whatsapp: { done: true, status: 'connected', hasSession: true },
        agent: { done: true, isActive: false },
        catalog: { done: true, productsCount: 12 },
      },
      nextStep: 'activate',
      complete: false,
    } satisfies OnboardingStatus)
    apiMock.post.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce({})
    renderApp(<Activation />, '/onboarding/activate', '/onboarding/activate')
    expect(await screen.findByText(/Your catalog is synced \(12 products\)/)).toBeInTheDocument()
    expect(screen.getByText('Everything is ready. Activate your agent to start replying to customers.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Activate my agent' }))
    expect(await screen.findByText("Your agent could not be activated. Please try again.")).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Dashboard home')).toBeInTheDocument()
  })

  it('resumes onboarding at the next incomplete step', async () => {
    apiMock.get.mockResolvedValue({
      steps: {
        store: { done: true },
        whatsapp: { done: true, status: 'connected', hasSession: true },
        agent: { done: false, isActive: false },
        catalog: { done: true, productsCount: 4 },
      },
      nextStep: 'agent',
      complete: false,
    } satisfies OnboardingStatus)
    renderApp(<div />, '/onboarding', '/onboarding')
    expect(await screen.findByText('Agent step')).toBeInTheDocument()
  })
})
