import { describe, expect, test } from 'vitest'
import { getPsionicChoiceId } from '@/lib/5etools/psionicIdentity'
import {
  decodeCharacterImport,
  duplicateCharacter,
  getDuplicateCharacterName,
  getImportedCharacterName,
  prepareCharacterDownload,
  prepareLibraryDownload,
  prepareUnsupportedCharacterDownload,
} from '@/lib/character/characterTransfer'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import { replaceBonusFeatSelectionsCommand } from '@/lib/character/commands/featCommands'
import {
  getCustomCompanionCreatureReferences,
  manualCompanionFormKey,
} from '@/lib/character/companionBestiary'
import {
  collectHomebrewDependencies,
  createHomebrewTransferNotice,
} from '@/lib/character/homebrewTransfer'
import { customCompanionSchema } from '@/lib/schema/customCompanionSchema'
import { validateCharacterData } from '@/store/characterStore'
import type { Character } from '@/types/character'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { prepareCharacterImport } from '../fixtures/validatedCharacterTransfer'

function makeUsedCharacter() {
  return makeCharacterFixture({
    id: 'source-character',
    name: 'Source Hero',
    race: 'Test Lineage',
    raceSource: 'TEST',
    portrait: 'data:image/png;base64,example',
    hitPoints: { current: 7, temporary: 3 },
    hitPointsInitialized: true,
    inspiration: true,
    deathSaves: { successes: 2, failures: 1 },
    conditions: ['test condition'],
    exhaustion: 2,
    hitDiceUsed: { 'fighter|phb': 1 },
    classResources: { 'test-resource': 2 },
    spells: {
      ...makeCharacterFixture().spells,
      spellSlots: { 1: { max: 3, used: 2 } },
      pactSpellSlots: { 1: { max: 1, used: 1 } },
    },
  })
}

