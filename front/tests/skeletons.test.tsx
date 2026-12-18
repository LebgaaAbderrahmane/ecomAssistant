import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import i18n from '../src/i18n/index.js'
import {
  ActivationSkeleton,
  AgentConfigSkeleton,
  StoreConnectionSkeleton,
  WhatsAppSetupSkeleton,
} from '../src/pages/onboarding/OnboardingSkeletons.js'
import {
  AccountSettingsSkeleton,
  AgentSettingsSkeleton,
  DeliverySettingsSkeleton,
  StoreSettingsSkeleton,
  WhatsAppSettingsSkeleton,
  WilayaSettingsSkeleton,
} from '../src/pages/dashboard/settings/SettingsSkeletons.js'
import {
  AuthPageSkeleton,
  BillingPageSkeleton,
  CatalogPageSkeleton,
  CustomersPageSkeleton,
  DashboardHomeSkeleton,
  DesignPageSkeleton,
  EscalationsPageSkeleton,
  InboxPageSkeleton,
  NotificationsPageSkeleton,
  OrdersPageSkeleton,
} from '../src/components/layout/PageSkeletons.js'
import { SettingsLayout } from '../src/pages/dashboard/settings/SettingsLayout.js'

vi.mock('../src/lib/auth.js', () => ({
  useAuth: () => ({
    user: { id: 'm1', name: 'Demo', email: 'demo@test', shopName: 'Demo Shop' },
    updateShopName: vi.fn(),
  }),
}))

beforeEach(async () => {
  await i18n.changeLanguage('en')
})

const skeletons = [
  ['StoreConnectionSkeleton', StoreConnectionSkeleton],
  ['WhatsAppSetupSkeleton', WhatsAppSetupSkeleton],
  ['AgentConfigSkeleton', AgentConfigSkeleton],
  ['ActivationSkeleton', ActivationSkeleton],
  ['AgentSettingsSkeleton', AgentSettingsSkeleton],
  ['StoreSettingsSkeleton', StoreSettingsSkeleton],
  ['WhatsAppSettingsSkeleton', WhatsAppSettingsSkeleton],
  ['WilayaSettingsSkeleton', WilayaSettingsSkeleton],
  ['DeliverySettingsSkeleton', DeliverySettingsSkeleton],
  ['AccountSettingsSkeleton', AccountSettingsSkeleton],
  ['AuthPageSkeleton', AuthPageSkeleton],
  ['DashboardHomeSkeleton', DashboardHomeSkeleton],
  ['OrdersPageSkeleton', OrdersPageSkeleton],
  ['CustomersPageSkeleton', CustomersPageSkeleton],
  ['CatalogPageSkeleton', CatalogPageSkeleton],
  ['EscalationsPageSkeleton', EscalationsPageSkeleton],
  ['NotificationsPageSkeleton', NotificationsPageSkeleton],
  ['InboxPageSkeleton', InboxPageSkeleton],
  ['BillingPageSkeleton', BillingPageSkeleton],
  ['DesignPageSkeleton', DesignPageSkeleton],
] as const

describe('page skeletons', () => {
  it.each(skeletons)('%s renders an accessible busy state', (_name, Component) => {
    const { container } = render(<Component />)
    expect(container.querySelector('[aria-busy="true"]')).toBeTruthy()
    expect(screen.getAllByRole('status').length).toBeGreaterThan(0)
  })

  it('keeps the settings sidebar mounted while switching sections', () => {
    render(
      <MemoryRouter initialEntries={['/dashboard/settings/agent']}>
        <Routes>
          <Route path="/dashboard/settings" element={<SettingsLayout />}>
            <Route path="agent" element={<div>Agent section</div>} />
            <Route path="whatsapp" element={<div>WhatsApp section</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )

    const nav = screen.getByRole('navigation', { name: 'Settings sections' })
    expect(screen.getByText('Agent section')).toBeInTheDocument()
    fireEvent.click(within(nav).getByRole('link', { name: 'WhatsApp' }))
    expect(screen.getByText('WhatsApp section')).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'Settings sections' })).toBe(nav)
  })
})
