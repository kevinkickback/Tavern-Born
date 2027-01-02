// @vitest-environment jsdom
import { PDFCheckBox, PDFDocument, PDFTextField } from '@cantoo/pdf-lib'
import { expect, test } from 'vitest'
import { filterCharacterGameData } from '@/lib/5etools/filterGameData'
import {
  getHomebrewFeatSpellDeclarations,
  getHomebrewFeatSpellRule,
} from '@/lib/5etools/homebrewFeatSpells'
import { prepareHomebrewPack } from '@/lib/5etools/homebrewPack'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { parseFeats } from '@/lib/5etools/parsers/basic'
import { deriveFeatOptionSteps } from '@/lib/5etools/parsers/featOptions'
import { parseSpells } from '@/lib/5etools/parsers/spells'
import { getCachedCharacterCalculationContext } from '@/lib/calculations/cachedCharacterCalculationContext'
import { projectCharacterActions } from '@/lib/calculations/characterActionProjection'
import { getCharacterClassResources } from '@/lib/calculations/classResources'
import { collectKnownSpells } from '@/lib/calculations/spellProfiles.profiles'
import { changeRuntimePools } from '@/lib/character/characterRuntimeHistory'
import { appendCharacterHistory } from '@/lib/character/characterSpellHistory'
import { confirmFeatOptionsCommand } from '@/lib/character/commands/confirmFeatOptions'
import { getFeatOptionSourceTag } from '@/lib/character/commands/featCommandIdentity'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import {
  replaceBonusFeatSelectionsCommand,
  replaceFeatSelectionsCommand,
} from '@/lib/character/commands/featCommands'
import { getFeatSetupOwners } from '@/lib/character/featSetupOwners'
import { getFeatSetupStatus } from '@/lib/character/featSetupProgress'
import { createFeatSpellMatcher } from '@/lib/character/featSpellChoices'
import { parseCharacterData } from '@/lib/character/savedCharacterAdmission'
import { getFixedFeatOptionKey } from '@/lib/featGrants'
import { projectHomebrewBundles } from '@/lib/homebrew/bundleActivation'
import { homebrewCollection, reconcileHomebrewEntries } from '@/lib/homebrew/collectionModel'
import {
  addAuthoredFeatSpellAlternative,
  convertFeatSpellSection,
  type FeatSpellDraft,
  moveAuthoredFeatSpellAlternative,
  readAuthoredFeatSpellDraft,
  readAuthoredFeatSpellDrafts,
  writeAuthoredFeatSpellDraft,
} from '@/lib/homebrew/featSpellAuthoring'
import { projectCharacterSheetViewModel } from '@/lib/pdf/characterSheetViewModel'
import { addGrant, applyFeatGrantBlocks, makeSourceTag } from '@/lib/provenance'
import { getInvalidFeatSelectionPaths } from '@/lib/provenance/featSelectionValidation'
import { addAbilityBonus, addSpellGrant } from '@/lib/provenance/ledger'
import type { Feat5e, GameData } from '@/types/5etools'
import type { Character, FeatOptionSelections } from '@/types/character'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import {
  makeClassFixture,
  makeGameDataFixture,
  makeSpellFixture,
} from '../fixtures/gameDataFixtures'
import { homebrewPackFixture, homebrewSource as source } from '../fixtures/homebrewPackFixture'
import { generateTestCharacterSheet } from '../fixtures/pdfTemplates'

const base = makeGameDataFixture({
  sources: [{ abbreviation: 'XPHB', name: 'Core', group: 'core' }],
  spells: parseSpells([
    makeSpellFixture({ name: 'Light', source: 'XPHB', level: 0, school: 'V' }),
    makeSpellFixture({ name: 'Mage Hand', source: 'XPHB', level: 0, school: 'C' }),
    makeSpellFixture({ name: 'Misty Step', source: 'XPHB', level: 2, school: 'C' }),
    makeSpellFixture({ name: 'Detect Magic', source: 'XPHB', school: 'D' }),
    makeSpellFixture({ name: 'Sleep', source: 'XPHB', school: 'E' }),
    makeSpellFixture({ name: 'Burning Hands', source: 'XPHB', school: 'V' }),
  ]) as GameData['spells'],
})
const fixed: FeatSpellDraft = {
  kind: 'fixed',
  reference: 'Misty Step|XPHB',
  abilities: ['int', 'wis', 'cha'],
  prepared: false,
  schools: ['D', 'E'],
}
function authored(draft = fixed) {
  const row = { name: 'Field Magic', source, entries: ['Unrelated benefit.'] }
  return { ...row, ...writeAuthoredFeatSpellDraft(row, draft) } as Feat5e
}
function catalog(row = authored(), training?: Feat5e) {
  const document = JSON.stringify({
    _meta: homebrewPackFixture._meta,
    feat: [row, ...(training ? [training] : [])],
  })
  const preview = prepareHomebrewPack(document, base, [], undefined, true)
  if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
  expect(preview.counts.feats, JSON.stringify(preview.partial)).toBe(training ? 2 : 1)
  const canonical = homebrewCollection(
    reconcileHomebrewEntries({ revision: null, packs: [] }, [
      {
        id: 'origin',
        filename: 'magic.json',
        document,
        sources: [{ id: source, name: 'Magic', version: '1' }],
        selection: preview.partial?.selection,
      },
    ]),
  )
  return projectHomebrewBundles(preview.data, {
    ...canonical,
    bundles: [
      {
        id: 'magic',
        name: 'Magic',
        description: '',
        entryIds: canonical.entries.map(({ id }) => id),
        referenceOriginIds: [],
      },
    ],
  })
}
function actor() {
  return makeCharacterFixture({ originSystem: '2024', allowedSources: ['XPHB', 'HB-BUNDLE:MAGIC'] })
}
const target = { name: 'Field Magic', source, selectionKind: 'bonus' as const }
function authority(character: Character, data: GameData) {
  const filtered = filterCharacterGameData(data, {
    allowedSources: character.allowedSources,
    originSystem: character.originSystem,
  })
  const context = getCachedCharacterCalculationContext(
    character,
    filtered,
    buildGameDataLookups(data),
  )
  return {
    effectiveCharacter: context.effectiveCharacter,
    feats: filtered.feats,
    lookups: context.lookups.primary,
    rawLookups: context.lookups.raw,
    context,
  }
}
function select(character: Character, data: GameData, choices: FeatOptionSelections) {
  const acquired = applyCharacterCommandResult(
    character,
    replaceBonusFeatSelectionsCommand(character, character.provenance, [target]),
  )
  return applyCharacterCommandResult(
    acquired,
    confirmFeatOptionsCommand(acquired, target, {}, choices, authority(acquired, data)),
  )
}

test('authoring emits certified learned, prepared and ability-linked grants without losing unrelated prose', () => {
  for (const draft of [
    fixed,
    { ...fixed, prepared: true },
    { ...fixed, kind: 'linked' as const },
    { ...fixed, kind: 'linked' as const, prepared: true },
  ]) {
    const row = authored(draft)
    const rule = getHomebrewFeatSpellRule({ ...row, installedHomebrew: true })
    expect(rule?.kind).toBe(draft.kind === 'fixed' ? 'fixed-ability' : 'increased-ability')
    expect(rule?.prepared).toBe(draft.prepared)
    const parsed = readAuthoredFeatSpellDraft(row as unknown as Record<string, unknown>)
    expect(parsed?.draft.reference).toBe('misty step|xphb')
    const changed = {
      ...row,
      ...writeAuthoredFeatSpellDraft(row as unknown as Record<string, unknown>, {
        ...draft,
        reference: 'Detect Magic|XPHB',
      }),
    }
    expect(changed.entries?.[0]).toBe('Unrelated benefit.')
    expect(changed.entries).toHaveLength(2)
    const removed = writeAuthoredFeatSpellDraft(
      changed as unknown as Record<string, unknown>,
      undefined,
    )
    expect(removed.entries).toEqual(['Unrelated benefit.'])
    expect(removed.additionalSpells).toBeUndefined()
    expect(catalog(row).feats.some(({ name }) => name === row.name)).toBe(true)
  }
  const unrelated = {
    name: 'Spellcasting',
    type: 'entries',
    entries: ['An unrelated namesake section.'],
  }
  const imported = { ...authored(), entries: ['Original spell prose.', unrelated] }
  expect(readAuthoredFeatSpellDraft(imported)).toBeUndefined()
  const converted = convertFeatSpellSection(imported, 0, fixed)
  expect(converted?.entries).toEqual([expect.objectContaining({ name: 'Spellcasting' }), unrelated])
})

