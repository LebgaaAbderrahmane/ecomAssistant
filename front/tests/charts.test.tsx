import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { OrderActivityChart } from '../src/components/charts/OrderActivityChart.js'
import type { DashboardOrderTrendPoint } from '../src/api/types.js'

const trend: DashboardOrderTrendPoint[] = [
  { date: '2026-12-17', created: 3, confirmed: 2, cancelled: 0 },
  { date: '2026-12-18', created: 5, confirmed: 2, cancelled: 1 },
]

const formatNumber = (value: number) => String(value)

describe('OrderActivityChart', () => {
  const props = {
    data: trend,
    title: 'Order activity',
    emptyLabel: 'No orders yet',
    ariaLabel: 'Orders over the last 14 days',
    legend: { received: 'Received', confirmed: 'Confirmed' },
    tooltip: { created: 'Created', confirmed: 'Confirmed', pending: 'Pending', cancelled: 'Cancelled' },
    formatDate: (date: string) => date.slice(5),
    formatNumber,
  }

  it('renders an accessible figure, legend and data table', () => {
    render(<OrderActivityChart {...props} />)
    expect(screen.getByRole('figure', { name: 'Orders over the last 14 days' })).toBeInTheDocument()
    expect(screen.getAllByText('Received').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Confirmed').length).toBeGreaterThan(0)
    expect(screen.getByRole('table')).toBeInTheDocument()
    expect(screen.getAllByText('12-18').length).toBeGreaterThan(0)
  })

  it('shows the empty label when there are no orders in the window', () => {
    render(
      <OrderActivityChart
        {...props}
        data={[{ date: '2026-12-18', created: 0, confirmed: 0, cancelled: 0 }]}
      />,
    )
    expect(screen.getByText('No orders yet')).toBeInTheDocument()
  })
})
