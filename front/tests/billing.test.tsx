import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../src/i18n/index.js'
import { Billing } from '../src/pages/dashboard/Billing.js'
import { BillingNotice } from '../src/components/layout/BillingNotice.js'
import type { BillingSummary } from '../src/api/types.js'

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}))

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}))

const redirectMock = vi.hoisted(() => vi.fn())

vi.mock('../src/lib/api.js', () => ({ api: apiMock }))
vi.mock('sonner', () => ({ toast: toastMock }))
vi.mock('../src/lib/navigation.js', () => ({ redirectTo: redirectMock }))

function makeSummary(overrides: Partial<BillingSummary> = {}): BillingSummary {
  return {
    plans: [
      {
        key: 'base',
        name: 'Base',
        amount: 10000,
        currency: 'DZD',
        interval: 'monthly',
        recommended: false,
        limits: { ordersPerMonth: 300, conversationsPerMonth: 1000 },
        features: ['aiAgent', 'followUps', 'deliveryPricing', 'emailSupport'],
      },
      {
        key: 'max',
        name: 'Max',
        amount: 30000,
        currency: 'DZD',
        interval: 'monthly',
        recommended: true,
        limits: { ordersPerMonth: 1500, conversationsPerMonth: 5000 },
        features: ['aiAgent', 'followUps', 'deliveryPricing', 'inbox', 'deliveryCarriers', 'prioritySupport'],
      },
      {
        key: 'entreprise',
        name: 'Entreprise',
        amount: 100000,
        currency: 'DZD',
        interval: 'monthly',
        recommended: false,
        limits: { ordersPerMonth: null, conversationsPerMonth: null },
        features: ['aiAgent', 'followUps', 'deliveryPricing', 'inbox', 'deliveryCarriers', 'dedicatedSupport', 'customOnboarding'],
      },
    ],
    subscription: {
      status: 'trialing',
      planKey: null,
      planName: null,
      pendingPlanKey: null,
      trialEndsAt: '2026-12-25T10:00:00.000Z',
      trialDaysLeft: 7,
      currentPeriodStart: null,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
    },
    usage: {
      periodStart: '2026-12-11T10:00:00.000Z',
      periodEnd: '2026-12-25T10:00:00.000Z',
      orders: 42,
      conversations: 18,
      messages: 230,
      limits: { ordersPerMonth: 300, conversationsPerMonth: 1000 },
    },
    invoices: [],
    ...overrides,
  }
}

function renderWithQuery(element: React.ReactNode, path = '/dashboard/billing') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>{element}</MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(async () => {
  await i18n.changeLanguage('en')
  apiMock.get.mockReset().mockResolvedValue(makeSummary())
  apiMock.post.mockReset().mockResolvedValue({ checkoutUrl: 'https://pay.chargily.test/checkout' })
  toastMock.success.mockReset()
  toastMock.error.mockReset()
  redirectMock.mockReset()
})