test('fixed Homebrew spell intent reopens strictly, uses the shared casting view and suspends with its source', async () => {
  const data = catalog(authored(), {
    name: 'Field Training',
    source,
    entries: ['Training with armor and weapons.'],
    armorProficiencies: [{ heavy: true, shield: true }],
    weaponProficiencies: [{ martial: true }],
  })
  const caster = select(actor(), data, { spellcastingAbility: 'wis' })
  const saved = applyCharacterCommandResult(
    caster,
    replaceBonusFeatSelectionsCommand(caster, caster.provenance, [
      { name: 'Field Magic', source },
      { name: 'Field Training', source },
    ]),
  )
  expect(saved.specialFeats?.[0].options).toEqual({
    spellcastingAbility: 'wis',
    deriveGrantsFromHomebrew: true,
  })
  expect(Object.keys(saved.provenance.spells)).toEqual([])
  expect(saved.spells.spellProfiles.flatMap((profile) => profile.fixedSpells ?? [])).not.toContain(
    'Misty Step|XPHB',
  )
  expect(parseCharacterData(JSON.parse(JSON.stringify(saved))).data).toEqual(saved)
  const current = authority(saved, data)
  const casting = current.context.featCastings.find(
    ({ profile }) => profile.label === 'Field Magic',
  )
  expect(casting?.profile).toMatchObject({
    castingAbility: 'wis',
    spellsKnown: ['Misty Step|XPHB'],
    preparedSpells: [],
  })
  expect(casting?.spellUses).toEqual([
    {
      reference: 'Misty Step|XPHB',
      allowsSpellSlots: true,
      note: 'Cast once per long rest without a spell slot. You can also cast it using a spell slot.',
    },
  ])
  expect(
    getFeatSetupStatus(
      saved,
      current.effectiveCharacter,
      target,
      current.feats,
      undefined,
      current.lookups,
    ).complete,
  ).toBe(true)
  const actions = projectCharacterActions(current.context, current.rawLookups)
  expect(actions).toContainEqual(
    expect.objectContaining({
      name: 'Misty Step',
      active: true,
      description: expect.stringContaining('Field Magic: Cast once per long rest'),
    }),
  )
  const vm = projectCharacterSheetViewModel(current.context, current.rawLookups)
  expect(vm.spellRows).toContainEqual(
    expect.objectContaining({
      name: 'Misty Step',
      castingNote: expect.stringContaining('Cast once per long rest'),
    }),
  )
  const pdf = await PDFDocument.load(await generateTestCharacterSheet(vm, '2024-official'))
  const text = pdf
    .getForm()
    .getFields()
    .flatMap((field) => (field instanceof PDFTextField ? [field.getText() ?? ''] : []))
    .join(' ')
  expect(text).toContain('Misty Step')
  expect(text.toLowerCase()).toContain('long rest')
  for (const field of ['Checkbox_35', 'Checkbox_36']) {
    const checkbox = pdf.getForm().getCheckBox(field)
    expect(checkbox).toBeInstanceOf(PDFCheckBox)
    expect(checkbox.isChecked()).toBe(true)
  }
  expect(text).toMatch(/martial/i)

  const off = { ...saved, allowedSources: ['XPHB'] }
  expect(authority(off, data).context.featCastings).toEqual([])
  expect(authority(saved, { ...data, feats: [] }).context.featCastings).toEqual([])
  expect(authority(saved, data).context.featCastings).toHaveLength(1)
  const unmarked = structuredClone(saved)
  delete unmarked.specialFeats![0].options!.deriveGrantsFromHomebrew
  expect(authority(unmarked, data).context.featCastings).toEqual([])
  expect(authority(saved, { ...data, spells: [] }).context.featCastings).toEqual([])
  const injected = {
    ...saved,
    provenance: addSpellGrant(saved.provenance, 'Misty Step|XPHB', getFeatOptionSourceTag(target)),
  }
  expect(parseCharacterData(injected).data).toBeNull()
})

test('linked Homebrew school choice uses the increased ability once and rejects wrong-school or missing fixed dependencies', () => {
  const data = catalog(authored({ ...fixed, kind: 'linked', prepared: true }))
  const saved = select(actor(), data, { abilityScore: 'int', spells: ['Detect Magic|XPHB'] })
  expect(
    parseCharacterData(saved).data,
    parseCharacterData(saved).error ?? undefined,
  ).not.toBeNull()
  const context = authority(saved, data).context
  expect(context.featCastings[0].profile).toMatchObject({
    castingAbility: 'int',
    preparedSpells: ['Misty Step|XPHB', 'Detect Magic|XPHB'],
  })
  expect(context.abilityScores.total.intelligence).toBe(saved.abilityScores.intelligence + 1)
  expect(saved.provenance.abilityBonuses).toEqual([])
  expect(() =>
    select(actor(), data, { abilityScore: 'int', spells: ['Burning Hands|XPHB'] }),
  ).toThrow()
  for (const { missing, retained } of [
    { missing: 'Misty Step', retained: 'Detect Magic|XPHB' },
    { missing: 'Detect Magic', retained: 'Misty Step|XPHB' },
  ]) {
    const lost = authority(saved, {
      ...data,
      spells: data.spells.filter(({ name }) => name !== missing),
    })
    expect(
      getFeatSetupStatus(
        saved,
        lost.effectiveCharacter,
        target,
        lost.feats,
        undefined,
        lost.lookups,
      ).complete,
    ).toBe(false)
    expect(lost.context.featCastings[0].profile.preparedSpells).toEqual([retained])
    expect(lost.context.abilityScores.total.intelligence).toBe(saved.abilityScores.intelligence + 1)
  }
  const changed = {
    ...data,
    feats: data.feats.map((feat) => ({
      ...feat,
      entries: ['Uncertified conflicting spell terms.'],
    })),
  }
  expect(authority(saved, changed).context.featCastings).toEqual([])
})

test('clearing or removing a Homebrew spell owner offline preserves an independent exact spell', () => {
  const data = catalog(alternatives())
  const reference = 'Misty Step|XPHB'
  const opening = actor()
  const independent = {
    ...opening,
    spells: {
      ...opening.spells,
      spellProfiles: [
        {
          id: 'special:unrestricted',
          type: 'special' as const,
          label: 'Bonus Spells',
          alwaysPrepared: true,
          cantrips: [],
          spellsKnown: [reference],
          preparedSpells: [],
          fixedSpells: [],
        },
      ],
    },
    provenance: addSpellGrant(
      opening.provenance,
      reference,
      makeSourceTag('manual', 'Independent spell', 'choice', 'XPHB'),
    ),
  }
  const saved = select(independent, data, declarationOptions(data, 0, 'Detect Magic|XPHB'))
  expect(
    parseCharacterData(saved).data,
    parseCharacterData(saved).error ?? undefined,
  ).not.toBeNull()
  const offline = { ...data, feats: [] }
  const cleared = applyCharacterCommandResult(
    saved,
    confirmFeatOptionsCommand(
      saved,
      target,
      saved.specialFeats![0].options!,
      {},
      authority(saved, offline),
    ),
  )
  expect(parseCharacterData(cleared).data).not.toBeNull()
  expect(cleared.spells.spellProfiles[0].spellsKnown).toEqual([reference])
  expect(authority(cleared, data).context.featCastings).toEqual([])
  const removed = applyCharacterCommandResult(
    saved,
    replaceBonusFeatSelectionsCommand(saved, saved.provenance, []),
  )
  expect(removed.spells.spellProfiles[0].spellsKnown).toEqual([reference])
  expect(authority(removed, data).context.featCastings).toEqual([])
})

