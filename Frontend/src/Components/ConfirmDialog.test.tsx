import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { ConfirmDialog } from './ConfirmDialog'

describe('ConfirmDialog', () => {
  const baseProps = {
    title: 'Delete chat',
    message: 'This cannot be undone.',
    onConfirm: vi.fn(),
    onCancel: vi.fn(),
  }

  it('renders nothing when closed', () => {
    const { container } = render(<ConfirmDialog {...baseProps} isOpen={false} />)

    expect(container).toBeEmptyDOMElement()
  })

  it('renders the title and message when open', () => {
    render(<ConfirmDialog {...baseProps} isOpen />)

    expect(screen.getByText('Delete chat')).toBeInTheDocument()
    expect(screen.getByText('This cannot be undone.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
  })

  it('calls the matching handler when buttons are clicked', () => {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()

    render(
      <ConfirmDialog
        {...baseProps}
        isOpen
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('supports custom labels', () => {
    render(
      <ConfirmDialog
        {...baseProps}
        isOpen
        confirmLabel="Yes, delete"
        cancelLabel="Keep it"
      />,
    )

    expect(
      screen.getByRole('button', { name: 'Yes, delete' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Keep it' })).toBeInTheDocument()
  })
})
