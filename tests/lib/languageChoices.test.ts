import { expect, test } from 'vitest'
import { parseBackgrounds } from '@/lib/5etools/parsers/basic'
import { parseRaces } from '@/lib/5etools/parsers/races'
import { createCharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { ensureOriginLanguageBaseline } from '@/lib/calculations/languageOrigin'
import { captureLanguageChoiceHistory } from '@/lib/character/characterChoiceHistory'
import { applyBackgroundSelectionCommand } from '@/lib/character/commands/backgroundCommands'
import { confirmLanguageChoice } from '@/lib/character/commands/confirmLanguageChoice'
import { synchronizeCreatorRaceChoices } from '@/lib/character/commands/creatorRaceChoices'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import {
  applyRaceSelectionCommand,
  applySubraceSelectionCommand,
} from '@/lib/character/commands/raceCommands'
import { createEmptyCharacter } from '@/lib/character/createCharacter'
import { getLanguageChoiceOptions } from '@/lib/character/languageChoices'
import { applyBackgroundGrants } from '@/lib/provenance/applyBackgroundGrants'
import { applyRaceGrants } from '@/lib/provenance/applyRaceGrants'
import { addGrant } from '@/lib/provenance/ledger'
import { makeSourceTag } from '@/lib/provenance/sourceLabels'
import type { GameData, Race5e } from '@/types/5etools'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'

const [background] = parseBackgrounds([
  { name: 'Acolyte', source: 'PHB', languageProficiencies: [{ anyStandard: 2 }] },
]) as GameData['backgrounds']
const rules = {
  backgrounds: [background],
  languages: [
    { name: 'Common', type: 'standard' },
    { name: 'Dwarvish', type: 'standard' },
    { name: 'Abyssal', type: 'exotic' },
  ],
  races: [],
}

function setup() {
  const character = makeCharacterFixture({ background: 'Acolyte', backgroundSource: 'PHB' })
  const provenance = applyBackgroundGrants(background, character.provenance)
  return { character: { ...character, provenance }, choice: provenance.choices[0] }
}

test('only a unique owner with a live declaration can confirm a new language', () => {
  const { character, choice } = setup()
  expect(getLanguageChoiceOptions(character, choice, rules)).toEqual(['Dwarvish'])
  expect(confirmLanguageChoice(character, choice, [], ['Abyssal'], { rules })).toBeUndefined()
  expect(confirmLanguageChoice(character, choice, [], ['Common'], { rules })).toBeUndefined()
  const conflicted = { ...rules, backgrounds: [...rules.backgrounds, background] }
  expect(
    confirmLanguageChoice(character, choice, [], ['Dwarvish'], { rules: conflicted }),
  ).toBeUndefined()
  const result = confirmLanguageChoice(character, choice, [], ['Dwarvish'], { rules })
  expect(result?.provenanceUpdate.choices[0].selected).toEqual(['Dwarvish'])
  expect(result?.provenanceUpdate.proficiencies.languages.dwarvish).toEqual([
    expect.objectContaining({ sourceName: 'Acolyte', sourceRef: 'PHB', grantType: 'choice' }),
  ])
})

test('clear retains an independent fixed language and a missing owner stays recoverable', () => {
  const { character, choice } = setup()
  const result = confirmLanguageChoice(character, choice, [], ['Dwarvish'], { rules })
  if (!result) throw new Error('Missing initial language confirmation')
  const chosen = applyCharacterCommandResult(character, result)
  const owner = makeSourceTag('race', 'Human', 'fixed', 'PHB')
  const current = {
    ...chosen,
    provenance: addGrant(chosen.provenance, 'languages', 'Dwarvish', owner),
  }
  const offline = { ...rules, backgrounds: [] }
  expect(confirmLanguageChoice(current, choice, [], [], { rules: offline })).toBeUndefined()
  const clear = confirmLanguageChoice(current, choice, ['Dwarvish'], [], { rules: offline })
  if (!clear) throw new Error('Missing offline clear')
  const cleared = applyCharacterCommandResult(current, clear)
  expect(cleared.proficiencies.languages).toContain('Dwarvish')
  expect(cleared.provenance.proficiencies.languages.dwarvish).toEqual([owner])
  expect(captureLanguageChoiceHistory(current, cleared, [choice])).toMatchObject([
    {
      owner: { type: 'background', name: 'Acolyte', source: 'PHB' },
      before: ['dwarvish'],
      after: [],
    },
  ])
})

test('an explicitly empty live list does not become an unrestricted pool', () => {
  const makeBackground = (from: string[]) =>
    (
      parseBackgrounds([
        { name: 'Acolyte', source: 'PHB', languageProficiencies: [{ choose: { from, count: 1 } }] },
      ]) as GameData['backgrounds']
    )[0]
  const actor = makeCharacterFixture({ background: 'Acolyte', backgroundSource: 'PHB' })
  const provenance = applyBackgroundGrants(makeBackground(['Dwarvish']), actor.provenance)
  const character = { ...actor, provenance }
  const [choice] = provenance.choices
  const revised = { ...rules, backgrounds: [makeBackground([])] }
  expect(getLanguageChoiceOptions(character, choice, revised)).toEqual([])
  expect(
    confirmLanguageChoice(character, choice, [], ['Dwarvish'], { rules: revised }),
  ).toBeUndefined()
})

test('the revised origin rules owner cannot borrow a source printing', () => {
  const actor = makeCharacterFixture({ originSystem: '2024' })
  const provenance = ensureOriginLanguageBaseline(actor.provenance, actor.originSystem)
  const [choice] = provenance.choices
  const official = { ...actor, provenance }
  expect(confirmLanguageChoice(official, choice, [], ['Dwarvish'], { rules })).toBeDefined()
  const displaced = { ...choice, sourceTag: { ...choice.sourceTag, sourceRef: 'XPHB' } }
  const character = { ...actor, provenance: { ...provenance, choices: [displaced] } }
  expect(confirmLanguageChoice(character, displaced, [], ['Dwarvish'], { rules })).toBeUndefined()
})

test('the revised fixed origin language survives origin editing and repairs older sheet calculations', () => {
  const [race, subrace] = parseRaces({
    race: [
      { name: 'Origin parent', source: 'XPHB' },
      { name: 'Origin child', source: 'XPHB' },
    ],
  }) as Race5e[]
  const revisedBackground = { ...background, source: 'XPHB' }
  const revised = createEmptyCharacter({
    name: 'Origin language test',
    originSystem: '2024',
    proficiencies: { ...createEmptyCharacter().proficiencies, languages: ['dwarvish'] },
  })
  const fromBackground = applyCharacterCommandResult(
    revised,
    applyBackgroundSelectionCommand(revised, revised.provenance, revisedBackground, [], new Map()),
  )
  expect(fromBackground.proficiencies.languages).toEqual(['dwarvish', 'common'])
  const fromRace = applyCharacterCommandResult(
    revised,
    applyRaceSelectionCommand(revised, revised.provenance, race, undefined, 0, () => []),
  )
  expect(fromRace.proficiencies.languages).toEqual(['dwarvish', 'common'])
  const switched = applyCharacterCommandResult(
    fromRace,
    applySubraceSelectionCommand(fromRace, fromRace.provenance, race, subrace, () => []),
  )
  expect(switched.proficiencies.languages).toEqual(['dwarvish', 'common'])
  const old = characterPersistenceSchema.parse({
    ...fromRace,
    proficiencies: { ...fromRace.proficiencies, languages: ['dwarvish'] },
  })
  expect(createCharacterCalculationContext(old, {}, {}).character.proficiencies.languages).toEqual([
    'dwarvish',
    'common',
  ])
  expect(
    createCharacterCalculationContext({ ...old, originSystem: '2014' }, {}, {}).character
      .proficiencies.languages,
  ).toEqual(['dwarvish'])
  const conflicting = {
    ...old,
    provenance: {
      ...old.provenance,
      proficiencies: {
        ...old.provenance.proficiencies,
        languages: {
          common: old.provenance.proficiencies.languages.common.map((tag) => ({
            ...tag,
            sourceRef: 'PHB',
          })),
        },
      },
    },
  }
  expect(
    createCharacterCalculationContext(conflicting, {}, {}).character.proficiencies.languages,
  ).toEqual(['dwarvish'])
})

test('Race replay does not overwrite a divergent complete draft', () => {
  const [race] = parseRaces({
    race: [{ name: 'Trailborn', source: 'PHB', languageProficiencies: [{ anyStandard: 1 }] }],
  }) as Race5e[]
  const actor = makeCharacterFixture({ race: race.name, raceSource: race.source })
  const provenance = applyRaceGrants(race, undefined, actor.provenance)
  const before = { ...actor, provenance }
  const [choice] = provenance.choices
  const languageRules = {
    ...rules,
    languages: [...rules.languages, { name: 'Elvish', type: 'standard' }],
    races: [race],
  }
  const choose = (language: string) => {
    const result = confirmLanguageChoice(before, choice, [], [language], { rules: languageRules })
    if (!result) throw new Error('Missing language confirmation')
    return applyCharacterCommandResult(before, result)
  }
  const complete = choose('Dwarvish')
  const edited = choose('Elvish')
  expect(() =>
    synchronizeCreatorRaceChoices(
      complete,
      edited,
      before,
      { parentRace: race, subraceData: undefined, mergedRace: race, subraceIsNested: false },
      {
        feats: [],
        spells: [],
        lookups: {},
        languageRules,
        toolPools: { tool: [], "artisan's tools": [], 'musical instrument': [], 'gaming set': [] },
        effectiveCharacter: (character) => character,
      },
    ),
  ).toThrow('Review the languages for your selected race.')
  expect(complete.provenance.choices[0].selected).toEqual(['Dwarvish'])
})