test('derived spell intent rejects attached materialized grants for ordinary, bonus, class, origin and fixed owners', () => {
  const initial = { ...actor(), classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 4 }] }
  const options = declarationOptions(catalog(alternatives()), 0, 'Detect Magic|XPHB')
  const feat = { id: 'field-magic', name: target.name, source, description: '', options }
  const owners: Character[] = [
    {
      ...initial,
      feats: [feat],
      provenance: addGrant(initial.provenance, 'feats', feat.name, {
        ...makeSourceTag('manual', feat.name, 'choice', source),
        grantVariant: 'selection:ordinary',
      }),
    },
    {
      ...initial,
      specialFeats: [feat],
      provenance: addGrant(initial.provenance, 'feats', feat.name, {
        ...makeSourceTag('manual', feat.name, 'choice', source),
        grantVariant: 'selection:bonus',
      }),
    },
    {
      ...initial,
      classFeatChoices: [
        {
          id: 'field-choice',
          className: 'Fighter',
          classSource: 'XPHB',
          progressionName: 'Magic',
          categories: ['G'],
          feats: [feat],
        },
      ],
    },
    {
      ...initial,
      provenance: {
        ...initial.provenance,
        choices: [
          {
            id: 'field-origin',
            domain: 'feats',
            sourceTag: makeSourceTag('background', 'Field Camp', 'placeholder', source),
            chooseCount: 1,
            optionPool: [],
            selected: [feat.name],
            selectedRefs: [{ name: feat.name, source, options }],
            status: 'resolved',
          },
        ],
      },
    },
    {
      ...initial,
      provenance: applyFeatGrantBlocks(
        initial.provenance,
        [{ [`${feat.name}|${source}`]: true }],
        'background',
        'Field Camp',
        source,
      ),
      fixedFeatOptions: { [getFixedFeatOptionKey(feat.name, source)]: options },
    },
  ]
  for (const character of owners) {
    expect(getInvalidFeatSelectionPaths(character)).toEqual([])
    const [owner] = getFeatSetupOwners(character, [])
    expect(owner).toBeDefined()
    const injected = {
      ...character,
      provenance: addSpellGrant(
        character.provenance,
        'Detect Magic|XPHB',
        getFeatOptionSourceTag(owner.target),
      ),
    }
    expect(getInvalidFeatSelectionPaths(injected)).toContainEqual([
      'provenance',
      'spells',
      'detect magic',
      0,
    ])
    const ability = {
      ...character,
      provenance: addAbilityBonus(character.provenance, {
        ability: 'intelligence',
        value: 1,
        sourceTag: getFeatOptionSourceTag(owner.target),
      }),
    }
    expect(getInvalidFeatSelectionPaths(ability)).toContainEqual([
      'provenance',
      'abilityBonuses',
      0,
    ])
  }
})

function alternatives() {
  let row = authored({ ...fixed, kind: 'linked', schools: ['D'] })
  row = { ...row, ...addAuthoredFeatSpellAlternative(row as unknown as Record<string, unknown>) }
  row = {
    ...row,
    ...writeAuthoredFeatSpellDraft(
      row as unknown as Record<string, unknown>,
      { ...fixed, kind: 'linked', name: 'Option 2', schools: ['E'] },
      1,
    ),
  }
  return row
}
function declarationOptions(data: GameData, index: number, spell: string): FeatOptionSelections {
  const feat = data.feats.find(({ name }) => name === target.name)!
  const block = getHomebrewFeatSpellDeclarations(feat)[index]
  return {
    deriveGrantsFromHomebrew: true,
    deriveAbilityFromHomebrew: true,
    homebrewSpellSelections: {
      activeBlock: block.id,
      blocks: [
        {
          id: block.id,
          label: block.label,
          abilityScore: 'int',
          choices: [{ id: block.choices[0].id, spells: [spell] }],
        },
      ],
    },
  }
}

test('alternative spell addresses survive reordering and distinguish schools and named identical packages', () => {
  const row = alternatives()
  const original = getHomebrewFeatSpellDeclarations({ ...row, installedHomebrew: true })
  expect(original).toHaveLength(2)
  expect(original[0].choices[0].id).not.toBe(original[1].choices[0].id)
  expect(
    readAuthoredFeatSpellDrafts(row as unknown as Record<string, unknown>).map(
      ({ draft }) => draft.name,
    ),
  ).toEqual(['Option 1', 'Option 2'])
  const moved = {
    ...row,
    ...moveAuthoredFeatSpellAlternative(row as unknown as Record<string, unknown>, 0, 1),
  }
  expect(
    getHomebrewFeatSpellDeclarations({ ...moved, installedHomebrew: true }).map(({ id }) => id),
  ).toEqual([original[1].id, original[0].id])
  const sameSchools = {
    ...row,
    ...writeAuthoredFeatSpellDraft(
      row as unknown as Record<string, unknown>,
      { ...fixed, kind: 'linked', name: 'Option 2', schools: ['D'] },
      1,
    ),
  }
  const identical = getHomebrewFeatSpellDeclarations({ ...sameSchools, installedHomebrew: true })
  expect(identical[0].id).not.toBe(identical[1].id)
  const conflict = {
    ...row,
    additionalSpells: (Array.isArray(row.additionalSpells) ? row.additionalSpells : []).map(
      (value) => ({
        ...(value as object),
        name: 'Option 1',
      }),
    ),
  }
  expect(getHomebrewFeatSpellDeclarations({ ...conflict, installedHomebrew: true })).toEqual([])
  expect(
    getHomebrewFeatSpellDeclarations({
      ...row,
      entries: [...(row.entries ?? []), 'These spells share one spell slot-free use.'],
      installedHomebrew: true,
    }),
  ).toEqual([])
})

