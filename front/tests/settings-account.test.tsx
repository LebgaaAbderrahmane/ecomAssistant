import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import i18n from '../src/i18n/index.js'
import { AccountSettings } from '../src/pages/dashboard/settings/AccountSettings.js'

const apiMock = vi.hoisted(() => ({
  post: vi.fn(),
}))

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}))

const authMock = vi.hoisted(() => ({
  user: {
    id: 'm1',
    name: 'Demo Shop',
    shopName: 'Demo Shop',
    email: 'demo@example.test',
  },
  logout: vi.fn(),
}))

const themeMock = vi.hoisted(() => ({
  setTheme: vi.fn(),
}))

vi.mock('../src/lib/api.js', () => ({ api: apiMock }))
vi.mock('../src/lib/auth.js', () => ({ useAuth: () => authMock }))
vi.mock('../src/lib/theme.js', () => ({
  useTheme: () => ({ theme: 'light', setTheme: themeMock.setTheme, resolved: 'light' }),
}))
vi.mock('sonner', () => ({ toast: toastMock }))

function renderAccount() {
  return render(
    <MemoryRouter initialEntries={['/dashboard/settings/account']}>
      <Routes>
        <Route path="/dashboard/settings/account" element={<AccountSettings />} />
        <Route path="/login" element={<div>Login screen</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(async () => {
  await i18n.changeLanguage('en')
  apiMock.post.mockReset().mockResolvedValue({})
  toastMock.success.mockReset()
  toastMock.error.mockReset()
  authMock.logout.mockReset()
  themeMock.setTheme.mockReset()
})

describe('AccountSettings', () => {
  it('shows profile info and applies theme and language preferences immediately', async () => {
    renderAccount()
    expect(screen.getAllByText('Demo Shop').length).toBeGreaterThan(0)
    expect(screen.getAllByText('demo@example.test').length).toBeGreaterThan(0)

    const darkTab = screen.getByRole('tab', { name: 'Dark' })
    fireEvent.mouseDown(darkTab)
    fireEvent.click(darkTab)
    await waitFor(() => expect(themeMock.setTheme).toHaveBeenCalledWith('dark'))

    const frenchTab = screen.getByRole('tab', { name: 'Français' })
    fireEvent.mouseDown(frenchTab)
    fireEvent.click(frenchTab)
    await waitFor(() => expect(i18n.language).toBe('fr'))
  })

  it('requests a password reset code and links to the reset form with the email', async () => {
    renderAccount()
    fireEvent.click(screen.getByRole('button', { name: 'Change password' }))
    await waitFor(() =>
      expect(apiMock.post).toHaveBeenCalledWith('/auth/forgot-password', {
        email: 'demo@example.test',
      }),
    )
    expect(await screen.findByText('A code was sent to demo@example.test.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Enter the code' })).toHaveAttribute(
      'href',
      '/reset-password?email=demo%40example.test',
    )
  })

  it('confirms signing out all devices and then logs out', async () => {
    renderAccount()
    fireEvent.click(screen.getByRole('button', { name: 'Sign out all devices' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Sign out all devices?')).toBeInTheDocument()
    expect(within(dialog).getByText(/All active sessions will be closed/)).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(apiMock.post).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Sign out all devices' }))
    const confirm = await screen.findByRole('dialog')
    fireEvent.click(within(confirm).getByRole('button', { name: 'Sign out all devices' }))
    await waitFor(() => expect(apiMock.post).toHaveBeenCalledWith('/auth/logout-all', {}))
    expect(toastMock.success).toHaveBeenCalledWith('All devices signed out')
    expect(authMock.logout).toHaveBeenCalled()
    expect(await screen.findByText('Login screen')).toBeInTheDocument()
  })
})
