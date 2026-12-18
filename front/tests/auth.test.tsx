import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import i18n from '../src/i18n/index.js'
import { Login } from '../src/pages/auth/Login.js'
import { Signup } from '../src/pages/auth/Signup.js'
import { ForgotPassword } from '../src/pages/auth/ForgotPassword.js'
import { ResetPassword } from '../src/pages/auth/ResetPassword.js'

const authMock = vi.hoisted(() => ({
  login: vi.fn(),
  signup: vi.fn(),
  verifyEmail: vi.fn(),
  isLoading: false,
}))

const apiMock = vi.hoisted(() => ({
  post: vi.fn(),
}))

vi.mock('../src/lib/auth.js', () => ({
  useAuth: () => authMock,
}))

vi.mock('../src/lib/api.js', () => ({
  api: apiMock,
}))

beforeEach(async () => {
  await i18n.changeLanguage('en')
  authMock.login.mockReset()
  authMock.signup.mockReset()
  authMock.verifyEmail.mockReset()
  apiMock.post.mockReset()
})

afterEach(() => {
  cleanup()
})

describe('auth screens', () => {
  it('login has labels, autocomplete, password toggle and forgot link', () => {
    render(
      <MemoryRouter>
        <Login />
      </MemoryRouter>,
    )

    const email = screen.getByLabelText(/^Email/)
    expect(email).toHaveAttribute('autocomplete', 'email')
    const password = screen.getByLabelText(/^Password/)
    expect(password).toHaveAttribute('autocomplete', 'current-password')
    expect(password).toHaveAttribute('type', 'password')

    const toggle = screen.getByRole('button', { name: 'Show password' })
    fireEvent.click(toggle)
    expect(password).toHaveAttribute('type', 'text')
    expect(screen.getByRole('button', { name: 'Hide password' })).toBeInTheDocument()

    expect(screen.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute(
      'href',
      '/forgot-password',
    )
  })

  it('login shows a translated alert with retry on network failure', async () => {
    authMock.login.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    render(
      <MemoryRouter>
        <Login />
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'demo@ecomassistant.dz' } })
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'demo1234' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Unable to reach the server. Check your connection.')
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })

  it('login maps backend field errors to localized copy', async () => {
    authMock.login.mockRejectedValueOnce({
      status: 400,
      message: 'Validation failed',
      errors: [{ field: 'email', message: 'Invalid email address' }],
    })
    render(
      <MemoryRouter>
        <Login />
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'bad' } })
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'demo1234' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Invalid email address.')
  })

  it('signup validates fields locally in English', async () => {
    render(
      <MemoryRouter>
        <Signup />
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'password1' } })
    fireEvent.change(screen.getByLabelText(/^Confirm password/), { target: { value: 'password2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create my account' }))

    expect(await screen.findByText('Store name is required')).toBeInTheDocument()
    expect(screen.getByText('Email is required.')).toBeInTheDocument()
    expect(screen.getByText('Passwords do not match')).toBeInTheDocument()
    expect(authMock.signup).not.toHaveBeenCalled()
  })

  it('forgot password posts to the backend and links to reset', async () => {
    apiMock.post.mockResolvedValueOnce({ message: 'Password reset code sent successfully' })
    render(
      <MemoryRouter>
        <ForgotPassword />
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByLabelText(/^Email/), {
      target: { value: 'demo@ecomassistant.dz' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }))

    await waitFor(() =>
      expect(apiMock.post).toHaveBeenCalledWith('/auth/forgot-password', {
        email: 'demo@ecomassistant.dz',
      }),
    )
    expect(await screen.findByRole('heading', { name: 'Check your inbox' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Enter code' })).toHaveAttribute(
      'href',
      '/reset-password?email=demo%40ecomassistant.dz',
    )
  })

  it('reset password submits email, code and new password then returns to login', async () => {
    apiMock.post.mockResolvedValueOnce({ message: 'Updated successfully. You can now log in.' })
    render(
      <MemoryRouter initialEntries={['/reset-password?email=demo%40ecomassistant.dz']}>
        <Routes>
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/login" element={<p>login-page</p>} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByLabelText(/^Email/)).toHaveValue('demo@ecomassistant.dz')
    fireEvent.change(screen.getByLabelText(/^Reset code/), { target: { value: '123456' } })
    fireEvent.change(screen.getByLabelText(/^New password/), { target: { value: 'newpass12' } })
    fireEvent.change(screen.getByLabelText(/^Confirm new password/), {
      target: { value: 'newpass12' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }))

    await waitFor(() =>
      expect(apiMock.post).toHaveBeenCalledWith('/auth/reset-password', {
        email: 'demo@ecomassistant.dz',
        code: '123456',
        newPassword: 'newpass12',
      }),
    )
    expect(await screen.findByText('login-page')).toBeInTheDocument()
  })

  it('reset password shows translated invalid reset code error', async () => {
    apiMock.post.mockRejectedValueOnce({ status: 400, message: 'Invalid reset code' })
    render(
      <MemoryRouter initialEntries={['/reset-password?email=demo%40ecomassistant.dz']}>
        <ResetPassword />
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByLabelText(/^Reset code/), { target: { value: '000000' } })
    fireEvent.change(screen.getByLabelText(/^New password/), { target: { value: 'newpass12' } })
    fireEvent.change(screen.getByLabelText(/^Confirm new password/), {
      target: { value: 'newpass12' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Incorrect reset code.')
  })
})