test('selected declared spell package owns casting and its ability once while dormant choices survive switching and exact restoration', () => {
  const row = alternatives(),
    data = catalog(row)
  const first = select(actor(), data, declarationOptions(data, 0, 'Detect Magic|XPHB'))
  expect(
    parseCharacterData(first).data,
    parseCharacterData(first).error ?? undefined,
  ).not.toBeNull()
  const firstOptions = first.specialFeats![0].options!
  const next = confirmFeatOptionsCommand(
    first,
    target,
    firstOptions,
    declarationOptions(data, 1, 'Sleep|XPHB'),
    authority(first, data),
  )
  const second = applyCharacterCommandResult(first, next)
  expect(second.specialFeats?.[0].options?.homebrewSpellSelections?.blocks).toHaveLength(2)
  expect(next.featSetupChange?.after.homebrewSpellSelections?.blocks).toHaveLength(2)
  const withHistory = {
    ...second,
    history: appendCharacterHistory(undefined, [
      {
        ...next.featSetupChange!,
        kind: 'feat-setup',
        actor: 'player',
        id: '91b4ec88-2625-4e64-b255-5d7f73c00b50',
        operationId: 'fd5ba243-0118-4cd9-beb0-e33754b9d89d',
        at: '2026-12-26T12:00:00.000Z',
      },
    ]),
  }
  expect(parseCharacterData(withHistory).data?.history?.entries[0]).toMatchObject({
    after: { homebrewSpellSelections: { blocks: expect.any(Array) } },
  })
  const historyOnly = { ...actor(), history: withHistory.history }
  expect(parseCharacterData(historyOnly).data).not.toBeNull()
  for (const schemaVersion of [17, 18, 19])
    expect(parseCharacterData({ ...historyOnly, schemaVersion }).data).toBeNull()
  expect(second.specialFeats?.[0].options?.spells).toBeUndefined()
  expect(second.specialFeats?.[0].options?.abilityScore).toBeUndefined()
  expect(parseCharacterData(JSON.parse(JSON.stringify(second))).data).not.toBeNull()
  const current = authority(second, data).context
  expect(current.featCastings[0].profile.spellsKnown).toEqual(['Misty Step|XPHB', 'Sleep|XPHB'])
  expect(current.abilityScores.total.intelligence).toBe(second.abilityScores.intelligence + 1)
  const moved = catalog({
    ...row,
    ...moveAuthoredFeatSpellAlternative(row as unknown as Record<string, unknown>, 0, 1),
  })
  expect(authority(second, moved).context.featCastings[0].profile.spellsKnown).toEqual([
    'Misty Step|XPHB',
    'Sleep|XPHB',
  ])
  const changed = catalog({
    ...row,
    ...writeAuthoredFeatSpellDraft(
      row as unknown as Record<string, unknown>,
      { ...fixed, kind: 'linked', name: 'Option 2', schools: ['D'] },
      1,
    ),
  })
  const missing = authority(second, changed).context
  expect(missing.featCastings).toEqual([])
  const changedRow = {
    ...row,
    ...writeAuthoredFeatSpellDraft(
      row as unknown as Record<string, unknown>,
      { ...fixed, kind: 'linked', name: 'Option 2', schools: ['D'] },
      1,
    ),
  }
  const soleChanged = {
    ...changedRow,
    ...writeAuthoredFeatSpellDraft(changedRow as unknown as Record<string, unknown>, undefined, 0),
    installedHomebrew: true as const,
  }
  // One changed package still needs an explicit repair choice, never a positional fallback.
  const repair = deriveFeatOptionSteps(
    soleChanged,
    1,
    second.specialFeats![0].options!.homebrewSpellSelections!.activeBlock,
  )
  expect(repair).toMatchObject([{ kind: 'homebrewSpellBlock', classOptions: [expect.any(Object)] }])
  expect(missing.abilityScores.total.intelligence).toBe(second.abilityScores.intelligence)
  expect(authority(second, data).context.abilityScores.total.intelligence).toBe(
    second.abilityScores.intelligence + 1,
  )
  const back = applyCharacterCommandResult(
    second,
    confirmFeatOptionsCommand(
      second,
      target,
      second.specialFeats![0].options!,
      {
        ...firstOptions,
        homebrewSpellSelections: {
          ...second.specialFeats![0].options!.homebrewSpellSelections!,
          activeBlock: firstOptions.homebrewSpellSelections!.activeBlock,
        },
      },
      authority(second, data),
    ),
  )
  expect(authority(back, data).context.featCastings[0].profile.spellsKnown).toEqual([
    'Misty Step|XPHB',
    'Detect Magic|XPHB',
  ])
  expect(() => select(actor(), data, declarationOptions(data, 0, 'Sleep|XPHB'))).toThrow()
})

test('v19 upgrade retains legacy spell intent without synthesizing addresses and pre-v20 input cannot claim addressed choices', () => {
  const data = catalog()
  const legacy = select(actor(), data, { spellcastingAbility: 'wis' })
  const migrated = parseCharacterData({ ...legacy, schemaVersion: 19 }).data!
  expect(migrated.schemaVersion).toBe(20)
  expect(migrated.specialFeats?.[0].options).toEqual(legacy.specialFeats?.[0].options)
  expect(migrated.specialFeats?.[0].options?.homebrewSpellSelections).toBeUndefined()
  const linkedData = catalog(authored({ ...fixed, kind: 'linked', schools: ['D'] }))
  const linkedLegacy = select(actor(), linkedData, {
    abilityScore: 'int',
    spells: ['Detect Magic|XPHB'],
  })
  const alternativesData = catalog(alternatives())
  expect(authority(linkedLegacy, alternativesData).context.featCastings).toEqual([])
  expect(authority(linkedLegacy, alternativesData).context.abilityScores.total.intelligence).toBe(
    linkedLegacy.abilityScores.intelligence,
  )
  expect(authority(linkedLegacy, linkedData).context.abilityScores.total.intelligence).toBe(
    linkedLegacy.abilityScores.intelligence + 1,
  )
  const alternativeData = catalog(alternatives())
  const saved = select(
    actor(),
    alternativeData,
    declarationOptions(alternativeData, 0, 'Detect Magic|XPHB'),
  )
  for (const schemaVersion of [17, 18, 19])
    expect(parseCharacterData({ ...saved, schemaVersion }).data).toBeNull()
  const competing = {
    ...saved,
    specialFeats: saved.specialFeats?.map((feat) => ({
      ...feat,
      options: { ...feat.options, spells: ['Detect Magic|XPHB'] },
    })),
  }
  expect(parseCharacterData(competing).data).toBeNull()
})

test('explicit imported alternative conversion preserves the other spell package and its source section', () => {
  const row = alternatives()
  const entries = row.entries?.map((entry) =>
    typeof entry === 'object' && entry && 'entries' in entry
      ? {
          ...entry,
          entries: (entry.entries as string[]).map((text) =>
            text.replace(/Long Rest/g, 'long rest'),
          ),
        }
      : entry,
  )
  const imported = { ...row, entries }
  expect(getHomebrewFeatSpellDeclarations({ ...imported, installedHomebrew: true })).toHaveLength(2)
  expect(readAuthoredFeatSpellDrafts(imported as unknown as Record<string, unknown>)).toEqual([])
  const current = getHomebrewFeatSpellDeclarations({ ...imported, installedHomebrew: true })[0]
  const sectionIndex = imported.entries!.findIndex(
    (entry) =>
      !!entry && typeof entry === 'object' && 'name' in entry && entry.name === current.label,
  )
  const next = convertFeatSpellSection(
    imported as unknown as Record<string, unknown>,
    sectionIndex,
    { ...fixed, kind: 'linked', schools: ['D'] },
    0,
  )
  expect(next?.additionalSpells).toHaveLength(2)
  expect((next?.additionalSpells as unknown[])[1]).toEqual((row.additionalSpells as unknown[])[1])
  expect((next?.entries as unknown[])[sectionIndex + 1]).toEqual(
    imported.entries![sectionIndex + 1],
  )
  expect(readAuthoredFeatSpellDraft({ ...imported, ...next }, 0)?.draft.name).toBe('Option 1')
})

