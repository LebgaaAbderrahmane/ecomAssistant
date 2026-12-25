import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../src/i18n/index.js'
import { Escalations } from '../src/pages/dashboard/Escalations.js'

const apiMock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(async () => ({})) }))
vi.mock('../src/lib/api.js', () => ({ api: apiMock }))

function show(escalationReason: string | null) {
  apiMock.get.mockResolvedValue({
    data: [
      {
        id: 'c1', status: 'ACTIVE', escalatedAt: '2026-12-25T09:00:00.000Z', escalationReason, takenOverByHuman: true,
        customerPhone: '+213000000000', customer: { id: 'cus-1', name: 'Test Client', phone: '+213000000000' },
        messages: [{ content: 'salam', createdAt: '2026-12-25T09:00:00.000Z' }],
      },
    ],
    pagination: { total: 1, hasMore: false, nextCursor: null },
  })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <Escalations />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('the escalations page says why the agent handed the chat over', () => {
  beforeEach(() => i18n.changeLanguage('en'))

  it('shows a known reason in the language of the dashboard', async () => {
    show('angry')
    expect((await screen.findAllByText('Unhappy customer')).length).toBeGreaterThan(0)
  })

  it('shows any other reason as it was written', async () => {
    show('wants an invoice')
    expect((await screen.findAllByText('wants an invoice')).length).toBeGreaterThan(0)
  })
})
