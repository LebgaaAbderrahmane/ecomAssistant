import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Button, IconButton, Input, StatusBadge } from '../src/components/primitives/index.js'

describe('primitives', () => {
  it('renders a button and fires click', () => {
    const onClick = vi.fn()
    render(<Button onClick={onClick}>Save</Button>)
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('disables buttons while loading', () => {
    render(<Button loading>Saving</Button>)
    expect(screen.getByRole('button', { name: 'Saving' })).toBeDisabled()
  })

  it('requires an accessible name for icon buttons', () => {
    render(
      <IconButton aria-label="Open menu">
        <span aria-hidden>X</span>
      </IconButton>,
    )
    expect(screen.getByRole('button', { name: 'Open menu' })).toBeInTheDocument()
  })

  it('links input labels and error messages', () => {
    render(<Input label="Email" error="Invalid email" />)
    const input = screen.getByLabelText(/Email/)
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAccessibleDescription('Invalid email')
  })

  it('renders status badges with labels', () => {
    render(<StatusBadge status="confirmed" label="Confirmed" />)
    expect(screen.getByText('Confirmed')).toBeInTheDocument()
  })
})
