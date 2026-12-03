import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { SplitPane } from '@/components/ui/SplitPane'

describe('SplitPane responsive navigation', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  test('provides a compact pane switcher without changing desktop collapse preferences', async () => {
    const user = userEvent.setup()
    const onLeftCollapsedChange = vi.fn()
    const onRightCollapsedChange = vi.fn()
    const { container } = render(
      <SplitPane
        left={<div>Inventory content</div>}
        right={<div>Item detail content</div>}
        leftCollapsed={false}
        rightCollapsed={false}
        onLeftCollapsedChange={onLeftCollapsedChange}
        onRightCollapsedChange={onRightCollapsedChange}
        rightFixedWidth="24rem"
        compactLeftLabel="Inventory"
        compactRightLabel="Item details"
      />,
    )

    const splitPane = container.querySelector('[data-slot="split-pane"]')
    const paneSwitcher = screen.getByRole('tablist', { name: 'Workspace pane' })
    const inventoryTab = screen.getByRole('tab', { name: 'Inventory' })
    const detailsTab = screen.getByRole('tab', { name: 'Item details' })

    expect(splitPane?.className).toContain('@container')
    expect(paneSwitcher.className).toContain('@min-[840px]:hidden')
    expect(inventoryTab.getAttribute('aria-selected')).toBe('true')

    await user.click(detailsTab)

    expect(detailsTab.getAttribute('aria-selected')).toBe('true')
    expect(inventoryTab.getAttribute('aria-selected')).toBe('false')
    expect(onLeftCollapsedChange).not.toHaveBeenCalled()
    expect(onRightCollapsedChange).not.toHaveBeenCalled()
    const inventory = screen.getByText('Inventory content').closest('[data-slot="split-pane-left"]')
    const details = screen
      .getByText('Item detail content')
      .closest('[data-slot="split-pane-right"]')
    expect(inventory?.classList.contains('hidden')).toBe(true)
    expect(details?.classList.contains('flex')).toBe(true)
    expect(details?.classList.contains('hidden')).toBe(false)
  })

  test('keeps the other desktop pane open when details are collapsed', () => {
    render(
      <SplitPane
        left={<div>Workbench content</div>}
        right={<div>Detail content</div>}
        leftCollapsed={false}
        rightCollapsed={true}
        onLeftCollapsedChange={vi.fn()}
        onRightCollapsedChange={vi.fn()}
        leftWidth="24rem"
      />,
    )

    expect(
      screen.getByRole('button', { name: 'Expand details panel' }).hasAttribute('disabled'),
    ).toBe(false)
    expect(
      screen.getByRole('button', { name: 'Collapse list panel' }).hasAttribute('disabled'),
    ).toBe(true)
  })
})
