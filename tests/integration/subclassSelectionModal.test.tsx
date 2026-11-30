import { cleanup, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { SubclassSelectionModal } from '@/components/modals/SubclassSelectionModal'

afterEach(cleanup)

vi.mock('@/components/modals/SelectionModal', () => ({
  SelectionModal: ({
    items,
    renderCard,
    getItemId,
    initialSelectedIds,
  }: {
    items: unknown[]
    renderCard: (item: unknown, isSelected: boolean) => ReactNode
    getItemId: (item: unknown) => string
    initialSelectedIds: string[]
  }) =>
    items.map((item) => {
      const selected = initialSelectedIds.includes(getItemId(item))
      return (
        <button key={getItemId(item)} type="button" aria-pressed={selected}>
          {renderCard(item, selected)}
        </button>
      )
    }),
}))

describe('SubclassSelectionModal', () => {
  test('renders formatted subclass summary entries', () => {
    const subclasses = [
      {
        name: 'Arcane Archer',
        shortName: 'Arcane Archer',
        source: 'XPHB',
        className: 'Fighter',
        classSource: 'XPHB',
        entries: ['{@i Deploy Magical Effects Through Enchanted Ammunition}'],
      },
    ]

    render(
      <SubclassSelectionModal
        open
        onOpenChange={vi.fn()}
        title="Choose Martial Archetype"
        subclasses={subclasses}
        onConfirm={vi.fn()}
      />,
    )

    expect(screen.getByText('Deploy Magical Effects Through Enchanted Ammunition')).toBeTruthy()
    expect(screen.queryByText(/\{@i/)).toBeNull()
  })

  test('initial selection requires the exact subclass printing', () => {
    const champion = { name: 'Champion', shortName: 'Champion', className: 'Fighter' }
    const current = { ...champion, source: 'XPHB' }
    const other = { ...champion, source: 'PHB' }
    const props = {
      open: true,
      onOpenChange: vi.fn(),
      title: 'Choose subclass',
      onConfirm: vi.fn(),
    }
    const { rerender } = render(
      <SubclassSelectionModal {...props} subclasses={[other]} selectedSubclass={current} />,
    )

    expect(screen.getByRole('button', { name: /Champion PHB/ }).getAttribute('aria-pressed')).toBe(
      'false',
    )
    rerender(
      <SubclassSelectionModal
        {...props}
        subclasses={[other, current]}
        selectedSubclass={current}
      />,
    )
    expect(screen.getByRole('button', { name: /Champion XPHB/ }).getAttribute('aria-pressed')).toBe(
      'true',
    )
    expect(screen.getByRole('button', { name: /Champion PHB/ }).getAttribute('aria-pressed')).toBe(
      'false',
    )
  })

  test('distinguishes subclass names and sources containing literal separators', () => {
    const parent = { shortName: 'School', className: 'Fighter' }
    const other = { ...parent, name: 'School|Arc', source: 'BOOK' }
    const selected = { ...parent, name: 'School', source: 'Arc|BOOK' }
    render(
      <SubclassSelectionModal
        open
        onOpenChange={vi.fn()}
        title="Choose subclass"
        subclasses={[other, selected]}
        selectedSubclass={selected}
        onConfirm={vi.fn()}
      />,
    )

    expect(
      screen.getByRole('button', { name: /School\|Arc BOOK/ }).getAttribute('aria-pressed'),
    ).toBe('false')
    expect(
      screen.getByRole('button', { name: /School Arc\|BOOK/ }).getAttribute('aria-pressed'),
    ).toBe('true')
  })
})
