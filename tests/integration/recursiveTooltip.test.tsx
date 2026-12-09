import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { GameContent } from '@/components/editor/GameContent'
import { RenderedEntryWithTooltip } from '@/components/editor/RenderedEntryWithTooltip'
import { RulesPreviewManager } from '@/components/editor/RulesPreviewManager'
import { getRulesPreviewDescriptor } from '@/components/editor/rulesPreviewReferences'
import { parseConditions, parseTrapHazards } from '@/lib/5etools/parsers'
import { buildRecursiveLookup } from '@/lib/renderer/recursiveTooltip'
import { SpellNameTooltip } from '@/pages/spells/components/SpellNameTooltip'
import {
  CharacterEditingContext,
  createCharacterEditingDraft,
} from '@/store/characterEditingContext'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Spell5e } from '@/types/5etools'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeGameDataFixture, makeSpellFixture } from '../fixtures/gameDataFixtures'

function renderWithManager(ui: React.ReactNode) {
  return render(<RulesPreviewManager>{ui}</RulesPreviewManager>)
}

describe('rules previews', () => {
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    useGameDataStore.setState({ gameData: null })
  })

  test('opens a loaded hazard and its exact disease reference through shared content', async () => {
    useGameDataStore.setState({
      gameData: makeGameDataFixture({
        trapHazards: parseTrapHazards({
          hazard: [
            {
              name: 'Bile Lichen',
              source: 'FRAiF',
              entries: ['See {@disease Lichen Plague|FRAiF}.'],
            },
          ],
        }),
        conditions: parseConditions({
          disease: [{ name: 'Lichen Plague', source: 'FRAiF', entries: ['Exact disease rules.'] }],
        }),
      }),
    })
    renderWithManager(<GameContent entry="Inspect {@hazard Bile Lichen|FRAiF}." />)
    fireEvent.mouseMove(screen.getByRole('button', { name: 'Bile Lichen' }))
    const hazard = await screen.findByRole('dialog', { name: 'Bile Lichen preview' })
    fireEvent.mouseMove(within(hazard).getByRole('button', { name: 'Lichen Plague' }))
    const disease = await screen.findByRole('dialog', { name: 'Lichen Plague preview' })
    expect(disease.textContent).toContain('Exact disease rules.')
    expect(disease.textContent).toContain('Disease')
  })

  test('uses the app game-data lookup through the canonical content component', () => {
    useGameDataStore.setState({
      gameData: makeGameDataFixture({
        conditions: [{ name: 'Prone', source: 'PHB', entries: ['Canonical preview text.'] }],
      }),
    })

    renderWithManager(<GameContent entry="The target is {@condition Prone|PHB}." />)
    fireEvent.mouseMove(screen.getByRole('button', { name: 'Prone' }))

    expect(screen.getByRole('dialog', { name: 'Prone preview' }).textContent).toContain(
      'Canonical preview text.',
    )
  })

  test('opens exact loaded feat and nested spell printings outside a revised character’s sources', async () => {
    const character = createCharacterEditingDraft(
      makeCharacterFixture({ originSystem: '2024', allowedSources: ['XPHB'] }),
    )
    useGameDataStore.setState({
      gameData: makeGameDataFixture({
        feats: [
          { name: 'Alert', source: 'PHB', entries: ['Classic detail. See {@spell light}.'] },
          { name: 'Alert', source: 'XPHB', entries: ['Revised detail.'] },
        ],
        spells: [
          makeSpellFixture({ name: 'Light', source: 'PHB', entries: ['Classic light.'] }),
          makeSpellFixture({ name: 'Light', source: 'XPHB', entries: ['Revised light.'] }),
        ],
      }),
    })
    renderWithManager(
      <CharacterEditingContext.Provider value={character}>
        <GameContent entry="Read {@feat Alert| |2014 Alert}." />
      </CharacterEditingContext.Provider>,
    )

    fireEvent.mouseMove(screen.getByRole('button', { name: '2014 Alert' }))
    const alert = await screen.findByRole('dialog', { name: 'Alert preview' })
    expect(alert.textContent).toContain('Feat • PHB')
    expect(alert.textContent).toContain('Classic detail.')
    fireEvent.mouseMove(within(alert).getByRole('button', { name: 'light' }))
    const light = await screen.findByRole('dialog', { name: 'Light preview' })
    expect(light.textContent).toContain('Casting Time:')
    expect(light.textContent).toContain('Classic light.')
  })

  test('keeps class feature level in the preview identity for explicit caller lookups', () => {
    const extraAttack = {
      name: 'Extra Attack',
      source: 'PHB',
      className: 'Fighter',
      classSource: 'PHB',
    }
    const fifthLevel = { ...extraAttack, level: 5, entries: ['The fifth-level feature.'] }
    const eleventhLevel = { ...extraAttack, level: 11, entries: ['The eleventh-level feature.'] }
    useGameDataStore.setState({
      gameData: makeGameDataFixture({
        classFeatures: [fifthLevel, eleventhLevel],
      }),
    })
    const scopedLookup = buildRecursiveLookup({ classFeatures: [fifthLevel] })
    renderWithManager(
      <GameContent
        recursiveLookup={scopedLookup}
        entry="{@classFeature Extra Attack|Fighter||5||Level 5}, {@classFeature Extra Attack|Fighter||11||Level 11}, or {@classFeature Extra Attack|Fighter||bad||Bad level}."
      />,
    )

    const levelFiveTag = screen.getByRole('button', { name: 'Level 5' })
    const levelElevenTag = screen.getByRole('button', { name: 'Level 11' })
    const levelFivePreview = getRulesPreviewDescriptor(levelFiveTag, scopedLookup)
    const levelElevenPreview = getRulesPreviewDescriptor(levelElevenTag, scopedLookup)
    expect(levelFivePreview?.recursiveLookup).toBe(levelElevenPreview?.recursiveLookup)

    fireEvent.mouseMove(levelFiveTag)
    expect(screen.getByRole('dialog', { name: 'Extra Attack preview' }).textContent).toContain(
      'The fifth-level feature.',
    )
    fireEvent.mouseMove(levelElevenTag)
    expect(screen.getByRole('dialog', { name: 'Extra Attack preview' }).textContent).toContain(
      'The eleventh-level feature.',
    )
    fireEvent.mouseMove(screen.getByRole('button', { name: 'Bad level' }))
    expect(screen.getByRole('dialog', { name: 'Extra Attack preview' }).textContent).toContain(
      'No description available.',
    )
  })

  test('uses hover intent and rolls the two-preview chain without replacing its active parent', async () => {
    const recursiveLookup = buildRecursiveLookup({
      conditions: [
        { name: 'First', source: 'PHB', entries: ['First points to {@condition Second|PHB}.'] },
        { name: 'Second', source: 'PHB', entries: ['Second points to {@condition Third|PHB}.'] },
        { name: 'Third', source: 'PHB', entries: ['Short third details.'] },
      ],
    })

    renderWithManager(
      <RenderedEntryWithTooltip
        entry="Start with {@condition First|PHB}."
        recursiveLookup={recursiveLookup}
      />,
    )

    const firstTrigger = screen.getByRole('button', { name: 'First' })
    fireEvent.mouseMove(firstTrigger)
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(firstTrigger.getAttribute('data-rules-preview-active')).toBe('true')
    const firstPreview = screen.getByRole('dialog', { name: 'First preview' })

    fireEvent.mouseMove(screen.getByRole('button', { name: 'Second' }))
    expect(screen.queryByRole('dialog', { name: 'Second preview' })).toBeNull()
    const secondPreview = await screen.findByRole('dialog', { name: 'Second preview' })
    expect(screen.getAllByRole('dialog')).toHaveLength(2)
    expect(screen.getByRole('dialog', { name: 'First preview' })).toBe(firstPreview)
    expect(secondPreview.textContent).toContain('Second points to Third.')

    fireEvent.mouseMove(within(secondPreview).getByRole('button', { name: 'Third' }))
    const thirdPreview = await screen.findByRole('dialog', { name: 'Third preview' })
    expect(screen.getAllByRole('dialog')).toHaveLength(2)
    expect(screen.queryByRole('dialog', { name: 'First preview' })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Second preview' })).toBe(secondPreview)
    expect(thirdPreview).toBe(firstPreview)
  })

  test('keeps one global pin with a bounded two-level transient chain', async () => {
    const recursiveLookup = buildRecursiveLookup({
      conditions: [
        { name: 'First', source: 'PHB', entries: ['See {@condition Second|PHB}.'] },
        { name: 'Second', source: 'PHB', entries: ['See {@condition Fourth|PHB}.'] },
        { name: 'Third', source: 'PHB', entries: ['Third details.'] },
        { name: 'Fourth', source: 'PHB', entries: ['Fourth details.'] },
      ],
    })

    renderWithManager(
      <>
        <RenderedEntryWithTooltip
          entry="Start with {@condition First|PHB}."
          recursiveLookup={recursiveLookup}
        />
        <RenderedEntryWithTooltip
          entry="Or inspect {@condition Third|PHB}."
          recursiveLookup={recursiveLookup}
        />
      </>,
    )

    fireEvent.mouseMove(screen.getByRole('button', { name: 'First' }))
    const firstPreview = screen.getByRole('dialog', { name: 'First preview' })
    fireEvent.click(within(firstPreview).getByTitle('Pin tooltip'))

    const pinnedFirst = screen.getByRole('dialog', { name: 'First preview' })
    expect(within(pinnedFirst).getByTitle('Unpin tooltip')).toBeTruthy()

    fireEvent.mouseMove(screen.getByRole('button', { name: 'Third' }))
    expect(screen.getAllByRole('dialog')).toHaveLength(2)
    expect(screen.getByRole('dialog', { name: 'First preview' })).toBeTruthy()
    const thirdPreview = screen.getByRole('dialog', { name: 'Third preview' })
    expect(within(thirdPreview).getByTitle('Pin tooltip')).toBeTruthy()

    fireEvent.mouseMove(screen.getByRole('button', { name: 'Second' }))
    await screen.findByRole('dialog', { name: 'Second preview' })
    expect(screen.getAllByRole('dialog')).toHaveLength(2)
    expect(screen.queryByRole('dialog', { name: 'Third preview' })).toBeNull()
    const secondPreview = screen.getByRole('dialog', { name: 'Second preview' })

    fireEvent.mouseMove(within(secondPreview).getByRole('button', { name: 'Fourth' }))
    await screen.findByRole('dialog', { name: 'Fourth preview' })
    expect(screen.getAllByRole('dialog')).toHaveLength(3)
    expect(screen.getByRole('dialog', { name: 'First preview' })).toBeTruthy()
    expect(screen.getByRole('dialog', { name: 'Second preview' })).toBe(secondPreview)

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Fourth preview' })).toBeNull()
    expect(screen.getAllByRole('dialog')).toHaveLength(2)

    fireEvent.click(within(secondPreview).getByTitle('Pin tooltip'))
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(screen.queryByRole('dialog', { name: 'First preview' })).toBeNull()
    expect(
      within(screen.getByRole('dialog', { name: 'Second preview' })).getByTitle('Unpin tooltip'),
    ).toBeTruthy()
  })

  test('keeps a pinned snapshot after its virtualized source unmounts', () => {
    const recursiveLookup = buildRecursiveLookup({
      conditions: [{ name: 'Prone', source: 'PHB', entries: ['Persistent details.'] }],
    })
    const view = renderWithManager(
      <RenderedEntryWithTooltip
        entry="Read {@condition Prone|PHB}."
        recursiveLookup={recursiveLookup}
      />,
    )

    fireEvent.mouseMove(screen.getByRole('button', { name: 'Prone' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByTitle('Pin tooltip'))
    view.rerender(<RulesPreviewManager>{null}</RulesPreviewManager>)

    expect(screen.getByRole('dialog', { name: 'Prone preview' }).textContent).toContain(
      'Persistent details.',
    )
  })

  test('dismisses an unpinned transfer when the pointer next moves outside the chain', async () => {
    renderWithManager(
      <RenderedEntryWithTooltip
        entry="Read {@condition Prone|PHB}."
        recursiveLookup={buildRecursiveLookup({
          conditions: [{ name: 'Prone', source: 'PHB', entries: ['Details.'] }],
        })}
      />,
    )

    fireEvent.mouseMove(screen.getByRole('button', { name: 'Prone' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByTitle('Pin tooltip'))
    fireEvent.click(screen.getByTitle('Unpin tooltip'))
    fireEvent.mouseMove(document.body)

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  test('opens from the keyboard, pins on activation, and closes in layers with Escape', async () => {
    const user = userEvent.setup()
    const recursiveLookup = buildRecursiveLookup({
      conditions: [
        { name: 'First', source: 'PHB', entries: ['See {@condition Second|PHB}.'] },
        { name: 'Second', source: 'PHB', entries: ['Second details.'] },
      ],
    })
    renderWithManager(
      <RenderedEntryWithTooltip
        entry="Read {@condition First|PHB}."
        recursiveLookup={recursiveLookup}
      />,
    )

    const trigger = screen.getByRole('button', { name: 'First' })
    await user.tab()
    expect(document.activeElement).toBe(trigger)
    expect(screen.getByRole('dialog', { name: 'First preview' })).toBeTruthy()

    await user.keyboard('{Enter}')
    expect(document.activeElement).toBe(screen.getByTitle('Unpin tooltip'))
    fireEvent.mouseMove(screen.getByRole('button', { name: 'Second' }))
    await screen.findByRole('dialog', { name: 'Second preview' })
    expect(screen.getAllByRole('dialog')).toHaveLength(2)

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Second preview' })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'First preview' })).toBeTruthy()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  test('dismisses a keyboard-opened preview chain after focus leaves it', async () => {
    const recursiveLookup = buildRecursiveLookup({
      conditions: [
        { name: 'First', source: 'PHB', entries: ['See {@condition Second|PHB}.'] },
        { name: 'Second', source: 'PHB', entries: ['Second details.'] },
      ],
    })
    renderWithManager(
      <>
        <RenderedEntryWithTooltip
          entry="Read {@condition First|PHB}."
          recursiveLookup={recursiveLookup}
        />
        <button type="button">Outside</button>
      </>,
    )

    fireEvent.focus(screen.getByRole('button', { name: 'First' }))
    const innerTrigger = within(screen.getByRole('dialog', { name: 'First preview' })).getByRole(
      'button',
      { name: 'Second' },
    )
    fireEvent.focus(innerTrigger)
    expect(screen.getByRole('dialog', { name: 'Second preview' })).toBeTruthy()

    const outside = screen.getByRole('button', { name: 'Outside' })
    fireEvent.blur(innerTrigger, { relatedTarget: outside })
    fireEvent.focus(outside)

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  test('dismisses an unpinned preview when its source is removed', async () => {
    const recursiveLookup = buildRecursiveLookup({
      conditions: [{ name: 'Prone', source: 'PHB', entries: ['Details.'] }],
    })
    const view = renderWithManager(
      <RenderedEntryWithTooltip
        entry="Read {@condition Prone|PHB}."
        recursiveLookup={recursiveLookup}
      />,
    )

    fireEvent.mouseMove(screen.getByRole('button', { name: 'Prone' }))
    expect(screen.getByRole('dialog', { name: 'Prone preview' })).toBeTruthy()
    view.rerender(<RulesPreviewManager>{null}</RulesPreviewManager>)
    fireEvent(window, new Event('resize'))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  test('leaves Escape handling to an ordinary modal', () => {
    renderWithManager(
      <>
        <RenderedEntryWithTooltip
          entry="Read {@condition Prone|PHB}."
          recursiveLookup={buildRecursiveLookup({
            conditions: [{ name: 'Prone', source: 'PHB', entries: ['Details.'] }],
          })}
        />
        <div role="dialog" aria-label="Editor modal">
          <button type="button">Modal action</button>
        </div>
      </>,
    )

    fireEvent.mouseMove(screen.getByRole('button', { name: 'Prone' }))
    const modalAction = screen.getByRole('button', { name: 'Modal action' })
    modalAction.focus()
    fireEvent.keyDown(modalAction, { key: 'Escape' })

    expect(screen.getByRole('dialog', { name: 'Prone preview' })).toBeTruthy()
  })

  test('returns focus to the source after pinning a transient preview', () => {
    renderWithManager(
      <RenderedEntryWithTooltip
        entry="Read {@condition Prone|PHB}."
        recursiveLookup={buildRecursiveLookup({
          conditions: [{ name: 'Prone', source: 'PHB', entries: ['Details.'] }],
        })}
      />,
    )

    const source = screen.getByRole('button', { name: 'Prone' })
    source.focus()
    fireEvent.mouseMove(source)
    fireEvent.click(within(screen.getByRole('dialog')).getByTitle('Pin tooltip'))
    fireEvent.keyDown(document.activeElement ?? document, { key: 'Escape' })

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(source)
  })

  test('uses the same manager for spell-name previews and their references', async () => {
    const spell = {
      name: 'Root Spell',
      source: 'PHB',
      level: 1,
      school: 'E',
      time: [],
      duration: [],
      components: {},
      range: { type: 'special' },
      entries: ['The spell causes the {@condition Prone|PHB} condition.'],
    } as Spell5e
    const recursiveLookup = buildRecursiveLookup({
      spells: [spell],
      conditions: [{ name: 'Prone', source: 'PHB', entries: ['Prone details.'] }],
    })

    renderWithManager(
      <SpellNameTooltip name={spell.name} spell={spell} recursiveLookup={recursiveLookup} />,
    )
    fireEvent.mouseEnter(screen.getByText('Root Spell'))
    expect(screen.getByRole('dialog', { name: 'Root Spell preview' })).toBeTruthy()

    fireEvent.mouseMove(screen.getByRole('button', { name: 'Prone' }))
    await screen.findByRole('dialog', { name: 'Prone preview' })
    expect(screen.getAllByRole('dialog')).toHaveLength(2)
    expect(screen.getByRole('dialog', { name: 'Root Spell preview' })).toBeTruthy()
    expect(screen.getByRole('dialog', { name: 'Prone preview' }).textContent).toContain(
      'Prone details.',
    )
  })

  test('keeps a spell preview open while the pointer remains on its trigger', () => {
    vi.useFakeTimers()
    const spell = {
      name: 'Shield',
      source: 'PHB',
      level: 1,
      school: 'A',
      time: [],
      duration: [],
      range: { type: 'special' },
      entries: ['A protective spell.'],
    } as Spell5e

    renderWithManager(
      <SpellNameTooltip
        name={spell.name}
        spell={spell}
        recursiveLookup={buildRecursiveLookup({ spells: [spell] })}
      />,
    )

    const trigger = screen.getByRole('button', { name: 'Shield' })
    fireEvent.mouseEnter(trigger)
    fireEvent.mouseMove(trigger)
    act(() => vi.advanceTimersByTime(250))

    expect(screen.getByRole('dialog', { name: 'Shield preview' })).toBeTruthy()
  })

  test('renders canonical spell casing instead of a lowercase stored reference', () => {
    const spell = {
      name: "Melf's Acid Arrow",
      source: 'PHB',
      level: 2,
      school: 'E',
      time: [],
      range: { type: 'special' },
      duration: [],
      entries: [],
    } as Spell5e

    renderWithManager(
      <SpellNameTooltip
        name="melf's acid arrow"
        spell={spell}
        recursiveLookup={buildRecursiveLookup({ spells: [spell] })}
      />,
    )

    expect(screen.getByText("Melf's Acid Arrow")).toBeTruthy()
    expect(screen.queryByText("melf's acid arrow")).toBeNull()
  })
})
