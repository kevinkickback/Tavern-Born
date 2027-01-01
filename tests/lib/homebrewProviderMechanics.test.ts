import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { createEmptyGameData } from '@/lib/5etools/emptyGameData'
import { prepareHomebrewPack } from '@/lib/5etools/homebrewPack'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { createCharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { buildClassChoiceFeatureCatalogs } from '@/lib/character/classChoiceFeatureCatalogs'
import { applyBackgroundSelectionCommand } from '@/lib/character/commands/backgroundCommands'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import {
  commitFeatOptionsCommand,
  replaceBonusFeatSelectionsCommand,
} from '@/lib/character/commands/featCommands'
import type { Feat5e } from '@/types/5etools'
import { makeCharacterFixture } from '../fixtures/characterFixtures'

test('unavailable Homebrew providers revoke official feat-option benefits without losing an independent copy or saved setup', () => {
  const skilled = (
    JSON.parse(readFileSync('resources/srd/data/feats.json', 'utf8')) as { feat: Feat5e[] }
  ).feat.find((row) => row.name === 'Skilled' && row.source === 'XPHB')!
  const base = createEmptyGameData()
  base.feats = [skilled]
  base.sources = [{ abbreviation: 'XPHB', name: 'Core', group: 'core' }]
  const preview = prepareHomebrewPack(
    JSON.stringify({
      _meta: {
        sources: [
          { json: 'ProviderHB', full: 'Provider HB', abbreviation: 'PHBrew', version: '1' },
        ],
        edition: 'one',
      },
      background: [
        {
          name: 'Study Background',
          source: 'ProviderHB',
          ability: [{ choose: { weighted: { from: ['str', 'con', 'wis'], weights: [2, 1] } } }],
          feats: [{ 'Skilled|XPHB': true }],
          entries: ['A background.'],
        },
      ],
    }),
    base,
    [],
    undefined,
    true,
  )
  if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
  const background = preview.data.backgrounds[0]
  let saved = makeCharacterFixture({
    originSystem: '2024',
    race: '',
    raceSource: undefined,
    background: '',
    backgroundSource: undefined,
    classProgression: [],
    allowedSources: ['ProviderHB'],
  })
  saved = applyCharacterCommandResult(
    saved,
    applyBackgroundSelectionCommand(
      saved,
      saved.provenance,
      background,
      [],
      new Map(),
      {},
      undefined,
      true,
      [skilled],
    ),
  )
  saved = applyCharacterCommandResult(
    saved,
    commitFeatOptionsCommand(
      saved,
      saved.provenance,
      { name: 'Skilled', source: 'XPHB', fixedGrant: true },
      { skills: ['arcana', 'history', 'insight'] },
    ),
  )
  saved = applyCharacterCommandResult(
    saved,
    replaceBonusFeatSelectionsCommand(saved, saved.provenance, [
      { name: 'Skilled', source: 'XPHB' },
    ]),
  )
  saved = applyCharacterCommandResult(
    saved,
    commitFeatOptionsCommand(
      saved,
      saved.provenance,
      { name: 'Skilled', source: 'XPHB', selectionKind: 'bonus' },
      { skills: ['arcana', 'nature', 'religion'] },
    ),
  )
  const lookups = (active: boolean) => {
    const data = {
      ...base,
      backgrounds: active ? [background] : [],
      sources: [
        ...base.sources,
        {
          abbreviation: 'PROVIDERHB',
          name: 'HB provenance',
          group: 'homebrew',
          homebrewInternal: true as const,
          hasCharacterOptions: false,
        },
      ],
    }
    return {
      ...buildGameDataLookups(data),
      sourceCatalog: data.sources,
      classChoiceFeatureCatalogs: buildClassChoiceFeatureCatalogs(data),
      featExpertiseFeats: data.feats,
    }
  }
  const before = lookups(true)
  const after = lookups(false)
  const active = createCharacterCalculationContext(saved, before, before)
  const inactive = createCharacterCalculationContext(saved, after, before)
  expect(inactive.background).toBeUndefined()
  expect(inactive.effectiveCharacter.proficiencies.skills.sort()).toEqual([
    'arcana',
    'nature',
    'religion',
  ])
  expect(inactive.character.fixedFeatOptions).toEqual(saved.fixedFeatOptions)
  expect(inactive.character.provenance).toEqual(active.character.provenance)
  expect(
    createCharacterCalculationContext(
      inactive.character,
      before,
      before,
    ).effectiveCharacter.proficiencies.skills.sort(),
  ).toEqual(['arcana', 'history', 'insight', 'nature', 'religion'])
})
