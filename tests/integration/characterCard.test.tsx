import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'
import { CharacterCard } from '@/components/character/CharacterCard'
import { makeCharacterFixture } from '../fixtures/characterFixtures'

describe('CharacterCard', () => {
  test('exposes named actions and keeps export/delete clicks from opening the character', async () => {
    const user = userEvent.setup()
    const character = makeCharacterFixture({
      id: 'card-actions',
      name: 'Accessible Hero',
      race: 'Elf',
      subrace: 'High Elf',
      portrait: '/assets/images/characters/placeholder_char_card.jpg',
    })
    const onLoad = vi.fn()
    const onDelete = vi.fn()
    const onExport = vi.fn()
    const onDuplicate = vi.fn()

    const { container } = render(
      <CharacterCard
        character={character}
        onLoad={onLoad}
        onDelete={onDelete}
        onExport={onExport}
        onDuplicate={onDuplicate}
      />,
    )

    expect(
      screen.getByRole('img', { name: 'Accessible Hero portrait' }).getAttribute('src'),
    ).toContain('placeholder_char_card.jpg')
    expect(screen.getByText('Level 1').textContent).toBe('Level 1')
    expect(screen.getByText('Elf')).toBeTruthy()
    expect(screen.queryByText(/High Elf/)).toBeNull()
    const edition = screen.getByTitle('5e Legacy (2014)')
    expect(edition.textContent).toBe('5e (2014)')
    expect(edition.parentElement?.firstElementChild).toBe(edition)
    expect(screen.queryByLabelText(/Additional content/)).toBeNull()
    const favorite = screen.getByRole('button', { name: 'Favorite Accessible Hero' })
    await user.click(favorite)
    expect(favorite.getAttribute('aria-pressed')).toBe('true')
    expect(onLoad).not.toHaveBeenCalled()
    await user.click(favorite)
    const detailIcons = container.querySelectorAll('[data-slot="character-card-detail-icon"]')
    expect(detailIcons).toHaveLength(3)
    for (const icon of detailIcons) {
      expect(icon.getAttribute('class')).toContain('text-primary')
      expect(icon.getAttribute('class')).not.toContain('dark:text-accent-foreground')
    }

    await user.hover(screen.getByRole('button', { name: 'Export Accessible Hero' }))
    expect((await screen.findByRole('tooltip')).textContent).toBe('Export character')

    await user.click(screen.getByRole('button', { name: 'Export Accessible Hero' }))
    expect(onExport).toHaveBeenCalledWith(character)
    expect(onLoad).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Duplicate Accessible Hero' }))
    expect(onDuplicate).toHaveBeenCalledWith(character)
    expect(onLoad).not.toHaveBeenCalled()

    expect(screen.queryByRole('button', { name: /template/i })).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Delete Accessible Hero' }))
    expect(onDelete).toHaveBeenCalledWith('card-actions')
    expect(onLoad).not.toHaveBeenCalled()

    const actionArea = container.querySelector('[data-slot="character-card-actions"]')!
    await user.click(actionArea)
    expect(onLoad).not.toHaveBeenCalled()

    await user.click(screen.getByRole('heading', { name: 'Accessible Hero' }))
    expect(onLoad).toHaveBeenCalledWith(
      'card-actions',
      screen.getByRole('button', { name: /^Accessible Hero$/ }),
    )
  })

  test('selection mode replaces actions with a named checkbox and routes card clicks to selection', async () => {
    const user = userEvent.setup()
    const character = makeCharacterFixture({ id: 'card-select', name: 'Selected Hero' })
    const onLoad = vi.fn()
    const onToggleSelect = vi.fn()

    render(
      <CharacterCard
        character={character}
        onLoad={onLoad}
        onDelete={vi.fn()}
        onExport={vi.fn()}
        onDuplicate={vi.fn()}
        selectionMode
        isSelected
        onToggleSelect={onToggleSelect}
      />,
    )

    const checkbox = screen.getByRole('checkbox', { name: 'Select Selected Hero' })
    expect(checkbox.getAttribute('data-state')).toBe('checked')
    expect(screen.queryByRole('button', { name: 'Export Selected Hero' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Delete Selected Hero' })).toBeNull()

    await user.click(checkbox)
    expect(onToggleSelect).toHaveBeenCalledWith('card-select')
    expect(onLoad).not.toHaveBeenCalled()

    await user.click(screen.getByRole('heading', { name: 'Selected Hero' }))
    expect(onToggleSelect).toHaveBeenCalledTimes(2)
    expect(onLoad).not.toHaveBeenCalled()
  })

  test('shows compact information for saved choices missing from the active catalog', async () => {
    const user = userEvent.setup()
    render(
      <CharacterCard
        character={makeCharacterFixture({ name: 'Expanded Hero', originSystem: '2024' })}
        onLoad={vi.fn()}
        onDelete={vi.fn()}
        onExport={vi.fn()}
        onDuplicate={vi.fn()}
        usesAdditionalContent
      />,
    )

    const accessibleText = screen.getByText(
      /^Additional content\. This character has saved choices/,
    )
    const indicator = accessibleText.closest('[data-slot="tooltip-trigger"]') as HTMLElement
    const edition = screen.getByTitle('5.5e Revised (2024)')
    expect(edition.textContent).toBe('5.5e (2024)')
    expect(indicator.nextElementSibling).toBe(edition)
    expect(indicator.className).toContain('rounded-md')
    expect(indicator.className).toContain('bg-primary/85')
    expect(accessibleText.className).toContain('sr-only')

    await user.hover(indicator)
    expect((await screen.findByRole('tooltip')).textContent).toContain(
      'missing from the current game data',
    )
  })
})
