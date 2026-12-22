import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../src/i18n/index.js'
import { AgentSettings } from '../src/pages/dashboard/settings/AgentSettings.js'

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
}))

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}))

const authMock = vi.hoisted(() => ({
  updateShopName: vi.fn(),
}))

vi.mock('../src/lib/api.js', () => ({ api: apiMock }))
vi.mock('../src/lib/auth.js', () => ({
  useAuth: () => ({ user: { id: 'm1', name: 'Demo', shopName: 'Demo Shop', email: 'demo@test' }, updateShopName: authMock.updateShopName }),
}))
vi.mock('sonner', () => ({ toast: toastMock }))

beforeEach(async () => {
  await i18n.changeLanguage('en')
  apiMock.get.mockReset().mockResolvedValue({
    isActive: true,
    defaultLanguage: 'auto',
    tone: 'friendly',
    followUpsEnabled: true,
    followUpDelays: [2, 24, 48],
    escalationThreshold: 3,
  })
  apiMock.put.mockReset().mockResolvedValue({})
  authMock.updateShopName.mockReset().mockResolvedValue(undefined)
  toastMock.success.mockReset()
  toastMock.error.mockReset()
})

describe('AgentSettings', () => {
  it('hides raw template tokens behind labeled variables and previews real values', async () => {
    render(<AgentSettings />)
    const textarea = (await screen.findByLabelText('Message text')) as HTMLTextAreaElement
    expect(textarea.value).toContain('[Customer name]')
    expect(textarea.value).not.toContain('{clientName}')
    expect(textarea.value).not.toContain('{orderId}')
    expect(screen.getByText(/Ahmed Benali/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Products' }))
    expect(textarea.value).toContain('[Products]')
    expect(textarea.value).not.toContain('{productName}')
    expect(screen.getByText(/full list of products/i)).toBeInTheDocument()
  })

  it('keeps save disabled until dirty, resets and posts the full config', async () => {
    render(<AgentSettings />)
    await screen.findByLabelText('Shop name')
    expect(screen.getByText('No changes')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()

    const formal = screen.getByRole('button', { name: 'Formal' })
    fireEvent.click(formal)
    await waitFor(() => expect(formal).toHaveAttribute('aria-pressed', 'true'))
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(apiMock.put).toHaveBeenCalledOnce())
    expect(apiMock.put).toHaveBeenCalledWith(
      '/agent-config',
      expect.objectContaining({
        isActive: true,
        tone: 'formal',
        defaultLanguage: 'auto',
        escalationThreshold: 3,
        followUpDelays: [2, 24, 48],
      }),
    )
    expect(toastMock.success).toHaveBeenCalledWith('Configuration saved')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled())
  })

  it('blocks invalid escalation thresholds and resets the draft', async () => {
    render(<AgentSettings />)
    const threshold = await screen.findByLabelText('Escalation threshold')
    fireEvent.change(threshold, { target: { value: '99' } })
    expect(screen.getByText('Between 1 and 10')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
    expect(threshold).toHaveValue(3)
    expect(screen.getByText('No changes')).toBeInTheDocument()
  })
})
