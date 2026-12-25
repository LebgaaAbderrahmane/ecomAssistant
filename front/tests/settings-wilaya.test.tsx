import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../src/i18n/index.js'
import { WilayaSettings } from '../src/pages/dashboard/settings/WilayaSettings.js'

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
}))

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}))

vi.mock('../src/lib/api.js', () => ({ api: apiMock }))
vi.mock('sonner', () => ({ toast: toastMock }))

beforeEach(async () => {
  await i18n.changeLanguage('en')
  apiMock.get.mockReset().mockResolvedValue({
    costs: [{ wilayaCode: 16, wilaya: 'Alger', cost: 400 }],
  })
  apiMock.put.mockReset().mockImplementation(async (_path: string, body: { costs: unknown }) => ({
    costs: body.costs,
  }))
  toastMock.success.mockReset()
  toastMock.error.mockReset()
})

describe('WilayaSettings', () => {
  it('disables save until a cost changes and persists the full cost list', async () => {
    render(<WilayaSettings />)
    const alger = await screen.findByLabelText('Delivery fee for Alger')
    expect(alger).toHaveValue('400')
    expect(screen.getByText('No changes')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()

    fireEvent.change(alger, { target: { value: '450' } })
    expect(screen.getByText('1 change')).toBeInTheDocument()
    const save = screen.getByRole('button', { name: 'Save' })
    expect(save).toBeEnabled()

    fireEvent.click(save)
    await waitFor(() => expect(apiMock.put).toHaveBeenCalledOnce())
    expect(apiMock.put).toHaveBeenCalledWith('/delivery/wilaya-costs', {
      costs: [{ wilayaCode: 16, cost: 450 }],
    })
    expect(toastMock.success).toHaveBeenCalledWith('Delivery fees saved')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled())
  })

  it('blocks save on an invalid cost and resets back to the saved values', async () => {
    render(<WilayaSettings />)
    const alger = await screen.findByLabelText('Delivery fee for Alger')

    fireEvent.change(alger, { target: { value: '-5' } })
    expect(screen.getByText('Invalid amount')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
    expect(alger).toHaveValue('400')
    expect(screen.getByText('No changes')).toBeInTheDocument()
  })

  it('applies a bulk value to all wilayas and filters the table', async () => {
    render(<WilayaSettings />)
    await screen.findByLabelText('Delivery fee for Alger')
    expect(screen.getAllByRole('row')).toHaveLength(70)

    fireEvent.change(screen.getByLabelText('Set for all'), { target: { value: '800' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply to all' }))
    expect(screen.getByText('69 changes')).toBeInTheDocument()
    expect(screen.getByLabelText('Delivery fee for Oran')).toHaveValue('800')
    expect(screen.getByLabelText('Delivery fee for Aflou')).toHaveValue('800')

    fireEvent.change(screen.getByLabelText('Search a wilaya'), { target: { value: 'aflou' } })
    expect(screen.getAllByRole('row')).toHaveLength(2)
    expect(screen.getByText('Aflou')).toBeInTheDocument()
  })
})
