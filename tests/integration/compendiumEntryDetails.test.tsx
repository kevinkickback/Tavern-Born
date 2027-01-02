import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, test } from 'vitest'
import type { CompendiumEntry } from '@/lib/compendiumEntries'
import { CompendiumEntryDetails } from '@/pages/compendium/CompendiumEntryDetails'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Creature5e, Item5e, Spell5e } from '@/types/5etools'
import { makeClassFixture } from '../fixtures/gameDataFixtures'

describe('CompendiumEntryDetails', () => {
  afterEach(() => {
    cleanup()
    useGameDataStore.setState({ gameData: null })
  })

  test('renders additional item entries before list-summary metadata', () => {
    const item = {
      name: 'Test Relic',
      source: 'TEST',
      type: 'W',
      additionalEntries: ['The relic reveals its full rules text.'],
    } as Item5e
    const entry = {
      id: 'item|test|test relic',
      name: item.name,
      source: item.source,
      type: 'Item',
      description: 'Wondrous Item',
      data: item,
    } as CompendiumEntry

    render(<CompendiumEntryDetails selectedEntry={entry} />)

    expect(screen.getByText('The relic reveals its full rules text.')).toBeTruthy()
    expect(screen.queryByText('Wondrous Item')).toBeNull()
  })

  test('does not present spell list metadata as rules prose', () => {
    const spell = {
      name: 'Test Spell',
      source: 'TEST',
      level: 1,
      school: 'E',
      time: [{ number: 1, unit: 'reaction' }],
      range: { type: 'point', distance: { type: 'self' } },
      duration: [{ type: 'timed', duration: { amount: 1, type: 'round' } }],
      entries: [],
    } as Spell5e
    const entry = {
      id: 'spell|test|test spell',
      name: spell.name,
      source: spell.source,
      type: 'Spell',
      description: 'Level 1 E',
      data: spell,
    } as CompendiumEntry

    const { rerender } = render(<CompendiumEntryDetails selectedEntry={entry} />)

    expect(screen.getByText('No description available for this entry.')).toBeTruthy()
    expect(screen.queryByText('Level 1 E')).toBeNull()
    expect(screen.getByText('Enchantment')).toBeTruthy()
    expect(screen.getByText('Reaction')).toBeTruthy()
    expect(screen.getByText('Self')).toBeTruthy()
    expect(screen.getByText('1 round')).toBeTruthy()
    rerender(
      <CompendiumEntryDetails
        selectedEntry={{
          ...entry,
          type: 'Spell',
          data: { ...spell, range: { type: 'cone', distance: { type: 'feet', amount: 15 } } },
        }}
      />,
    )
    expect(screen.getByText('15 feet')).toBeTruthy()
    rerender(
      <CompendiumEntryDetails
        selectedEntry={{
          ...entry,
          type: 'Spell',
          data: { ...spell, range: { type: 'sphere', distance: { type: 'miles', amount: 1 } } },
        }}
      />,
    )
    expect(screen.getByText('1 mile')).toBeTruthy()
  })

  test('renders complete native class traits and manual equipment together', () => {
    const data = makeClassFixture({
      startingProficiencies: {
        skills: [{ arcana: true, choose: { from: ['history', 'religion'], count: 1 } }],
        toolProficiencies: [{ "smith's tools": true, anyGamingSet: 2 }],
      },
      multiclassing: {
        requirements: { con: 13, or: [{ str: 13, int: 13 }, { dex: 13 }] },
        proficienciesGained: {
          skills: [{ medicine: true }],
          toolProficiencies: [{ anyMusicalInstrument: 1 }, { anyGamingSet: 1 }],
        },
      },
      startingEquipment: {
        default: ['Choose a harbor outfit.'],
        entries: ['Keep a family keepsake.'],
        goldAlternative: 'Roll starting gold manually.',
      },
      entries: ['A readable introduction.'],
      fluff: { entries: ['An inline class history.'] },
    })
    const entry: CompendiumEntry = {
      id: 'class|phb|wizard',
      name: data.name,
      source: data.source,
      type: 'Class',
      data,
    }
    const { container, rerender } = render(<CompendiumEntryDetails selectedEntry={entry} />)
    expect(container.textContent).toContain('ARCANA; Choose 1 from HISTORY, RELIGION')
    expect(container.textContent).toContain('Multiclass Skill Proficiencies: MEDICINE')
    expect(container.textContent).toContain('A readable introduction.')
    expect(container.textContent).toContain('An inline class history.')
    expect(container.textContent).toContain(
      'Constitution 13 and ((Strength 13 and Intelligence 13) or Dexterity 13)',
    )
    expect(container.textContent).toContain(
      "Tool Proficiencies: smith's tools, Choose 2 from gaming set",
    )
    expect(container.textContent).toContain(
      'Multiclass Tool Proficiencies: Choose 1 from musical instrument or gaming set',
    )
    for (const text of [
      'Choose a harbor outfit.',
      'Keep a family keepsake.',
      'Roll starting gold manually.',
    ])
      expect(screen.getByText(text)).toBeTruthy()
    rerender(
      <CompendiumEntryDetails
        selectedEntry={{
          ...entry,
          type: 'Class',
          data: {
            ...data,
            startingEquipment: { goldAlternative: 'Roll gold without a kit.' },
            startingProficiencies: { tools: ['Stale display tool'], toolProficiencies: [] },
          },
        }}
      />,
    )
    expect(screen.getByText('Roll gold without a kit.')).toBeTruthy()
    expect(screen.queryByText('Choose a harbor outfit.')).toBeNull()
    expect(container.textContent).not.toContain('Stale display tool')
  })

  test('renders creature statistics, traits, and actions', () => {
    const creature = {
      name: 'Wolf',
      source: 'MM',
      size: ['M'],
      type: 'beast',
      cr: '1/4',
      alignment: ['N'],
      ac: [13],
      hp: { average: 11, formula: '2d8 + 2' },
      speed: { walk: 40 },
      str: 12,
      dex: 15,
      con: 12,
      int: 3,
      wis: 12,
      cha: 6,
      skill: { perception: '+3', stealth: '+4' },
      senses: ['darkvision 60 ft.'],
      passive: 13,
      languages: [],
      trait: [{ name: 'Keen Hearing and Smell', entries: ['The wolf has advantage.'] }],
      action: [{ name: 'Bite', entries: ['Melee Weapon Attack.'] }],
    } as Creature5e
    const entry = {
      id: 'creature|mm|wolf',
      name: creature.name,
      source: creature.source,
      type: 'Creature',
      data: creature,
    } as CompendiumEntry

    render(<CompendiumEntryDetails selectedEntry={entry} />)

    expect(screen.getByRole('region', { name: 'Wolf stat block' })).toBeTruthy()
    expect(screen.getByText('Medium beast, neutral')).toBeTruthy()
    expect(screen.getByText('Armor Class')).toBeTruthy()
    expect(screen.getByText('Skills')).toBeTruthy()
    expect(screen.getByText('Perception +3, Stealth +4')).toBeTruthy()
    expect(screen.getByText('STR')).toBeTruthy()
    expect(screen.getByTitle('STR 12 (+1)')).toBeTruthy()
    expect(screen.getByText('Keen Hearing and Smell')).toBeTruthy()
    expect(screen.getByText('Bite')).toBeTruthy()
    expect(screen.getByText('Challenge')).toBeTruthy()
    expect(screen.getByText('1/4')).toBeTruthy()
  })
})
