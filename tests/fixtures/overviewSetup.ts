import { fireEvent, screen, within } from '@testing-library/react'

export async function openOverviewSetupLink(name: RegExp) {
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