describe('character transfer', () => {
  test.each([
    ['War\u0000forged', 'War_forged.tbc'],
    ['CON', '_CON.tbc'],
    ['LPT².backup', '_LPT².backup.tbc'],
  ])('suggests a portable filename for %j while keeping the saved name', (name, filename) => {
    const file = prepareCharacterDownload(makeCharacterFixture({ name }))
    expect(file.filename).toBe(filename)
    expect(JSON.parse(file.text).name).toBe(name)
  })

  test('creates an independent exact copy with fresh identity metadata', () => {
    const source = makeUsedCharacter()
    const copy = duplicateCharacter(source, {
      id: 'exact-copy',
      name: 'Source Hero (Copy)',
      now: '2026-09-15T00:00:00.000Z',
    })

    expect(copy).toMatchObject({
      id: 'exact-copy',
      name: 'Source Hero (Copy)',
      hitPoints: source.hitPoints,
      conditions: source.conditions,
      createdAt: '2026-09-15T00:00:00.000Z',
      lastModified: '2026-09-15T00:00:00.000Z',
    })
    copy.hitPoints.current = 1
    expect(source.hitPoints.current).toBe(7)
  })

  test('generates collision-free copy names', () => {
    expect(getDuplicateCharacterName('Hero', ['Hero (Copy)'])).toBe('Hero (Copy 2)')
    expect(getDuplicateCharacterName('Hero', ['Hero (Copy)', 'Hero (Copy 2)'])).toBe(
      'Hero (Copy 3)',
    )
  })

  test('exports complete character records and round-trips a versioned library backup', () => {
    const first = makeUsedCharacter()
    const second = makeCharacterFixture({ id: 'second', name: 'Second/Hero' })
    const single = prepareCharacterDownload(second)
    expect(single.filename).toBe('Second_Hero.tbc')
    expect(JSON.parse(single.text)).toEqual(second)
    expect(JSON.parse(prepareCharacterDownload(first).text).portrait).toBe(first.portrait)

    const backup = prepareLibraryDownload([first, second], '2026-09-28T10:00:00.000Z')
    expect(backup.filename).toBe('tavern-born-library-2026-09-28.tbclib')
    const parsed = prepareCharacterImport(backup.text, backup.filename, validateCharacterData)
    expect(parsed.isLibraryBackup).toBe(true)
    expect(parsed.failures).toEqual([])
    expect(parsed.characters.map((entry) => entry.character)).toEqual([first, second])
    expect(parsed.characters[0]?.character.portrait).toBe(first.portrait)
    expect(parsed.characters[0]?.character.raceSource).toBe('TEST')
  })

  test('exports only used homebrew pack identities and detects another file with the same version', () => {
    const pack = {
      id: 'profile-local-id',
      filename: 'unsafe-metadata-not-transferred.json',
      document: '{"_meta":{"source":"TEST"}}',
      sources: [{ id: 'Voyagé_2', name: 'Test Races', version: '1.2.3' }],
    }
    const first = { ...makeUsedCharacter(), raceSource: 'Voyagé_2' }
    const other = makeCharacterFixture({ allowedSources: ['Voyagé_2'] })
    const single = prepareCharacterDownload(first, [pack])
    const decoded = decodeCharacterImport(single.text, single.filename)
    expect(decoded).toMatchObject({
      isLibraryBackup: false,
      failures: [],
      characters: [{ character: first }],
    })
    const manifest = decoded.characters[0].homebrew
    expect(manifest).toEqual([
      {
        sources: [{ id: 'Voyagé_2', version: '1.2.3' }],
        digest: expect.stringMatching(/^[a-f0-9]{64}$/),
      },
    ])
    expect(single.text).not.toContain(pack.id)
    expect(single.text).not.toContain(pack.filename)
    expect(single.text).not.toContain(pack.document)
    expect(createHomebrewTransferNotice([])(manifest)).toContain('Missing Voyagé_2 (1.2.3)')
    expect(
      createHomebrewTransferNotice([{ ...pack, document: pack.document + ' ' }])(manifest),
    ).toContain('Different file installed for Voyagé_2 (1.2.3)')
    expect(
      createHomebrewTransferNotice([{ ...pack, id: 'destination-id' }])(manifest),
    ).toBeUndefined()
    const backup = prepareLibraryDownload([other, first], '2026-09-28T10:00:00.000Z', [pack])
    const entries = decodeCharacterImport(backup.text, backup.filename).characters
    expect(entries.map(({ homebrew }) => homebrew)).toEqual([undefined, manifest])
    const malformed = JSON.parse(single.text)
    malformed.homebrew = [Array(17).fill(manifest?.[0])]
    expect(decodeCharacterImport(JSON.stringify(malformed), single.filename)).toMatchObject({
      failures: [],
      characters: [{ character: first, homebrew: undefined }],
    })
    expect(JSON.parse(prepareCharacterDownload(other, [pack]).text)).toEqual(other)
  })

  test('exports separate pack dependencies for chosen and fixed origin feat printings', () => {
    const selected = makeCharacterFixture({
      id: 'selected',
      originSystem: '2024',
      raceSource: 'XPHB',
    })
    selected.provenance.choices.push({
      id: 'human-origin-feat',
      domain: 'feats',
      sourceTag: {
        sourceType: 'race',
        sourceName: 'Human',
        sourceRef: 'XPHB',
        grantType: 'choice',
        label: 'Human',
      },
      chooseCount: 1,
      optionPool: [],
      selected: ['Trail Guide'],
      selectedRefs: [{ name: 'Trail Guide', source: 'ChoicePack' }],
      status: 'resolved',
    })
    const fixed = makeCharacterFixture({
      id: 'fixed',
      originSystem: '2024',
      backgroundSource: 'XPHB',
    })
    fixed.provenance.feats['trail guide'] = [
      {
        sourceType: 'background',
        sourceName: 'Soldier',
        sourceRef: 'XPHB',
        grantType: 'fixed',
        grantSource: 'GrantPack',
        label: 'Soldier',
      },
    ]
    const packs = ['ChoicePack', 'GrantPack'].map((id) => ({
      id,
      filename: `${id}.json`,
      document: JSON.stringify({ feat: [{ name: 'Trail Guide', source: id }] }),
      sources: [{ id, name: id, version: '1.0.0' }],
    }))
    const backup = prepareLibraryDownload([selected, fixed], '2026-09-28T10:00:00.000Z', packs)
    const { characters } = decodeCharacterImport(backup.text, backup.filename)
    expect(characters.map(({ homebrew }) => homebrew?.flatMap(({ sources }) => sources))).toEqual([
      [{ id: 'ChoicePack', version: '1.0.0' }],
      [{ id: 'GrantPack', version: '1.0.0' }],
    ])
    expect(createHomebrewTransferNotice([])(characters[0].homebrew)).toContain('Missing ChoicePack')
    expect(createHomebrewTransferNotice([])(characters[1].homebrew)).toContain('Missing GrantPack')
  })

  test('keeps valid backup entries when another entry fails validation', () => {
    const valid = makeUsedCharacter()
    const backup = JSON.stringify({
      kind: 'tavern-born-library',
      version: 1,
      exportedAt: '2026-09-28T10:00:00.000Z',
      characters: [valid, { ...valid, name: 'Broken', proficiencies: { weapons: [{}] } }],
    })
    const prepared = prepareCharacterImport(backup, 'party.tbclib', validateCharacterData)

    expect(prepared.characters.map((entry) => entry.character.name)).toEqual(['Source Hero'])
    expect(prepared.failures).toEqual([
      expect.objectContaining({
        label: 'party.tbclib · Broken',
        kind: 'validation',
      }),
    ])
    expect(prepareCharacterImport('{broken', 'broken.tbc', validateCharacterData).failures).toEqual(
      [expect.objectContaining({ kind: 'parse' })],
    )
    expect(
      prepareCharacterImport(
        JSON.stringify({ kind: 'tavern-born-library', version: 99, characters: [valid] }),
        'future.tbclib',
        validateCharacterData,
      ).failures,
    ).toEqual([expect.objectContaining({ kind: 'format' })])
  })

  test.each([
    true,
    false,
  ])('round-trips a two-digit Custom score with the override set to %s', (allowAbilityScoresAbove20) => {
    const base = makeCharacterFixture()
    const actor = {
      ...base,
      abilityScores: { ...base.abilityScores, strength: 99 },
      variantRules: { abilityScoreMethod: 'custom' as const, allowAbilityScoresAbove20 },
    }
    const { text, filename } = prepareCharacterDownload(actor)
    const reopened = prepareCharacterImport(text, filename, validateCharacterData)
    expect(reopened.failures).toEqual([])
    expect(reopened.characters[0].character.abilityScores.strength).toBe(99)
    expect(reopened.characters[0].character.variantRules?.allowAbilityScoresAbove20).toBe(
      allowAbilityScoresAbove20,
    )
    const invalid = { ...actor, abilityScores: { ...actor.abilityScores, strength: 100 } }
    const rejected = prepareCharacterImport(
      JSON.stringify(invalid),
      filename,
      validateCharacterData,
    )
    expect(rejected.failures).toHaveLength(1)
    expect(rejected.characters).toEqual([])
  })

  test('prepares collision-free imported names', () => {
    expect(getImportedCharacterName('Hero', ['hero'])).toBe('Hero (Imported)')
    expect(getImportedCharacterName('Hero', ['hero', 'HERO (IMPORTED)'])).toBe('Hero (Imported 2)')
    expect(getImportedCharacterName('Other', ['Hero'])).toBe('Other')
    const longName = 'H'.repeat(100)
    const firstCollision = getImportedCharacterName(longName, [longName])
    const secondCollision = getImportedCharacterName(longName, [longName, firstCollision])
    expect(firstCollision).toHaveLength(100)
    expect(secondCollision).toHaveLength(100)
    expect(firstCollision).toMatch(/ \(Imported\)$/)
    expect(secondCollision).toMatch(/ \(Imported 2\)$/)
  })

  test('exports a single incompatible original in the existing character file format', () => {
    const original = { name: 'Old/Hero', schemaVersion: 0, retired: { value: true } }
    const backup = prepareUnsupportedCharacterDownload([original])
    expect(backup).toEqual({
      filename: 'Old_Hero-legacy-backup.tbc',
      text: JSON.stringify(original, null, 2),
    })
  })
})