test('a current fixed background feat owner stores addressed alternatives and suspends only that owner on background removal', () => {
  const data = catalog(alternatives())
  const grant = { [`${target.name}|${source}`]: true }
  const background = { name: 'Field Camp', source: 'XPHB', feats: [grant] }
  const withProvider = { ...data, backgrounds: [background] }
  const opening = actor()
  const character = {
    ...opening,
    background: background.name,
    backgroundSource: background.source,
    provenance: applyFeatGrantBlocks(
      opening.provenance,
      [grant],
      'background',
      background.name,
      background.source,
    ),
  }
  const fixedTarget = { name: target.name, source, fixedGrant: true as const }
  const saved = applyCharacterCommandResult(
    character,
    confirmFeatOptionsCommand(
      character,
      fixedTarget,
      {},
      declarationOptions(data, 0, 'Detect Magic|XPHB'),
      authority(character, withProvider),
    ),
  )
  expect(
    parseCharacterData(saved).data,
    parseCharacterData(saved).error ?? undefined,
  ).not.toBeNull()
  expect(authority(saved, withProvider).context.featCastings).toHaveLength(1)
  expect(
    authority({ ...saved, background: 'Unknown Background' }, withProvider).context.featCastings,
  ).toEqual([])
  expect(authority(saved, withProvider).context.abilityScores.total.intelligence).toBe(
    saved.abilityScores.intelligence + 1,
  )
})

const scheduled: FeatSpellDraft = {
  ...fixed,
  kind: 'scheduled',
  reference: '',
  rows: [
    { level: 0, source: 'known', usage: 'direct', reference: 'Light|XPHB#c' },
    { level: 0, source: 'innate', usage: 'will', reference: 'Mage Hand|XPHB#c' },
    { level: 3, source: 'prepared', usage: 'rest:2e', reference: 'Misty Step|XPHB#3' },
    { level: 5, source: 'known', usage: 'daily:pb', count: 1, filter: 'level=1|school=D;E' },
    { level: 7, source: 'innate', usage: 'ritual', reference: 'Burning Hands|XPHB' },
  ],
}
function scheduledOptions(data: GameData, spells: string[] = []): FeatOptionSelections {
  const block = getHomebrewFeatSpellDeclarations(
    data.feats.find((feat) => feat.name === target.name)!,
  )[0]
  return {
    deriveGrantsFromHomebrew: true,
    homebrewSpellSelections: {
      activeBlock: block.id,
      blocks: [
        {
          id: block.id,
          label: block.label,
          spellcastingAbility: 'wis',
          choices: spells.length ? [{ id: block.choices[0].id, spells }] : [],
        },
      ],
    },
  }
}
function scheduledLevel(character: Character, levels: number): Character {
  return {
    ...character,
    classProgression: character.classProgression.map((entry, index) =>
      index === 0 ? { ...entry, levels } : entry,
    ),
  }
}
test('scheduled authoring round-trips native gains and rejects conflicting filters and lost rank modifiers', () => {
  const row = authored(scheduled)
  expect(getHomebrewFeatSpellDeclarations({ ...row, installedHomebrew: true })[0].rule.kind).toBe(
    'scheduled',
  )
  const read = readAuthoredFeatSpellDraft(row as unknown as Record<string, unknown>)!
  expect(read.draft.rows).toEqual(expect.arrayContaining(scheduled.rows!))
  expect({
    ...row,
    ...writeAuthoredFeatSpellDraft(row as unknown as Record<string, unknown>, read.draft),
  }).toEqual(row)
  const cantripPool = authored({
    ...scheduled,
    rows: [{ level: 0, source: 'known', usage: 'will', pool: ['Light|XPHB#c'], count: 1 }],
  })
  const cantripDraft = readAuthoredFeatSpellDraft(
    cantripPool as unknown as Record<string, unknown>,
  )!
  expect(cantripDraft.draft.rows?.[0].pool).toEqual(['Light|XPHB#c'])
  expect(getHomebrewFeatSpellDeclarations({ ...cantripPool, installedHomebrew: true })[0].id).toBe(
    getHomebrewFeatSpellDeclarations({
      ...cantripPool,
      ...writeAuthoredFeatSpellDraft(
        cantripPool as unknown as Record<string, unknown>,
        cantripDraft.draft,
      ),
      installedHomebrew: true,
    })[0].id,
  )
  const changed = JSON.parse(JSON.stringify(row)) as Feat5e
  const blocks =
    changed.additionalSpells as import('@/types/additionalSpells').AdditionalSpellBlock[]
  blocks[0].known!['5'] = { daily: { pb: [{ choose: 'level=1|school=V' }] } }
  expect(getHomebrewFeatSpellDeclarations({ ...changed, installedHomebrew: true })).toEqual([])
  for (const rows of [
    [{ level: 0, source: 'known' as const, usage: 'will', pool: ['Sleep|XPHB#3'], count: 1 }],
  ])
    expect(
      getHomebrewFeatSpellDeclarations({
        ...authored({ ...scheduled, rows }),
        installedHomebrew: true,
      }),
    ).toEqual([])
})

test('spell packages reject additional setup and scheduled fixed training remains independently owned', () => {
  const row = authored(scheduled)
  for (const training of [
    { skillProficiencies: [{ any: 1 }] },
    { expertise: [{ anyProficientSkill: 1 }] },
    {
      optionalfeatureProgression: [
        { name: 'Technique', featureType: ['HB:T'], progression: { '*': 1 } },
      ],
    },
  ]) {
    for (const variant of [authored(), authored({ ...fixed, kind: 'linked' }), row]) {
      const combined = { ...variant, ...training } as Feat5e
      const document = JSON.stringify({ _meta: homebrewPackFixture._meta, feat: [combined] })
      const preview = prepareHomebrewPack(document, base, [], undefined, true)
      expect(preview.ok).toBe(true)
      if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
      expect(preview.data.feats).toEqual([])
      expect(getHomebrewFeatSpellDeclarations({ ...combined, installedHomebrew: true })).toEqual([])
      const retained = homebrewCollection(
        reconcileHomebrewEntries({ revision: null, packs: [] }, [
          {
            id: 'origin',
            filename: 'combined.json',
            document,
            sources: [{ id: source, name: 'Magic', version: '1' }],
            selection: preview.partial?.selection,
          },
        ]),
      )
      expect(retained.origins[0].document).toBe(document)
      expect(retained.entries[0].approved).toBe(false)
    }
  }
  expect(catalog(row).feats).toHaveLength(1)
  const data = catalog({
    ...row,
    skillProficiencies: [{ stealth: true }],
    toolProficiencies: [{ "cartographer's tools": true }],
    languageProficiencies: [{ elvish: true }],
  })
  const saved = select(actor(), data, scheduledOptions(data))
  const effective = authority(saved, data).effectiveCharacter
  expect(effective.proficiencies.skills).toContain('stealth')
  expect(effective.proficiencies.tools).toContain("cartographer's tools")
  expect(effective.proficiencies.languages).toContain('elvish')
  const removed = applyCharacterCommandResult(
    saved,
    replaceBonusFeatSelectionsCommand(saved, saved.provenance, []),
  )
  expect(authority(removed, data).effectiveCharacter.proficiencies.skills).not.toContain('stealth')
})

