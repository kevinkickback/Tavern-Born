import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { getSubclassSelectionInfo } from '@/lib/5etools/classData'
import { setManagedClassSpellChoiceCommand } from '@/lib/character/commands/managedClassSpellCommands'
import { projectManagedClassSpellState } from '@/lib/character/managedClassSpells'
import { BuildClassLevelsPanel } from '@/pages/build/class/components/LevelsPanel'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeGameDataFixture } from '../fixtures/gameDataFixtures'
import { makeManagedClassSpellFixtures } from '../fixtures/managedClassSpellFixtures'

afterEach(() => {
  cleanup()
  useGameDataStore.setState({ gameData: null })
  useCharacterStore.setState({ activeCharacter: null })
})

function makeProps(
  overrides: Partial<ComponentProps<typeof BuildClassLevelsPanel>> = {},
): ComponentProps<typeof BuildClassLevelsPanel> {
  const character = makeCharacterFixture({
    classProgression: [{ name: 'Artificer', source: 'PHB', levels: 4 }],
  })

  return {
    classProgression: character.classProgression ?? [],

    onSelectClassTab: vi.fn(),
    character,
    levelsToShow: [4],
    subclassLevel: -1,
    asiLevels: [4],
    spellChoicesByLevel: new Map(),
    featuresByLevel: new Map(),
    subclassFeatureName: null,
    selectedFeature: null,
    detailCollapsed: false,
    viewingClass: 'Artificer',
    viewingClassSource: 'PHB',
    viewingClassLevel: 4,
    classEquipmentBlockChoices: [],
    feats: [],
    spellByReference: new Map(),
    appliedAsiChoicesForClass: [],
    classAsiFeats: [],
    asiModeByLevel: {},
    usedASI: 0,
    totalASIAcrossClasses: 1,
    classChoices: [],
    classChoiceDiagnostics: [],
    selectedClassChoiceViewsById: new Map(),
    onOpenClassPicker: vi.fn(),
    onOpenSubclassPicker: vi.fn(),
    onOpenSpellPicker: vi.fn(),
    onOpenFeatPicker: vi.fn(),
    onOpenAsiPicker: vi.fn(),
    onOpenClassChoice: vi.fn(),
    onBlockChoiceChange: vi.fn(),
    onSelectFeature: vi.fn(),
    onShowClassDetails: vi.fn(),
    onExpandDetails: vi.fn(),
    onSetAsiModeByLevel: vi.fn(),
    onClearFeatSelectionsForAsi: vi.fn(),
    getOrdinalForm: (value) => `${value}th`,
    ...overrides,
  }
}

