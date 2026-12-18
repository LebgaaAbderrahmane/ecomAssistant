import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { OrderActivityChart } from '../src/components/charts/OrderActivityChart.js'
import { StatusBreakdownChart } from '../src/components/charts/StatusBreakdownChart.js'
import type { DashboardOrderTrendPoint, DashboardStatusCount } from '../src/api/types.js'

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
    legend: { confirmed: 'Confirmed', pending: 'Pending', cancelled: 'Cancelled' },
    tooltip: { created: 'Created', confirmed: 'Confirmed', pending: 'Pending', cancelled: 'Cancelled' },
    formatDate: (date: string) => date.slice(5),
    formatNumber,
  }

  it('renders an accessible figure, legend and data table', () => {
    render(<OrderActivityChart {...props} />)
    expect(screen.getByRole('img', { name: 'Orders over the last 14 days' })).toBeInTheDocument()
    expect(screen.getAllByText('Confirmed').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Pending').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Cancelled').length).toBeGreaterThan(0)
    expect(screen.getByRole('table')).toBeInTheDocument()
    expect(screen.getAllByText('12-18').length).toBeGreaterThan(0)
  })

  it('shows the daily breakdown tooltip when a bar is focused', () => {
    render(<OrderActivityChart {...props} />)
    const bars = screen.getAllByRole('button')
    fireEvent.focus(bars[1])
    const tooltip = screen.getByRole('status')
    expect(tooltip).toHaveTextContent('12-18')
    expect(tooltip).toHaveTextContent('Created')
    expect(tooltip).toHaveTextContent('5')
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

describe('StatusBreakdownChart', () => {
  const data: DashboardStatusCount[] = [
    { status: 'PENDING', count: 4 },
    { status: 'CONFIRMED', count: 2 },
    { status: 'SHIPPED', count: 2 },
    { status: 'DELIVERED', count: 2 },
    { status: 'CANCELLED', count: 0 },
  ]

  it('renders totals, percentages and localized status labels', () => {
    render(
      <StatusBreakdownChart
        data={data}
        ariaLabel="Order status breakdown"
        emptyLabel="No orders yet"
        totalLabel="Orders"
        statusLabel={(status) => status.toLowerCase()}
        formatNumber={formatNumber}
      />,
    )
    expect(screen.getByRole('figure', { name: 'Order status breakdown' })).toBeInTheDocument()
    expect(screen.getByText('10')).toBeInTheDocument()
    expect(screen.getByText('pending')).toBeInTheDocument()
    expect(screen.getByText('40%')).toBeInTheDocument()
    expect(screen.getAllByText('20%').length).toBeGreaterThan(0)
  })

  it('shows the empty label when there are no orders', () => {
    render(
      <StatusBreakdownChart
        data={[{ status: 'PENDING', count: 0 }]}
        ariaLabel="Order status breakdown"
        emptyLabel="No orders yet"
        totalLabel="Orders"
        statusLabel={(status) => status}
        formatNumber={formatNumber}
      />,
    )
    expect(screen.getByText('No orders yet')).toBeInTheDocument()
  })
})