test('earned schedule choices retain future intent without early spells and project independent per-spell usage and acquired access', async () => {
  const data = catalog(authored(scheduled))
  const low = select(actor(), data, scheduledOptions(data))
  expect(parseCharacterData(low).data).not.toBeNull()
  const atOne = authority(low, data)
  expect(atOne.context.featCastings[0].profile.cantrips).toEqual(['Light|XPHB'])
  expect(
    collectKnownSpells(atOne.context.featCastings.map((casting) => casting.profile)).cantrips,
  ).not.toContain('Mage Hand|XPHB')
  expect(atOne.context.featCastings[0].spellUses).toContainEqual(
    expect.objectContaining({
      reference: 'Mage Hand|XPHB',
      castOnly: true,
      allowsSpellSlots: false,
      note: expect.stringContaining('at will'),
    }),
  )
  expect(
    getFeatSetupStatus(low, atOne.effectiveCharacter, target, atOne.feats, undefined, atOne.lookups)
      .complete,
  ).toBe(true)
  const high = scheduledLevel(low, 5)
  const unfinished = authority(high, data)
  expect(
    getFeatSetupStatus(
      high,
      unfinished.effectiveCharacter,
      target,
      unfinished.feats,
      undefined,
      unfinished.lookups,
    ).complete,
  ).toBe(false)
  const finished = applyCharacterCommandResult(
    high,
    confirmFeatOptionsCommand(
      high,
      target,
      high.specialFeats![0].options!,
      scheduledOptions(data, ['Detect Magic|XPHB']),
      authority(high, data),
    ),
  )
  expect(parseCharacterData(JSON.parse(JSON.stringify(finished))).data).not.toBeNull()
  const current = authority(finished, data)
  expect(current.context.featCastings[0].profile).toMatchObject({
    spellsKnown: ['Detect Magic|XPHB'],
    preparedSpells: ['Misty Step|XPHB'],
  })
  const uses = current.context.featCastings[0].spellUses
  expect(uses.find((use) => use.reference === 'Misty Step|XPHB')?.note).toMatch(
    /2 times.*short or long rest.*level 3/,
  )
  expect(uses.find((use) => use.reference === 'Detect Magic|XPHB')?.note).toContain(
    'proficiency bonus',
  )
  expect(uses.some((use) => use.reference === 'Burning Hands|XPHB')).toBe(false)
  const down = scheduledLevel(finished, 1),
    downContext = authority(down, data)
  expect(downContext.context.featCastings[0].profile.spellsKnown).toEqual([])
  expect(
    down.specialFeats![0].options?.homebrewSpellSelections?.blocks[0].choices[0].spells,
  ).toEqual(['Detect Magic|XPHB'])
  expect(
    getFeatSetupStatus(
      down,
      downContext.effectiveCharacter,
      target,
      downContext.feats,
      undefined,
      downContext.lookups,
    ).complete,
  ).toBe(true)
  expect(
    authority(scheduledLevel(down, 5), data).context.featCastings[0].profile.spellsKnown,
  ).toEqual(['Detect Magic|XPHB'])
  expect(authority({ ...finished, allowedSources: ['XPHB'] }, data).context.featCastings).toEqual(
    [],
  )
  const ritual = authority(scheduledLevel(finished, 7), data)
  expect(ritual.context.featCastings[0].spellUses).toContainEqual(
    expect.objectContaining({
      reference: 'Burning Hands|XPHB',
      ritualOnly: true,
      castOnly: true,
      allowsSpellSlots: false,
    }),
  )
  expect(projectCharacterActions(ritual.context, ritual.rawLookups)).toContainEqual(
    expect.objectContaining({
      name: 'Misty Step',
      description: expect.stringContaining('short or long rest'),
    }),
  )
  const view = projectCharacterSheetViewModel(current.context, current.rawLookups)
  expect(JSON.stringify(view)).toContain('proficiency bonus')
  const pdf = await PDFDocument.load(await generateTestCharacterSheet(view, '2024-official'))
  const text = pdf
    .getForm()
    .getFields()
    .flatMap((field) => (field instanceof PDFTextField ? [field.getText() ?? ''] : []))
    .join(' ')
  expect(text).toContain('Misty Step')
  expect(text).toContain('short or long rest')
  expect(text).toContain('proficiency bonus')
})

test('counted scheduled choices and inherited ability are source-owned while an independent spell survives offline clearing', () => {
  const data = catalog(
    authored({
      ...scheduled,
      scheduleLinked: true,
      rows: [
        { level: 5, source: 'known', usage: 'daily:2e', filter: 'level=1|school=D;E', count: 2 },
      ],
    }),
  )
  const block = getHomebrewFeatSpellDeclarations(
    data.feats.find((feat) => feat.name === target.name)!,
  )[0]
  const choices = (spells: string[]): FeatOptionSelections => ({
    deriveGrantsFromHomebrew: true,
    deriveAbilityFromHomebrew: true,
    homebrewSpellSelections: {
      activeBlock: block.id,
      blocks: [
        {
          id: block.id,
          abilityScore: 'int',
          choices: spells.length ? [{ id: block.choices[0].id, spells }] : [],
        },
      ],
    },
  })
  const opening = actor()
  const independent = {
    ...opening,
    spells: {
      ...opening.spells,
      spellProfiles: [
        {
          id: 'special:unrestricted',
          type: 'special' as const,
          label: 'Bonus',
          alwaysPrepared: true,
          cantrips: [],
          spellsKnown: ['Sleep|XPHB'],
          preparedSpells: [],
          fixedSpells: [],
        },
      ],
    },
    provenance: addSpellGrant(
      opening.provenance,
      'Sleep|XPHB',
      makeSourceTag('manual', 'Independent spell', 'choice', 'XPHB'),
    ),
  }
  const low = select(independent, data, choices([]))
  expect(authority(low, data).context.abilityScores.total.intelligence).toBe(
    low.abilityScores.intelligence + 1,
  )
  expect(authority(low, data).context.featCastings).toEqual([])
  const high = scheduledLevel(low, 5)
  expect(() =>
    confirmFeatOptionsCommand(
      high,
      target,
      high.specialFeats![0].options!,
      choices(['Detect Magic|XPHB']),
      authority(high, data),
    ),
  ).toThrow()
  const saved = applyCharacterCommandResult(
    high,
    confirmFeatOptionsCommand(
      high,
      target,
      high.specialFeats![0].options!,
      choices(['Detect Magic|XPHB', 'Sleep|XPHB']),
      authority(high, data),
    ),
  )
  expect(parseCharacterData(saved).data).not.toBeNull()
  expect(authority(saved, data).context.featCastings[0].profile.spellsKnown).toEqual([
    'Detect Magic|XPHB',
    'Sleep|XPHB',
  ])
  expect(authority(saved, data).context.abilityScores.total.intelligence).toBe(
    saved.abilityScores.intelligence + 1,
  )
  const off = authority({ ...saved, allowedSources: ['XPHB'] }, data).context
  expect(off.featCastings).toEqual([])
  expect(off.abilityScores.total.intelligence).toBe(saved.abilityScores.intelligence)
  const cleared = applyCharacterCommandResult(
    saved,
    confirmFeatOptionsCommand(
      saved,
      target,
      saved.specialFeats![0].options!,
      {},
      authority(saved, { ...data, feats: [] }),
    ),
  )
  expect(parseCharacterData(cleared).data).not.toBeNull()
  expect(cleared.spells.spellProfiles[0].spellsKnown).toEqual(['Sleep|XPHB'])
  expect(authority(cleared, data).context.featCastings).toEqual([])
})