describe('BuildClassLevelsPanel', () => {
  test.each([
    [true, []],
    [false, [null]],
  ])('hides starting equipment with no package blocks (has levels: %s)', (hasLevels, defaultData) => {
    const owner = { name: 'Fighter', source: 'XPHB' }
    const character = makeCharacterFixture({
      initialClass: owner,
      classProgression: [{ ...owner, levels: 4 }],
    })
    render(
      <BuildClassLevelsPanel
        {...makeProps({
          character,
          classProgression: character.classProgression,
          viewingClass: owner.name,
          viewingClassSource: owner.source,
          viewingClassData: { ...owner, startingEquipment: { defaultData } },
          levelsToShow: hasLevels ? [4] : [],
        })}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Starting equipment' })).toBeNull()
    if (hasLevels) expect(screen.getByRole('region', { name: 'Level 4 options' })).toBeTruthy()
    else expect(screen.getByText('No feature data available')).toBeTruthy()
  })

  test('shows a recoverable starting equipment issue when the revised Druid source is unavailable', async () => {
    const owner = { name: 'Druid', source: 'XPHB' }
    const character = makeCharacterFixture({
      originSystem: '2024',
      initialClass: owner,
      classProgression: [{ ...owner, levels: 1 }],
    })
    const previous = useCharacterStore.getState().activeCharacter
    useCharacterStore.setState({ activeCharacter: character })
    try {
      render(
        <BuildClassLevelsPanel
          {...makeProps({
            character,
            classProgression: character.classProgression,
            viewingClass: owner.name,
            viewingClassSource: owner.source,
            levelsToShow: [],
          })}
        />,
      )
      expect(screen.getAllByText(/Restore the exact Druid source rules/).length).toBeGreaterThan(0)
      expect(screen.queryByRole('button', { name: 'Apply current package' })).toBeNull()
    } finally {
      cleanup()
      useCharacterStore.setState({ activeCharacter: previous })
    }
  })

  test('marks a withdrawn package pending until the user explicitly chooses a replacement', async () => {
    const character = makeCharacterFixture({
      classProgression: [{ name: 'Fighter', source: 'PHB', levels: 1 }],
      initialClass: { name: 'Fighter', source: 'PHB' },
    })
    const props = makeProps({
      character,
      classProgression: character.classProgression,

      viewingClass: 'Fighter',
      viewingClassSource: 'PHB',
      viewingClassLevel: 1,
      viewingClassData: {
        name: 'Fighter',
        source: 'PHB',
        startingEquipment: { defaultData: [{ a: [{ value: 100 }] }] },
      },
      classEquipmentBlockChoices: ['b'],
    })
    useGameDataStore.setState({
      gameData: makeGameDataFixture({ classes: [props.viewingClassData!] }),
    })
    useCharacterStore.setState({ activeCharacter: character })
    const { rerender } = render(<BuildClassLevelsPanel {...props} />)
    const user = userEvent.setup()
    const chooser = screen.getByRole('combobox', { name: 'Class starting equipment choice 1' })
    expect(screen.getByText('Saved package unavailable')).toBeTruthy()
    fireEvent.keyDown(chooser, { key: 'Enter' })
    const replacement = await screen.findByRole('option', { name: '1 gp' })
    expect(props.onBlockChoiceChange).not.toHaveBeenCalled()

    await user.click(replacement)
    expect(props.onBlockChoiceChange).toHaveBeenCalledExactlyOnceWith(0, 'a')
    rerender(<BuildClassLevelsPanel {...props} classEquipmentBlockChoices={['a']} />)
    expect(screen.queryByRole('combobox', { name: 'Class starting equipment choice 1' })).toBeNull()
  })

  test('dormant saved spell intent stays editable while only active choices count toward completion', () => {
    const fixture = makeManagedClassSpellFixtures()
    const initial = makeCharacterFixture({
      classProgression: [{ name: 'Bard', source: 'PHB', levels: 1 }],
    })
    const result = setManagedClassSpellChoiceCommand(
      initial,
      initial.provenance,
      {
        slot: [
          ['class', 'bard', 'phb'],
          'class-cantrip',
          'class-feature|spellcasting|bard|phb|1|phb',
          1,
          0,
        ],
        expected: null,
        expectedEmptyRevision: 0,
        target: { name: 'Light', source: 'PHB' },
        policy: 'default',
      },
      fixture.context,
    )
    const character = { ...initial, ...result.characterPatch, provenance: result.provenanceUpdate }
    const props = makeProps({
      character,
      classProgression: character.classProgression,
      viewingClass: 'Bard',
      viewingClassSource: 'PHB',
      viewingClassLevel: 1,

      levelsToShow: [1],
      asiLevels: [],
      spellChoicesByLevel: new Map([
        [1, { cantrips: 2, spells: 4, maxSpellLevel: 1, canSwap: false }],
      ]),
      managedSpellStatuses: projectManagedClassSpellState(character, {
        ...fixture.context,
        spellsByKey: {},
      }).statuses,
    })
    const { rerender } = render(<BuildClassLevelsPanel {...props} />)
    expect(
      within(screen.getByRole('group', { name: 'Spell Selection' })).queryByText('Complete'),
    ).toBeNull()
    expect(screen.getByText(/1 saved choice unavailable/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Change spells' })).toBeTruthy()
    rerender(
      <BuildClassLevelsPanel
        {...props}
        managedSpellStatuses={projectManagedClassSpellState(character, fixture.context).statuses}
      />,
    )
    expect(
      within(screen.getByRole('group', { name: 'Spell Selection' })).queryByText('Complete'),
    ).toBeNull()
    expect(screen.queryByText(/saved choice unavailable/)).toBeNull()
  })
  test('shows the selected class and source with the level between the quick controls', () => {
    const { rerender } = render(
      <BuildClassLevelsPanel
        {...makeProps({
          classProgression: [{ name: 'Ranger', source: 'PHB', levels: 6 }],
          viewingClass: 'Ranger',
          viewingClassLevel: 6,
          viewingSubclass: 'Hunter',
        })}
      />,
    )
    const header = screen.getByRole('region', { name: 'Selected class' })
    expect(within(header).getByRole('heading', { name: 'Ranger' })).toBeTruthy()
    expect(within(header).getByText('PHB', { exact: true })).toBeTruthy()
    expect(header.querySelector('img')?.getAttribute('src')).toContain('/ranger.svg')
    expect(within(header).queryByText('Hunter')).toBeNull()

    expect(within(header).queryByRole('link')).toBeNull()
    expect(screen.queryByRole('combobox', { name: 'Switch class' })).toBeNull()
    rerender(
      <BuildClassLevelsPanel
        {...makeProps({
          classProgression: [
            { name: 'Ranger', source: 'PHB', levels: 6 },
            { name: 'Rogue', source: 'PHB', levels: 1 },
          ],
          viewingClass: 'Rogue',
          viewingClassLevel: 1,
          viewingSubclass: undefined,
        })}
      />,
    )
    expect(screen.getByRole('combobox', { name: 'Switch class' })).toBeTruthy()
    expect(
      within(screen.getByRole('region', { name: 'Selected class' })).queryByText(/Hunter/),
    ).toBeNull()
  })

  test('offers subclass selection at the encoded gain level rather than stale metadata', () => {
    const info = getSubclassSelectionInfo({
      name: 'Artificer',
      source: 'PHB',
      classFeatureRefs: [
        {
          ref: 'Specialty|Artificer||8',
          name: 'Specialty',
          className: 'Artificer',
          level: 4,
          gainSubclassFeature: true,
        },
      ],
    })
    const onOpenSubclassPicker = vi.fn()
    const { rerender } = render(
      <BuildClassLevelsPanel
        {...makeProps({
          ...info,
          asiLevels: [],
          onOpenSubclassPicker,
        })}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Choose' })).toBeNull()
    rerender(
      <BuildClassLevelsPanel
        {...makeProps({
          ...info,
          levelsToShow: [8],
          viewingClassLevel: 8,
          asiLevels: [],
          onOpenSubclassPicker,
        })}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Choose subclass' }))
    expect(onOpenSubclassPicker).toHaveBeenCalledOnce()
  })

  test('does not offer subclass selection when a marked reference has an invalid level', () => {
    const info = getSubclassSelectionInfo({
      name: 'Artificer',
      source: 'PHB',
      classFeatureRefs: [
        {
          ref: 'Specialty|Artificer||invalid',
          name: 'Specialty',
          className: 'Artificer',
          level: 4,
          gainSubclassFeature: true,
        },
      ],
    })
    render(<BuildClassLevelsPanel {...makeProps({ ...info, asiLevels: [] })} />)
    expect(screen.queryByRole('button', { name: 'Choose' })).toBeNull()
    expect(screen.queryByText('Subclass')).toBeNull()
  })

  test('opens and highlights the advancement control targeted from Review', async () => {
    render(
      <BuildClassLevelsPanel
        {...makeProps({
          focusLevel: 4,
          readinessFocus: 'class:asi:Artificer|PHB:4',
        })}
      />,
    )

    const label = await screen.findByText('Ability Score Improvement')
    await waitFor(() =>
      expect(label.closest('[role=group]')?.className).toContain('animate-route-focus'),
    )
  })

  test('lets the ASI row choose and edit ability increases', () => {
    const onOpenAsiPicker = vi.fn()
    const props = { asiModeByLevel: { '4|Artificer|PHB': 'asi' as const }, onOpenAsiPicker }
    const { rerender } = render(<BuildClassLevelsPanel {...makeProps(props)} />)
    const row = () => within(screen.getByRole('group', { name: 'Ability Score Improvement' }))

    expect(row().queryByText('Complete')).toBeNull()
    fireEvent.click(row().getByRole('button', { name: 'Assign bonuses' }))
    expect(onOpenAsiPicker).toHaveBeenCalledExactlyOnceWith(4)
    onOpenAsiPicker.mockClear()

    rerender(
      <BuildClassLevelsPanel
        {...makeProps({
          ...props,
          appliedAsiChoicesForClass: [
            {
              id: 'asi-Artificer-PHB-4',
              className: 'Artificer',
              classSource: 'PHB',
              level: 4,
              abilityChanges: { intelligence: 2 },
            },
          ],
        })}
      />,
    )

    expect(row().getByText('Complete')).toBeTruthy()
    expect(row().queryByRole('button', { name: 'Clear' })).toBeNull()
    fireEvent.click(row().getByRole('button', { name: 'Reassign bonuses' }))
    expect(onOpenAsiPicker).toHaveBeenCalledExactlyOnceWith(4)
  })

  test('highlights the requested spell gain in the options list for a managed spell readiness link', async () => {
    render(
      <BuildClassLevelsPanel
        {...makeProps({
          levelsToShow: [1, 4],
          focusLevel: 4,
          readinessFocus: 'spells:managed:fixture',
          spellChoicesByLevel: new Map([
            [4, { cantrips: 1, spells: 0, maxSpellLevel: 0, canSwap: false }],
          ]),
        })}
      />,
    )
    const level = screen.getByRole('region', { name: 'Level 4 options' })
    expect(within(level).getByRole('group', { name: 'Spell Selection' })).toBeTruthy()
    await waitFor(() => expect(level.classList.contains('animate-route-focus')).toBe(true))
  })

  test('a level without a numeric gain does not invent a replacement event', () => {
    render(
      <BuildClassLevelsPanel
        {...makeProps({
          levelsToShow: [12],
          viewingClassLevel: 12,
          asiLevels: [],
          spellChoicesByLevel: new Map(),
        })}
      />,
    )
    expect(screen.queryByText('Spell Replacement')).toBeNull()
    expect(screen.queryByText('Replace a spell')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Choose' })).toBeNull()
  })
  test('offers required numeric choices without an unimplemented replacement event', () => {
    const character = makeCharacterFixture({
      classProgression: [{ name: 'Sorcerer', source: 'PHB', levels: 2 }],
      spells: {
        ...makeCharacterFixture().spells,
        spellProfiles: [
          {
            id: 'class:Sorcerer|PHB',
            type: 'class',
            label: 'Sorcerer (Lv 2)',
            className: 'Sorcerer',
            classSource: 'PHB',
            cantrips: [],
            spellsKnown: ['Chromatic Orb'],
            preparedSpells: [],
            alwaysPrepared: false,
          },
        ],
      },
    })

    render(
      <BuildClassLevelsPanel
        {...makeProps({
          character,
          classProgression: character.classProgression,

          viewingClass: 'Sorcerer',
          viewingClassSource: 'PHB',
          viewingClassLevel: 2,
          levelsToShow: [2],
          asiLevels: [],
          spellChoicesByLevel: new Map([
            [2, { cantrips: 0, spells: 1, maxSpellLevel: 1, canSwap: true }],
          ]),
        })}
      />,
    )

    expect(screen.queryByText('Replace a spell')).toBeNull()
  })

  test('does not count a retained unavailable class option as complete', () => {
    render(
      <BuildClassLevelsPanel
        {...makeProps({
          levelsToShow: [1],
          asiLevels: [],
          classChoices: [
            {
              id: 'class:any|hb|choice:path|1',
              label: 'Training Path',
              kind: 'class-feature',
              owner: {
                type: 'class',
                name: 'Artificer',
                source: 'PHB',
                featureName: 'Training Path',
                featureSource: 'PHB',
              },
              level: 1,
              minimumSelections: 1,
              maximumSelections: 1,
              selectionCountByLevel: Array(20).fill(1),
              options: [],
              repeatable: false,
              replacement: { cadence: 'never' },
              source: { kind: 'class-feature-options', field: 'fixture' },
            },
          ],
          selectedClassChoiceViewsById: new Map([
            [
              'class:any|hb|choice:path|1',
              [
                {
                  availability: 'retained',
                  reference: {
                    entityType: 'classFeature',
                    name: 'Archived Path',
                    source: 'OLD',
                  },
                  entries: [],
                },
              ],
            ],
          ]),
        })}
      />,
    )

    expect(screen.queryByText('0 / 1 chosen')).toBeNull()
    expect(screen.getByText(/Unavailable/)).toBeTruthy()
  })

  test('focuses only the exact feature-owned diagnostic targeted from Review', async () => {
    const { container } = render(
      <BuildClassLevelsPanel
        {...makeProps({
          levelsToShow: [1, 2],
          asiLevels: [],
          focusLevel: 2,
          readinessFocus: 'class-choice-diagnostic:Artificer|PHB:Second Training:invalid-count',
          featuresByLevel: new Map([
            [1, [{ name: 'First Training', source: 'PHB', entries: ['First details'] }]],
            [2, [{ name: 'Second Training', source: 'PHB', entries: ['Second details'] }]],
          ]),
          classChoiceDiagnostics: [
            {
              code: 'invalid-count',
              className: 'Artificer',
              classSource: 'PHB',
              featureName: 'First Training',
              level: 1,
              message: 'First diagnostic',
            },
            {
              code: 'invalid-count',
              className: 'Artificer',
              classSource: 'PHB',
              featureName: 'Second Training',
              level: 2,
              message: 'Second diagnostic',
            },
          ],
        })}
      />,
    )

    await screen.findByText('Second Training')
    await waitFor(() => expect(container.querySelectorAll('.animate-route-focus')).toHaveLength(1))
    expect(
      within(screen.getByRole('region', { name: 'Level 2 options' }))
        .getByText(/No rule was guessed/)
        .closest('.animate-route-focus'),
    ).toBeTruthy()
  })

  test('surfaces required normalized choices and unsafe source-data diagnostics', () => {
    const onOpenClassChoice = vi.fn()
    const onSelectFeature = vi.fn()
    render(
      <BuildClassLevelsPanel
        {...makeProps({
          levelsToShow: [1, 2, 4],
          featuresByLevel: new Map([
            [1, [{ name: 'Training Path', source: 'PHB', entries: ['Training details'] }]],
            [2, [{ name: 'Unresolved Training', source: 'PHB', entries: ['More details'] }]],
          ]),
          classChoices: [
            {
              id: 'class:any|hb|choice:path|1',
              label: 'Training Path',
              kind: 'class-feature',
              owner: {
                type: 'class',
                name: 'Artificer',
                source: 'PHB',
                featureName: 'Training Path',
                featureSource: 'PHB',
              },
              level: 1,
              minimumSelections: 1,
              maximumSelections: 1,
              selectionCountByLevel: Array(20).fill(1),
              options: [{ entityType: 'classFeature', name: 'First Path', source: 'PHB' }],
              repeatable: false,
              replacement: { cadence: 'never' },
              source: { kind: 'class-feature-options', field: 'fixture' },
            },
          ],
          classChoiceDiagnostics: [
            {
              code: 'invalid-count',
              className: 'Artificer',
              classSource: 'PHB',
              featureName: 'Unresolved Training',
              level: 2,
              message: 'Fixture diagnostic',
            },
          ],
          onOpenClassChoice,
          onSelectFeature,
        })}
      />,
    )

    expect(screen.queryByText('Required Choices')).toBeNull()
    expect(screen.getByText('Training Path')).toBeTruthy()
    expect(screen.getAllByText('Training Path')).toHaveLength(1)
    fireEvent.click(screen.getByText('Training Path'))
    expect(onSelectFeature).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Training Path', entries: ['Training details'] }),
    )
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Training Path' })).getByRole('button', {
        name: /^Choose$/,
      }),
    )
    expect(onOpenClassChoice).toHaveBeenCalledWith(
      expect.objectContaining({ label: 'Training Path' }),
    )

    expect(
      within(screen.getByRole('region', { name: 'Class features' })).getByText(
        'Unresolved Training',
      ),
    ).toBeTruthy()
    expect(screen.getByText(/No rule was guessed/)).toBeTruthy()
  })
})
