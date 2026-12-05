import { describe, expect, test } from 'vitest'
import { applyClassSelectionCommand } from '@/lib/character/commands/classCommands'
import { applyManualProficiencyCommand } from '@/lib/character/commands/equipmentCommands'
import { removeManualExpertiseCommand } from '@/lib/character/commands/expertiseCommands'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import {
  commitFeatOptionsCommand,
  resolveProficiencyChoiceCommand,
  retractFeatOptionsCommand,
} from '@/lib/character/commands/featCommands'
import { addGrant, makeSourceTag } from '@/lib/provenance'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { manualExpertiseFixtureGrant } from '../fixtures/manualProficiency'

describe('expertise commands', () => {
  test.each([
    'manual',
    'choice',
    'class',
  ] as const)('expires expertise ownership with a removed %s proficiency', (kind) => {
    const character = makeCharacterFixture({
      classProgression: [{ name: 'Rogue', source: 'PHB', levels: 1 }],
      proficiencies: {
        ...makeCharacterFixture().proficiencies,
        skills: ['arcana'],
        expertise: [],
      },
    })
    const tag = makeSourceTag(
      kind === 'class' || kind === 'choice' ? 'class' : 'manual',
      kind === 'manual' ? 'User Choice' : 'Rogue',
      kind === 'choice' ? 'choice' : 'fixed',
      'PHB',
    )
    let ledger = addGrant(character.provenance, 'skills', 'Arcana', tag)
    if (kind === 'choice')
      ledger = {
        ...ledger,
        choices: [
          {
            id: 'skills',
            domain: 'skills',
            sourceTag: tag,
            chooseCount: 1,
            optionPool: ['Arcana'],
            selected: ['Arcana'],
            status: 'resolved',
          },
        ],
      }
    const selected = applyCharacterCommandResult(
      character,
      manualExpertiseFixtureGrant(character, ledger, 'Arcana'),
    )
    const result =
      kind === 'manual'
        ? applyManualProficiencyCommand(selected, selected.provenance, 'skills', 'Arcana', false)
        : kind === 'choice'
          ? resolveProficiencyChoiceCommand(
              selected,
              selected.provenance,
              'skills',
              'Arcana',
              false,
              'skills',
            )
          : applyClassSelectionCommand(
              selected,
              selected.provenance,
              { name: 'Fighter', source: 'PHB' },
              undefined,
              new Map(),
            )
    expect(result.characterPatch.proficiencies).toMatchObject({ skills: [], expertise: [] })
    expect(result.provenanceUpdate.proficiencies.expertise).toEqual({})
  })
  test('manual removal cannot remove a separate feat owner', () => {
    const character = makeCharacterFixture()
    character.proficiencies.skills = ['arcana']
    const feat = { name: 'Training', source: 'PHB', fixedGrant: true }
    const configured = applyCharacterCommandResult(
      character,
      commitFeatOptionsCommand(character, character.provenance, feat, { expertiseSkill: 'Arcana' }),
    )
    const snapshot = structuredClone(configured)
    const clicked = applyCharacterCommandResult(
      configured,
      removeManualExpertiseCommand(configured, configured.provenance, ' ARCANA '),
    )
    expect(clicked.proficiencies.expertise).toEqual(['arcana'])
    expect(clicked.provenance.proficiencies.expertise?.arcana).toEqual(
      configured.provenance.proficiencies.expertise?.arcana,
    )
    expect(configured).toEqual(snapshot)
  })

  test('removes only manual expertise ownership and retains another owner', () => {
    const character = makeCharacterFixture({
      proficiencies: {
        ...makeCharacterFixture().proficiencies,
        skills: ['arcana'],
        expertise: ['arcana'],
      },
    })
    const manual = makeSourceTag('manual', 'User Choice', 'choice')
    const featOwner = {
      ...makeSourceTag('feat', 'Training', 'choice', 'PHB'),
      grantVariant: 'fixed:',
    }
    let ledger = addGrant(character.provenance, 'expertise', 'Arcana', manual)
    ledger = addGrant(ledger, 'expertise', 'Arcana', featOwner)
    const result = removeManualExpertiseCommand(character, ledger, 'Arcana')
    expect(result.characterPatch.proficiencies?.expertise).toEqual(['arcana'])
    expect(result.provenanceUpdate.proficiencies.expertise?.arcana).toEqual([featOwner])
  })

  test('withdraws admitted manual state without changing proficiency or unrelated fields', () => {
    const character = makeCharacterFixture({
      proficiencies: {
        ...makeCharacterFixture().proficiencies,
        skills: ['arcana'],
        expertise: [],
      },
    })
    const selected = applyCharacterCommandResult(
      character,
      manualExpertiseFixtureGrant(character, character.provenance, 'Arcana'),
    )
    expect(selected.provenance.proficiencies.expertise?.arcana).toEqual([
      makeSourceTag('manual', 'User Choice', 'choice'),
    ])
    const cleared = removeManualExpertiseCommand(selected, selected.provenance, 'Arcana')
    expect(cleared.characterPatch.proficiencies?.expertise).toEqual([])
    expect(cleared.characterPatch.proficiencies?.skills).toEqual(['arcana'])
    expect(cleared.provenanceUpdate.proficiencies.expertise).toEqual({})
    expect(
      removeManualExpertiseCommand(character, character.provenance, 'Stealth').characterPatch,
    ).toEqual({})
  })

  test('retains independent expertise and proficiency while retracting a feat Expertise choice', () => {
    const character = makeCharacterFixture({
      proficiencies: {
        ...makeCharacterFixture().proficiencies,
        skills: ['history', 'arcana'],
        expertise: ['history'],
      },
    })
    const feat = { name: 'Training', source: 'PHB', fixedGrant: true }
    const options = { expertiseSkill: 'Arcana' }
    const configured = applyCharacterCommandResult(
      character,
      commitFeatOptionsCommand(character, character.provenance, feat, options),
    )
    const removed = retractFeatOptionsCommand(configured, configured.provenance, feat, options)
    expect(removed.characterPatch.proficiencies?.skills).toEqual(['history', 'arcana'])
    expect(removed.characterPatch.proficiencies?.expertise).toEqual(['history'])
    expect(removed.provenanceUpdate.proficiencies.expertise).toEqual({})
  })
})
