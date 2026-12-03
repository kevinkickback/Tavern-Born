import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { SelectionModal } from '@/components/modals/SelectionModal'

interface TestItem {
  id: string
  name: string
}

const items: TestItem[] = Array.from({ length: 500 }, (_, index) => ({
  id: String(index),
  name: `Item ${index}`,
}))

describe('SelectionModal', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  test('virtualizes the complete result set without incremental loading', async () => {
    const renderCard = vi.fn((item: TestItem) => <span>{item.name}</span>)

    render(
      <SelectionModal
        open={true}
        onOpenChange={vi.fn()}
        title="Select an item"
        items={items}
        getItemId={(item) => item.id}
        renderCard={renderCard}
        matchItem={(item, search) => item.name.toLowerCase().includes(search.toLowerCase())}
        onConfirm={vi.fn()}
      />,
    )

    await waitFor(() => expect(renderCard).toHaveBeenCalled())
    expect(renderCard.mock.calls.length).toBeLessThan(25)
    expect(renderCard.mock.calls[0][0]).toEqual(items[0])

    const fullList = document.querySelector<HTMLElement>('[data-selection-list-size="500"]')
    expect(fullList).toBeTruthy()
    expect(Number.parseFloat(fullList?.style.height ?? '0')).toBeGreaterThan(50_000)

    fireEvent.change(screen.getByRole('textbox', { name: 'Search select an item' }), {
      target: { value: 'Item 499' },
    })

    const filteredList = document.querySelector<HTMLElement>('[data-selection-list-size="1"]')
    expect(filteredList).toBeTruthy()
  })

  test('preserves selected values when confirming', async () => {
    const onConfirm = vi.fn()

    render(
      <SelectionModal
        open={true}
        onOpenChange={vi.fn()}
        title="Select an item"
        items={items}
        getItemId={(item) => item.id}
        renderCard={(item) => <span>{item.name}</span>}
        matchItem={(item, search) => item.name.toLowerCase().includes(search.toLowerCase())}
        initialSelectedIds={['499']}
        onConfirm={onConfirm}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith(['499'], [items[499]], {}))
  })

  test('reopens with all four saved picks first and keeps list order stable while editing', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.hasAttribute('data-selection-scroll-container') ? 600 : 148
    })
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800)
    const onConfirm = vi.fn()
    const picker = (open: boolean, initialSelectedIds?: string[]) => (
      <SelectionModal
        open={open}
        onOpenChange={vi.fn()}
        title="Choose options"
        items={items}
        getItemId={(item) => item.id}
        renderCard={(item) => <span>{item.name}</span>}
        matchItem={(item, search) => item.name.includes(search)}
        categories={[{ key: 'all', label: 'selections', max: 4, test: () => true }]}
        initialSelectedIds={initialSelectedIds}
        onConfirm={onConfirm}
      />
    )
    const { rerender } = render(picker(true))
    const itemNames = () =>
      screen.getAllByRole('button', { name: /^Item \d+$/ }).map((button) => button.textContent)
    expect(itemNames()[0]).toBe('Item 0')
    rerender(picker(false))
    rerender(picker(true, ['499', '498', '497', '496']))
    const ordered = ['Item 496', 'Item 497', 'Item 498', 'Item 499', 'Item 0']
    expect(itemNames().slice(0, 5)).toEqual(ordered)
    fireEvent.click(screen.getByRole('button', { name: 'Item 496' }))
    fireEvent.click(screen.getByRole('button', { name: 'Item 0' }))
    expect(itemNames().slice(0, 5)).toEqual(ordered)
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(onConfirm.mock.calls[0][1]).toEqual([items[0], items[497], items[498], items[499]])
  })
})

test.each([
  false,
  true,
])('confirmation close is controlled explicitly while Cancel still dismisses (controller=%s)', (controlled) => {
  const calls: string[] = []
  render(
    <SelectionModal
      open
      onOpenChange={(open) => {
        if (!open) calls.push('close')
      }}
      title="Choose setup"
      items={[]}
      getItemId={(item: TestItem) => item.id}
      renderCard={(item) => <span>{item.name}</span>}
      matchItem={() => true}
      closeOnConfirm={controlled ? false : undefined}
      onConfirm={() => calls.push('confirm')}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
  expect(calls).toEqual(controlled ? ['confirm'] : ['confirm', 'close'])
  expect(screen.getByRole('dialog')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(calls).toEqual(controlled ? ['confirm', 'close'] : ['confirm', 'close', 'close'])
})
