import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { AnchoredHint } from '@/components/workspace/AnchoredHint'

afterEach(() => {
  cleanup()
  document.body.replaceChildren()
})

describe('AnchoredHint', () => {
  test('animates only once when its anchor temporarily disappears', async () => {
    const reference = document.createElement('button')
    document.body.append(reference)
    const position = { reference, gap: 12, placement: 'bottom' as const }
    const props = { width: 300, onDismiss: vi.fn() }
    const { rerender } = render(
      <AnchoredHint position={position} {...props}>
        Equipment hint
      </AnchoredHint>,
    )

    await waitFor(() =>
      expect(screen.getByText('Equipment hint').parentElement?.className).toContain(
        'animate-hint-bounce',
      ),
    )

    rerender(
      <AnchoredHint position={null} {...props}>
        Equipment hint
      </AnchoredHint>,
    )
    rerender(
      <AnchoredHint position={position} {...props}>
        Equipment hint
      </AnchoredHint>,
    )

    await waitFor(() => expect(screen.getByRole('status').className).not.toContain('invisible'))
    expect(screen.getByText('Equipment hint').parentElement?.className).not.toContain(
      'animate-hint-bounce',
    )
  })

  test('dismisses when its anchored action is performed', () => {
    const reference = document.createElement('button')
    document.body.append(reference)
    const onDismiss = vi.fn()

    render(
      <AnchoredHint
        position={{ reference, gap: 12, placement: 'bottom' }}
        width={300}
        onDismiss={onDismiss}
        dismissOnReferenceAction
      >
        Action hint
      </AnchoredHint>,
    )

    fireEvent.click(reference)

    expect(onDismiss).toHaveBeenCalledOnce()
  })
})