test('receipt-only deleted content exports its identity without bodies and rejects an unreadable oversized manifest', () => {
  const character = makeUsedCharacter()
  const receipt = { sources: [{ id: 'TEST', version: '1' }], digest: 'a'.repeat(64) }
  const missing = { family: 'race' as const, name: character.race, source: 'TEST', receipt }
  expect(collectHomebrewDependencies([character], [], [missing, missing])).toEqual([[receipt]])
  const file = prepareCharacterDownload(character, [], [missing])
  expect(decodeCharacterImport(file.text, file.filename).characters[0].homebrew).toEqual([receipt])
  expect(() =>
    collectHomebrewDependencies(
      [character],
      [],
      Array.from({ length: 17 }, (_, index) => ({
        ...missing,
        receipt: { ...receipt, digest: index.toString(16).padStart(64, '0') },
      })),
    ),
  ).toThrow('more homebrew file references')
})

test('feat option picks retain a cross-pack dependency and a deleted option receipt', () => {
  const character = makeCharacterFixture({
    specialFeats: [
      {
        id: 'training',
        description: '',
        name: 'Training',
        source: 'FEAT',
        options: { optionalFeatures: ['Footwork|OPTIONS'], deriveGrantsFromHomebrew: true },
      },
    ],
  })
  const pack = {
    id: 'options',
    filename: 'options.json',
    document: '{}',
    sources: [{ id: 'OPTIONS', name: 'Options', version: '1' }],
  }
  const dependencies = collectHomebrewDependencies([character], [pack])
  expect(dependencies?.[0]).toEqual([
    { sources: [{ id: 'OPTIONS', version: '1' }], digest: expect.any(String) },
  ])
  const receipt = { sources: [{ id: 'OPTIONS', version: 'old' }], digest: 'b'.repeat(64) }
  const retired = {
    family: 'optionalfeature' as const,
    name: 'Footwork',
    source: 'OPTIONS',
    receipt,
  }
  expect(collectHomebrewDependencies([character], [], [retired])).toEqual([[receipt]])
  const psionicReceipt = { ...retired, family: 'psionic' as const }
  const unrelatedFeat = makeCharacterFixture({
    specialFeats: [{ id: 'unrelated', name: 'Footwork', source: 'OPTIONS', description: '' }],
  })
  expect(collectHomebrewDependencies([unrelatedFeat], [], [psionicReceipt])).toBeUndefined()
  const psionicActor = makeCharacterFixture({
    classProgression: [{ name: 'Mystic', source: 'UATheMysticClass', levels: 1 }],
    classChoiceSelections: [
      {
        choiceId: getPsionicChoiceId(
          { type: 'class', name: 'Mystic', source: 'UATheMysticClass' },
          'talent',
        ),
        label: 'Psionic Talents',
        kind: 'psionic',
        className: 'Mystic',
        classSource: 'UATheMysticClass',
        classLevel: 1,
        selected: [{ entityType: 'psionic', name: 'Footwork', source: 'OPTIONS', slotLevel: 1 }],
      },
    ],
  })
  expect(collectHomebrewDependencies([psionicActor], [pack])).toEqual(dependencies)
  expect(collectHomebrewDependencies([psionicActor], [], [psionicReceipt])).toEqual([[receipt]])
  const psionicFile = prepareCharacterDownload(psionicActor, [pack])
  expect(
    prepareCharacterImport(psionicFile.text, psionicFile.filename, validateCharacterData).failures,
  ).toEqual([])
  const downloaded = prepareCharacterDownload(character, [pack])
  expect(
    decodeCharacterImport(downloaded.text, downloaded.filename).characters[0].homebrew,
  ).toEqual(dependencies?.[0])
})