test('scheduled admission requires a distinct assignment across choice pools and fixed grants', () => {
  const rows = [
    { level: 0, source: 'known' as const, usage: 'will', pool: ['Sleep|XPHB'], count: 1 },
    { level: 0, source: 'known' as const, usage: 'daily:1e', pool: ['Sleep|XPHB'], count: 1 },
  ]
  for (const conflicting of [
    rows,
    [{ level: 0, source: 'known' as const, usage: 'will', pool: ['Sleep|XPHB#c'], count: 1 }],
    [rows[0], { level: 0, source: 'prepared' as const, usage: 'direct', reference: 'Sleep|XPHB' }],
  ]) {
    const row = authored({ ...scheduled, rows: conflicting })
    const preview = prepareHomebrewPack(
      JSON.stringify({ _meta: homebrewPackFixture._meta, feat: [row] }),
      base,
      [],
      undefined,
      true,
    )
    expect(preview.ok).toBe(true)
    if (!preview.ok) throw new Error('Expected a reference-preserving review')
    expect(preview.counts.feats ?? 0).toBe(0)
    expect(preview.partial?.references).toHaveLength(1)
  }
  const data = catalog(
    authored({
      ...scheduled,
      rows: [{ ...rows[0], pool: ['Sleep|XPHB', 'Misty Step|XPHB'] }, rows[1]],
    }),
  )
  const block = getHomebrewFeatSpellDeclarations(
    data.feats.find((feat) => feat.name === target.name)!,
  )[0]
  const steps = deriveFeatOptionSteps(
    data.feats.find((feat) => feat.name === target.name)!,
    1,
    block.id,
  )
  const step = steps.find((step) => step.kind === 'spells')!
  if (step.kind !== 'spells') throw new Error('Expected exact pool step')
  expect(
    base.spells
      .filter(createFeatSpellMatcher(step.chooseFilter, undefined, step.pool, true))
      .map((spell) => spell.name),
  ).toEqual(['Misty Step', 'Sleep'])
  const saved = select(actor(), data, {
    deriveGrantsFromHomebrew: true,
    homebrewSpellSelections: {
      activeBlock: block.id,
      blocks: [
        {
          id: block.id,
          spellcastingAbility: 'wis',
          choices: [
            { id: block.choices[0].id, spells: ['Misty Step|XPHB'] },
            { id: block.choices[1].id, spells: ['Sleep|XPHB'] },
          ],
        },
      ],
    },
  })
  expect(parseCharacterData(saved).data).not.toBeNull()
  expect(authority(saved, data).context.featCastings[0].profile.spellsKnown).toEqual([
    'Misty Step|XPHB',
    'Sleep|XPHB',
  ])
})

test('shared schedule pools keep one owner-addressed allowance through counted picks, runtime edits, reopen and source restoration', async () => {
  const shared: FeatSpellDraft = {
    ...scheduled,
    rows: [
      { level: 0, source: 'known', usage: 'daily:pb', reference: 'Misty Step|XPHB' },
      { level: 0, source: 'known', usage: 'daily:pb', filter: 'level=1|school=D;E', count: 2 },
      { level: 3, source: 'innate', usage: 'rest:2', reference: 'Mage Hand|XPHB#c' },
      { level: 3, source: 'innate', usage: 'rest:2', reference: 'Light|XPHB#c' },
      { level: 3, source: 'prepared', usage: 'rest:1e', reference: 'Burning Hands|XPHB' },
    ],
  }
  const row = authored(shared),
    data = catalog(row)
  const read = readAuthoredFeatSpellDraft(row as unknown as Record<string, unknown>)!
  expect(read.draft.rows).toEqual(expect.arrayContaining(shared.rows!))
  const character = select(
    actor(),
    data,
    scheduledOptions(data, ['Detect Magic|XPHB', 'Sleep|XPHB']),
  )
  const resources = (current: Character, sourceData = data) => {
    const context = authority(current, sourceData).context
    return getCharacterClassResources(current, () => undefined, {
      charismaModifier: 0,
      unlimitedWildShape: false,
      featCastings: context.featCastings,
    })
  }
  const [pool] = resources(character)
  expect(resources(character)).toHaveLength(1)
  expect(pool).toMatchObject({ max: 2, current: 2, restType: 'long', featOwner: true })
  expect(pool.usageText).toContain('1 use per casting')
  const uses = authority(character, data).context.featCastings[0].spellUses
  expect(uses).toHaveLength(3)
  expect(new Set(uses.map((use) => use.sharedResource?.key)).size).toBe(1)
  expect(
    uses.every(
      (use) => /Spend 1 use.*shared pool/.test(use.note) && !/Cast .* times/.test(use.note),
    ),
  ).toBe(true)
  const ordinaryTarget = {
    ...target,
    selectionKind: 'ordinary' as const,
    className: 'Fighter',
    classSource: 'XPHB',
    classLevel: 4,
  }
  const ownerActor = select(
    makeCharacterFixture({
      originSystem: '2024',
      allowedSources: ['XPHB', 'HB-BUNDLE:MAGIC'],
      classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 4 }],
    }),
    data,
    scheduledOptions(data, ['Detect Magic|XPHB', 'Sleep|XPHB']),
  )
  const ownerData = {
    ...data,
    classes: [
      makeClassFixture({
        name: 'Fighter',
        source: 'XPHB',
        classFeatures: ['Ability Score Improvement|Fighter|XPHB|4'],
      }),
    ],
  }
  const acquiredOrdinary = applyCharacterCommandResult(
    ownerActor,
    replaceFeatSelectionsCommand(ownerActor, ownerActor.provenance, [ordinaryTarget]),
  )
  const twoOwners = applyCharacterCommandResult(
    acquiredOrdinary,
    confirmFeatOptionsCommand(
      acquiredOrdinary,
      ordinaryTarget,
      {},
      scheduledOptions(ownerData, ['Detect Magic|XPHB', 'Sleep|XPHB']),
      authority(acquiredOrdinary, ownerData),
    ),
  )
  expect(
    parseCharacterData(twoOwners).data,
    parseCharacterData(twoOwners).error ?? undefined,
  ).not.toBeNull()
  const separate = resources(twoOwners, ownerData)
  expect(separate).toHaveLength(4)
  expect(new Set(separate.map(({ id }) => id)).size).toBe(4)
  expect(new Set(separate.map(({ label }) => label)).size).toBe(4)
  const routeNotes = authority(twoOwners, ownerData).context.featCastings.flatMap((casting) =>
    casting.spellUses.filter((use) => use.reference === 'Misty Step|XPHB').map((use) => use.note),
  )
  expect(routeNotes).toEqual(
    expect.arrayContaining([
      expect.stringContaining('Character feat:'),
      expect.stringContaining('Bonus feat:'),
    ]),
  )
  const removeBonus = applyCharacterCommandResult(
    twoOwners,
    replaceBonusFeatSelectionsCommand(twoOwners, twoOwners.provenance, []),
  )
  expect(resources(removeBonus, ownerData).map(({ id }) => id)).toEqual(
    separate.slice(0, 2).map(({ id }) => id),
  )
  const spent = changeRuntimePools(character, 'class-resource', [
    {
      id: pool.id,
      owner: { name: pool.className, source: pool.classSource },
      label: pool.label,
      max: pool.max,
      value: 1,
    },
  ])
  const reopened = parseCharacterData(JSON.parse(JSON.stringify({ ...character, ...spent.patch })))
    .data!
  expect(resources(reopened)[0]).toMatchObject({ id: pool.id, current: 1 })
  const high = scheduledLevel(reopened, 5)
  const highPools = resources(high)
  expect(highPools).toHaveLength(2)
  expect(highPools[0]).toMatchObject({ id: pool.id, max: 3, current: 1 })
  expect(highPools[1]).toMatchObject({
    max: 2,
    restType: 'short',
    recovery: { shortRest: 'all', longRest: 'all' },
  })
  const casting = authority(high, data).context.featCastings[0]
  expect(
    casting.spellUses.find((use) => use.reference === 'Burning Hands|XPHB')?.sharedResource,
  ).toBeUndefined()
  expect(casting.spellUses.find((use) => use.reference === 'Burning Hands|XPHB')?.note).toContain(
    'Cast once',
  )
  const reversed = scheduledOptions(data, ['Sleep|XPHB', 'Detect Magic|XPHB'])
  const edited = applyCharacterCommandResult(
    high,
    confirmFeatOptionsCommand(
      high,
      target,
      high.specialFeats![0].options!,
      reversed,
      authority(high, data),
    ),
  )
  expect(resources(edited).map(({ id }) => id)).toEqual(highPools.map(({ id }) => id))
  expect(resources({ ...edited, allowedSources: ['XPHB'] })).toEqual([])
  expect(resources(scheduledLevel(edited, 1))).toHaveLength(1)
  expect(resources(edited)[0].current).toBe(1)
  const cleared = applyCharacterCommandResult(
    edited,
    replaceBonusFeatSelectionsCommand(edited, edited.provenance, []),
  )
  expect(resources(cleared)).toEqual([])
  const actions = projectCharacterActions(
    authority(edited, data).context,
    authority(edited, data).rawLookups,
  )
  expect(actions.find((action) => action.name === 'Misty Step')?.description).toContain(
    'shared pool',
  )
  const view = projectCharacterSheetViewModel(
    authority(edited, data).context,
    authority(edited, data).rawLookups,
  )
  expect(view.classResourceRows.filter((resource) => resource.featOwner)).toHaveLength(2)
  const pdf = await PDFDocument.load(await generateTestCharacterSheet(view, '2024-official'))
  const text = pdf
    .getForm()
    .getFields()
    .flatMap((field) => (field instanceof PDFTextField ? [field.getText() ?? ''] : []))
    .join(' ')
  expect(text).toContain('shared pool')
  // A raw shared native declaration cannot certify independent-per-spell source prose.
  const conflict = structuredClone(row)
  conflict.entries = JSON.parse(
    JSON.stringify(conflict.entries).replace(
      /Spend 1 use from the shared pool/g,
      'Cast once per spell from the independent pool',
    ),
  )
  expect(getHomebrewFeatSpellDeclarations({ ...conflict, installedHomebrew: true })).toEqual([])
  const independent = authored({
    ...shared,
    rows: shared.rows!.map((term) => ({
      ...term,
      usage: term.usage === 'daily:pb' ? 'daily:pbe' : term.usage,
    })),
  })
  expect(
    readAuthoredFeatSpellDraft(
      independent as unknown as Record<string, unknown>,
    )?.draft.rows?.filter((term) => term.usage === 'daily:pbe'),
  ).toHaveLength(2)
  const independentData = catalog(independent)
  const independentActor = select(
    actor(),
    independentData,
    scheduledOptions(independentData, ['Detect Magic|XPHB', 'Sleep|XPHB']),
  )
  expect(resources(independentActor, independentData)).toEqual([])
  expect(
    authority(independentActor, independentData).context.featCastings[0].spellUses.every((use) =>
      use.note.includes('Cast a number of times equal to your proficiency bonus'),
    ),
  ).toBe(true)
})

