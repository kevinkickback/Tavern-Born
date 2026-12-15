import { invoke } from '@tauri-apps/api/core'
import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { openTauriExternalLink } from '@/components/layout/tauriExternalLinks'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => undefined) }))

beforeEach(() => {
  document.addEventListener('click', openTauriExternalLink)
})

afterEach(() => {
  document.removeEventListener('click', openTauriExternalLink)
  cleanup()
  vi.clearAllMocks()
})

test('routes a targeted external link to the system browser before WebKit navigation', () => {
  const url = 'https://github.com/kevinkickback/Tavern-Born'
  render(
    <a href={url} target="_blank" rel="noreferrer">
      <span>GitHub Repository</span>
    </a>,
  )
  const label = screen.getByText('GitHub Repository')
  const click = createEvent.click(label)
  fireEvent(label, click)
  expect(click.defaultPrevented).toBe(true)
  expect(invoke).toHaveBeenCalledExactlyOnceWith('open_external_link', { url })
})

test('leaves in-app navigation and downloads with their usual handlers', () => {
  render(
    <>
      <a href="#history">History</a>
      <a href="https://example.com/report" download target="_blank" rel="noreferrer">
        Download
      </a>
    </>,
  )
  for (const label of ['History', 'Download']) {
    const link = screen.getByRole('link', { name: label })
    const click = createEvent.click(link)
    fireEvent(link, click)
    expect(click.defaultPrevented).toBe(false)
  }
  expect(invoke).not.toHaveBeenCalled()
})
