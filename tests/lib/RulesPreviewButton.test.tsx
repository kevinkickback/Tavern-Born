import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { RulesPreviewButton } from '@/components/editor/RulesPreviewButton'
import type { RulesPreviewDescriptor } from '@/components/editor/rulesPreviewState'
import { buildRecursiveLookup } from '@/lib/renderer/recursiveTooltip'

const manager = vi.hoisted(() => ({
  cancelClose: vi.fn(),
  dismissPreview: vi.fn(),
  openPreview: vi.fn(),
  pinPreview: vi.fn(),
  scheduleClose: vi.fn(),
}))
vi.mock('@/components/editor/RulesPreviewManager', () => ({ useRulesPreview: () => manager }))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
test('lazy preview content stays unbuilt during list renders and resolves for hover, focus and keyboard pinning', () => {
  const descriptor: RulesPreviewDescriptor = {
    kind: 'generic',
    key: 'test',
    title: 'Lazy feat',
    html: 'Original preview text.',
    recursiveLookup: buildRecursiveLookup({}),
  }
  const factory = vi.fn(() => ({ ...descriptor }))
  const select = vi.fn()
  const { rerender, unmount } = render(
    <RulesPreviewButton descriptor={factory} onSelect={select} dismissWithTrigger>
      Lazy feat
    </RulesPreviewButton>,
  )
  rerender(
    <RulesPreviewButton descriptor={factory} onSelect={select} dismissWithTrigger>
      Lazy feat
    </RulesPreviewButton>,
  )
  expect(factory).not.toHaveBeenCalled()
  const button = screen.getByRole('button', { name: 'Lazy feat' })
  fireEvent.mouseEnter(button)
  expect(manager.openPreview).toHaveBeenLastCalledWith(descriptor, button)
  fireEvent.focus(button)
  expect(manager.openPreview).toHaveBeenCalledTimes(2)
  fireEvent.keyDown(button, { key: 'Enter' })
  expect(manager.pinPreview).toHaveBeenLastCalledWith(descriptor, button, true)
  expect(select).toHaveBeenCalledTimes(1)
  fireEvent.mouseLeave(button)
  expect(manager.scheduleClose).toHaveBeenCalledTimes(1)
  const pinned = manager.pinPreview.mock.calls[manager.pinPreview.mock.calls.length - 1][0]
  fireEvent.mouseEnter(button)
  expect(manager.openPreview.mock.calls[manager.openPreview.mock.calls.length - 1][0]).toBe(pinned)
  expect(factory).toHaveBeenCalledTimes(1)
  unmount()
  expect(factory).toHaveBeenCalledTimes(1)
  expect(manager.dismissPreview.mock.calls[manager.dismissPreview.mock.calls.length - 1][0]).toBe(
    pinned,
  )
})