describe('Billing page', () => {
  it('renders trial state, backend plans, usage and starts checkout', async () => {
    renderWithQuery(<Billing />)

    expect(await screen.findByText('Free trial')).toBeInTheDocument()
    expect(screen.getByText(/7 trial day\(s\) left/)).toBeInTheDocument()
    expect(screen.getByText('Base')).toBeInTheDocument()
    expect(screen.getByText('Max')).toBeInTheDocument()
    expect(screen.getByText('Entreprise')).toBeInTheDocument()
    expect(screen.getByText('42')).toBeInTheDocument()
    expect(screen.getByText('No invoices')).toBeInTheDocument()
    expect(screen.getByText('Recommended')).toBeInTheDocument()
    expect(screen.getByText('Up to 1,500 orders / month')).toBeInTheDocument()
    expect(screen.getAllByText('Shared Inbox and human takeover').length).toBeGreaterThan(0)
    expect(screen.getByText('Unlimited orders')).toBeInTheDocument()
    expect(screen.getByText('of 300')).toBeInTheDocument()

    const maxCard = screen.getByText('Max').closest('.rounded-card') as HTMLElement
    fireEvent.click(within(maxCard).getByRole('button', { name: 'Choose this plan' }))
    await waitFor(() =>
      expect(apiMock.post).toHaveBeenCalledWith('/billing/checkout', { plan: 'max' }),
    )
    expect(redirectMock).toHaveBeenCalledWith('https://pay.chargily.test/checkout')
  })

  it('shows active plan, current plan state and paid invoices', async () => {
    apiMock.get.mockResolvedValue(
      makeSummary({
        subscription: {
          status: 'active',
          planKey: 'max',
          planName: 'Max',
          pendingPlanKey: null,
          trialEndsAt: '2026-12-25T10:00:00.000Z',
          trialDaysLeft: 0,
          currentPeriodStart: '2026-12-18T10:00:00.000Z',
          currentPeriodEnd: '2027-01-18T10:00:00.000Z',
          cancelAtPeriodEnd: false,
        },
        invoices: [
          {
            id: 'inv-1',
            number: 'INV-2026-ABC123',
            planKey: 'max',
            planName: 'Max',
            amount: 30000,
            currency: 'DZD',
            status: 'paid',
            issuedAt: '2026-12-18T10:00:00.000Z',
            paidAt: '2026-12-18T10:00:00.000Z',
          },
        ],
      }),
    )
    renderWithQuery(<Billing />)

    expect(await screen.findByText('Active subscription')).toBeInTheDocument()
    expect(screen.getByText('INV-2026-ABC123')).toBeInTheDocument()
    expect(screen.getByText('Paid')).toBeInTheDocument()
    expect(screen.getByText('Current plan')).toBeInTheDocument()

    expect(screen.getByText(/^Adds one month after .*18.*2027$/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Renew for one month' }))
    await waitFor(() =>
      expect(apiMock.post).toHaveBeenCalledWith('/billing/checkout', { plan: 'max' }),
    )
  })

  it('renders a dashboard notice with a billing link when payment is overdue', async () => {
    apiMock.get.mockResolvedValue(
      makeSummary({
        subscription: {
          status: 'past_due',
          planKey: 'base',
          planName: 'Base',
          pendingPlanKey: null,
          trialEndsAt: '2026-12-25T10:00:00.000Z',
          trialDaysLeft: 0,
          currentPeriodStart: '2026-11-18T10:00:00.000Z',
          currentPeriodEnd: '2026-12-18T10:00:00.000Z',
          cancelAtPeriodEnd: false,
        },
      }),
    )
    renderWithQuery(<BillingNotice />, '/dashboard')

    expect(await screen.findByText('Payment overdue')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'View billing' })).toHaveAttribute(
      'href',
      '/dashboard/billing',
    )
  })
})

describe('Billing lifecycle actions', () => {
  it('confirms cancellation and reacts to a cancellation-scheduled subscription', async () => {
    apiMock.get.mockResolvedValue(
      makeSummary({
        subscription: {
          status: 'active',
          planKey: 'max',
          planName: 'Max',
          pendingPlanKey: null,
          trialEndsAt: '2026-12-25T10:00:00.000Z',
          trialDaysLeft: 0,
          currentPeriodStart: '2026-12-18T10:00:00.000Z',
          currentPeriodEnd: '2027-01-18T10:00:00.000Z',
          cancelAtPeriodEnd: false,
        },
      }),
    )
    renderWithQuery(<Billing />)
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel subscription' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Cancel your subscription?')).toBeInTheDocument()
    expect(within(dialog).getByText(/stays active until/)).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm cancellation' }))
    await waitFor(() => expect(apiMock.post).toHaveBeenCalledWith('/billing/cancel', {}))
    expect(toastMock.success).toHaveBeenCalledWith('Cancellation scheduled')
  })

  it('reactivates a subscription scheduled to cancel', async () => {
    apiMock.get.mockResolvedValue(
      makeSummary({
        subscription: {
          status: 'active',
          planKey: 'max',
          planName: 'Max',
          pendingPlanKey: null,
          trialEndsAt: '2026-12-25T10:00:00.000Z',
          trialDaysLeft: 0,
          currentPeriodStart: '2026-12-18T10:00:00.000Z',
          currentPeriodEnd: '2027-01-18T10:00:00.000Z',
          cancelAtPeriodEnd: true,
        },
      }),
    )
    renderWithQuery(<Billing />)
    expect(await screen.findByText('Subscription ending')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Reactivate subscription' }))
    await waitFor(() =>
      expect(apiMock.post).toHaveBeenCalledWith('/billing/reactivate', {}),
    )
    expect(toastMock.success).toHaveBeenCalledWith('Subscription reactivated')
  })
})