test('inactive addressed spell choices retain their portable dependency and deleted spell receipt', () => {
  const activeBlock = 'a'.repeat(64)
  const opening = makeCharacterFixture()
  const acquired = applyCharacterCommandResult(
    opening,
    replaceBonusFeatSelectionsCommand(opening, opening.provenance, [
      { name: 'Magic', source: 'FEAT' },
    ]),
  )
  const character: Character = {
    ...acquired,
    specialFeats: [
      {
        ...acquired.specialFeats![0],
        id: 'magic',
        description: '',
        name: 'Magic',
        source: 'FEAT',
        options: {
          deriveGrantsFromHomebrew: true,
          homebrewSpellSelections: {
            activeBlock,
            blocks: [
              { id: activeBlock, spellcastingAbility: 'wis', choices: [] },
              {
                id: 'b'.repeat(64),
                label: 'Old package',
                spellcastingAbility: 'int',
                choices: [{ id: 'c'.repeat(64), spells: ['Lost Spell|OPTIONS'] }],
              },
            ],
          },
        },
      },
    ],
  }
  const pack = {
    id: 'options',
    filename: 'options.json',
    document: '{}',
    sources: [{ id: 'OPTIONS', name: 'Options', version: '1' }],
  }
  const file = prepareCharacterDownload(character, [pack])
  const decoded = decodeCharacterImport(file.text, file.filename).characters[0]
  expect(decoded.homebrew).toEqual([
    { sources: [{ id: 'OPTIONS', version: '1' }], digest: expect.any(String) },
  ])
  expect(decoded.character).toMatchObject({
    specialFeats: [
      {
        options: {
          homebrewSpellSelections: character.specialFeats![0].options!.homebrewSpellSelections,
        },
      },
    ],
  })
  const imported = prepareCharacterImport(file.text, file.filename, validateCharacterData)
  expect(imported.failures).toEqual([])
  expect(imported.characters).toHaveLength(1)
  const receipt = { sources: [{ id: 'OPTIONS', version: 'old' }], digest: 'd'.repeat(64) }
  const retired = { family: 'spell' as const, name: 'Lost Spell', source: 'OPTIONS', receipt }
  expect(collectHomebrewDependencies([character], [], [retired])).toEqual([[receipt]])
})

