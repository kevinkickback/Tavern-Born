import { fireEvent, screen } from '@testing-library/react'

export async function chooseWorkbenchOption(label: string, option: string | RegExp) {
  const group = screen.getByRole('group', { name: label })
  const current = group.querySelector('button[aria-label^="Change "]')
  if (current) fireEvent.click(current)
  const chooser = screen.getByRole('combobox', { name: label })
  fireEvent.keyDown(chooser, { key: 'Enter' })
  fireEvent.keyDown(await screen.findByRole('option', { name: option }), { key: 'Enter' })
}