test('normal Game Data shares native feat package setup, strict reopen, projection and current-source inverses', () => {
  const training: Feat5e = {
    name: 'Field Training',
    source,
    entries: ['Training.', { type: 'image', href: {} }],
    foundryAdvice: { unused: true },
    soundClip: 'unused.ogg',
    ability: [{ str: 1 }],
    armorProficiencies: [{ light: true }],
    skillProficiencies: [{ any: 1 }],
    toolProficiencies: [{ anyArtisansTool: 1 }],
  }
  for (const row of [alternatives(), authored(scheduled)]) {
    const installed = catalog(row)
    const normal = {
      ...base,
      feats: parseFeats({ feat: [row, training] }),
      sources: [
        ...base.sources,
        { abbreviation: source, name: 'Native data', group: 'homebrew' as const },
      ],
    }
    expect(normal.feats[0]).toMatchObject({ declaredFeatMechanics: true })
    expect(normal.feats[0].installedHomebrew).toBeUndefined()
    expect(deriveFeatOptionSteps(normal.feats[0])).toEqual(
      deriveFeatOptionSteps(installed.feats.find((feat) => feat.name === row.name)!),
    )
    const opening = { ...actor(), allowedSources: ['XPHB', source] }
    const options =
      Array.isArray(row.additionalSpells) && row.additionalSpells.length === 2
        ? declarationOptions(normal, 0, 'Detect Magic|XPHB')
        : scheduledOptions(normal)
    const saved = select(opening, normal, options)
    const read = parseCharacterData(JSON.parse(JSON.stringify(saved)))
    expect(read.error).toBeNull()
    if (!read.data) throw new Error('Expected strict reopen')
    const live = authority(read.data, normal)
    expect(
      getFeatSetupStatus(
        read.data,
        live.effectiveCharacter,
        target,
        live.feats,
        undefined,
        live.lookups,
      ).complete,
    ).toBe(true)
    expect(live.context.featCastings).toHaveLength(1)
    const lost = authority(read.data, { ...normal, feats: [] })
    expect(lost.context.featCastings).toEqual([])
    expect(authority(read.data, normal).context.featCastings[0].profile).toEqual(
      live.context.featCastings[0].profile,
    )
    const cleared = applyCharacterCommandResult(
      read.data,
      confirmFeatOptionsCommand(
        read.data,
        target,
        read.data.specialFeats![0].options!,
        {},
        authority(read.data, { ...normal, feats: [] }),
      ),
    )
    expect(parseCharacterData(cleared).data).not.toBeNull()
    expect(authority(cleared, normal).context.featCastings).toEqual([])
    expect(
      authority({ ...read.data, allowedSources: ['XPHB'] }, normal).context.featCastings,
    ).toEqual([])
  }
  const [native] = parseFeats({ feat: [training] })
  expect(native).toMatchObject({
    declaredFeatMechanics: true,
    foundryAdvice: training.foundryAdvice,
    soundClip: training.soundClip,
  })
  expect(native.entries).toEqual(training.entries)
  expect(deriveFeatOptionSteps(native)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: 'proficiency', domain: 'tools' }),
      expect.objectContaining({ kind: 'proficiency', domain: 'skills' }),
    ]),
  )
  const normalTraining = {
    ...base,
    feats: parseFeats({ feat: [{ ...training, toolProficiencies: undefined }] }),
    sources: [
      ...base.sources,
      { abbreviation: source, name: 'Native data', group: 'homebrew' as const },
    ],
  }
  const trainingTarget = { name: training.name, source, selectionKind: 'bonus' as const }
  const opening = { ...actor(), allowedSources: ['XPHB', source] }
  const acquired = applyCharacterCommandResult(
    opening,
    replaceBonusFeatSelectionsCommand(opening, opening.provenance, [trainingTarget]),
  )
  const trained = applyCharacterCommandResult(
    acquired,
    confirmFeatOptionsCommand(
      acquired,
      trainingTarget,
      {},
      { skills: ['arcana'] },
      authority(acquired, normalTraining),
    ),
  )
  const computed = authority(trained, normalTraining).context
  expect(computed.effectiveCharacter.proficiencies.skills).toContain('arcana')
  expect(computed.effectiveCharacter.proficiencies.armor).toContain('light')
  expect(computed.abilityScores.total.strength).toBe(trained.abilityScores.strength + 1)
  const legacyFixed = {
    ...trained,
    provenance: addAbilityBonus(trained.provenance, {
      ability: 'strength',
      value: 1,
      sourceTag: getFeatOptionSourceTag(trainingTarget),
    }),
  }
  expect(authority(legacyFixed, normalTraining).context.abilityScores.total.strength).toBe(
    trained.abilityScores.strength + 1,
  )
  expect(parseCharacterData(trained).data).not.toBeNull()
  expect(
    authority(trained, { ...normalTraining, feats: [] }).effectiveCharacter.proficiencies.skills,
  ).not.toContain('arcana')
  const rejected = parseFeats({
    feat: [
      {
        ...training,
        savingThrowProficiencies: [{ wis: true }],
        installedHomebrew: true,
        declaredFeatMechanics: true,
      },
      {
        ...training,
        name: 'Magic Initiate',
        source: 'XPHB',
        installedHomebrew: true,
        declaredFeatMechanics: true,
      },
      { ...training, _copy: { name: 'Other', source }, declaredFeatMechanics: true },
    ],
  })
  expect(rejected.every((row) => !row.declaredFeatMechanics && !row.installedHomebrew)).toBe(true)
})