test('companion-only current and dormant creature intent travels without treating snapshots or spell tuples as dependencies', () => {
  const target = { name: 'Bull', source: 'CURRENT' }
  const dormant = { name: 'Old Bull', source: 'DORMANT' }
  const wrapped = { name: 'Other Bull', source: 'WRAPPED' }
  const spellSetup = {
    spell: { name: 'Find Familiar', source: 'SPELL' },
    profileId: 'profile',
    level: 1,
  }
  const bad = JSON.stringify([
    'spell',
    JSON.stringify(['spell', 'spell']),
    'profile',
    'unknown spirit',
    'bestiary:["invalid","INVALID"]',
  ])
  const companion = customCompanionSchema.parse({
    id: '00000000-0000-4000-8000-000000000001',
    name: 'Scout',
    companionType: 'pet',
    size: 'L',
    bestiary: target,
    formEdits: {
      [manualCompanionFormKey(undefined, dormant)]: { size: 'L' },
      [manualCompanionFormKey(undefined, wrapped, spellSetup)]: { size: 'L' },
      [bad]: { size: 'M' },
      'future:bestiary:["unknown","INVALID"]': { size: 'M' },
      [manualCompanionFormKey(undefined, { name: 'x'.repeat(2000), source: 'INVALID' })]: {
        size: 'M',
      },
    },
  })
  const actor = makeCharacterFixture({ customCompanions: [companion], allowedSources: [] })
  const packs = ['CURRENT', 'DORMANT', 'WRAPPED', 'SPELL', 'INVALID'].map((source) => ({
    id: source,
    filename: `${source}.json`,
    document: '{}',
    sources: [{ id: source, name: source, version: '1' }],
  }))
  const dependencies = collectHomebrewDependencies([actor], packs)!
  expect(dependencies[0].map(({ sources }) => sources[0].id)).toEqual([
    'CURRENT',
    'DORMANT',
    'WRAPPED',
  ])
  const download = prepareCharacterDownload(actor, packs)
  const reopened = prepareCharacterImport(download.text, download.filename, validateCharacterData)
  expect(reopened.failures).toEqual([])
  expect(reopened.characters[0].character.customCompanions).toEqual([companion])
  const receipt = { sources: [{ id: 'CURRENT', version: 'old' }], digest: 'e'.repeat(64) }
  const retired = { family: 'monster' as const, ...target, receipt }
  expect(collectHomebrewDependencies([actor], [], [retired])).toEqual([[receipt]])
  const snapshot = customCompanionSchema.parse({
    ...companion,
    formEdits: undefined,
    snapshot: { ...target, size: ['L'], hp: { average: 36 } },
    spellSetup: { spell: { name: 'Simulacrum', source: 'PHB' }, profileId: 'profile', level: 7 },
  })
  expect(
    collectHomebrewDependencies(
      [makeCharacterFixture({ customCompanions: [snapshot] })],
      [packs[0]],
      [retired],
    ),
  ).toBeUndefined()
  const familiar = { ...companion, formEdits: undefined, spellSetup }
  expect(getCustomCompanionCreatureReferences([familiar])).toEqual([target])

  // Actual producer outputs can exceed the old 500-character key bound after JSON escaping.
  const long = { name: '\u0130'.repeat(160), source: 'S'.repeat(128) }
  const escapedSetup = {
    ...spellSetup,
    profileId: '\u0001'.repeat(250),
    summonForm: '\u0002'.repeat(160),
    battleForm: 'Brute' as const,
  }
  const key = manualCompanionFormKey(undefined, long, escapedSetup)
  expect(key.length).toBeGreaterThan(500)
  const escaped = customCompanionSchema.parse({
    ...companion,
    bestiary: long,
    formEdits: { [key]: { size: 'M' } },
  })
  expect(getCustomCompanionCreatureReferences([{ ...escaped, bestiary: undefined }])).toEqual([
    { name: long.name.toLowerCase(), source: long.source.toLowerCase() },
  ])
})
