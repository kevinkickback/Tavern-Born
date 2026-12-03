import { fireEvent, screen, within } from '@testing-library/react'
import { vi } from 'vitest'

export async function openOverviewSetupLink(name: RegExp) {
  await vi.dynamicImportSettled()
  const attention = within(await screen.findByTestId('overview-attention'))
  const previewLink = attention.queryByRole('link', { name })
  if (previewLink) {
    fireEvent.click(previewLink)
    return
  }

  fireEvent.click(attention.getByRole('button', { name: /^View all \d+ actions$/ }))
  const setup = within(await screen.findByRole('dialog', { name: 'Character setup' }))
  fireEvent.click(setup.getByRole('link', { name }))
}

export async function openBuildChoice(label: string) {
  const matches = (button: Element | null) => {
    const name = button?.getAttribute('aria-label')
    return name === `Select ${label}` || name === `Change ${label}`
  }
  const focused = document.activeElement
  const action = matches(focused) ? focused : (await screen.findAllByRole('button')).find(matches)
  if (!action) throw new Error(`Build has no editor for ${label}`)
  fireEvent.click(action)
  await vi.dynamicImportSettled()
  return screen.findByRole('dialog')
}
