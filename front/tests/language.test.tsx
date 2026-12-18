import { render, waitFor } from '@testing-library/react'
import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../src/i18n/index.js'
import { AuthProvider, useAuth } from '../src/lib/auth.js'

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(async () => ({})),
  patch: vi.fn(async () => ({})),
  put: vi.fn(async () => ({})),
  delete: vi.fn(async () => ({})),
}))

vi.mock('../src/lib/api.js', () => ({ api: apiMock }))

function Probe() {
  const { user, isAuthenticated } = useAuth()
  return (
    <div>
      {isAuthenticated ? 'authenticated' : 'anonymous'}:{user?.preferredLanguage ?? 'none'}
    </div>
  )
}

beforeEach(async () => {
  localStorage.clear()
  await i18n.changeLanguage('en')
  apiMock.get.mockReset().mockImplementation(async (path: string) => {
    if (path === '/auth/me') {
      return {
        id: 'merchant-1',
        email: 'demo@example.test',
        name: 'Demo',
        shopName: 'Demo Shop',
        preferredLanguage: 'ar',
      }
    }
    throw new Error(`Unexpected GET ${path}`)
  })
  apiMock.patch.mockReset().mockResolvedValue({})
  document.title = 'EcomAssistant'
})

afterEach(async () => {
  localStorage.clear()
  await i18n.changeLanguage('en')
})

describe('language preference persistence', () => {
  it('applies the merchant preferred language and switches to RTL on load', async () => {
    localStorage.setItem(
      'user',
      JSON.stringify({ id: 'merchant-1', email: 'demo@example.test', name: 'Demo', shopName: 'Demo Shop' }),
    )
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    )
    await waitFor(() => expect(i18n.language.split('-')[0]).toBe('ar'))
    expect(document.documentElement.lang).toBe('ar')
    expect(document.documentElement.dir).toBe('rtl')
  })

  it('persists a language change through the merchant preferences endpoint', async () => {
    localStorage.setItem(
      'user',
      JSON.stringify({
        id: 'merchant-1',
        email: 'demo@example.test',
        name: 'Demo',
        shopName: 'Demo Shop',
        preferredLanguage: 'ar',
      }),
    )
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    )
    await waitFor(() => expect(i18n.language.split('-')[0]).toBe('ar'))

    await act(async () => {
      await i18n.changeLanguage('fr')
    })
    await waitFor(() =>
      expect(apiMock.patch).toHaveBeenCalledWith('/auth/me/preferences', {
        preferredLanguage: 'fr',
      }),
    )
    expect(JSON.parse(localStorage.getItem('user') || '{}').preferredLanguage).toBe('fr')
  })
})
