import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, test } from 'vitest'
import type { EntityLookupSet } from '@/lib/5etools/entityResolvers'
import { getEntityLookupKey } from '@/lib/5etools/lookups'
import { parseFeats } from '@/lib/5etools/parsers'
import { parseClassDocument } from '@/lib/5etools/parsers/classes'
import { checkAllPrerequisites } from '@/lib/calculations/prerequisites'
import { buildClassChoiceFeatureCatalogs } from '@/lib/character/classChoiceFeatureCatalogs'
import { applyBackgroundSelectionCommand } from '@/lib/character/commands/backgroundCommands'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import { resolveFeatChoiceCommand } from '@/lib/character/commands/featCommands'
import { getFeatPrerequisiteEvidence } from '@/lib/character/featPrerequisiteEvidence'
import { applyFeatGrantBlocks } from '@/lib/provenance/applyFeatAndOptionalFeatureGrants'
import type { Background5e, Class5e, ClassFeature, Feat5e } from '@/types/5etools'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeGameDataFixture } from '../fixtures/gameDataFixtures'
import {
  actorPrerequisite,
  athletePrerequisite,
  defensiveDuelistPrerequisite,
} from '../fixtures/prerequisiteFixtures'

const featsPath = resolve(process.cwd(), 'data', 'feats.json')
describe.runIf(existsSync(featsPath))('upstream prerequisite fixtures', () => {
  test('retains the real mechanical shapes through feat ingestion', () => {
    const feats = parseFeats(JSON.parse(readFileSync(featsPath, 'utf8'))) as Feat5e[]
    for (const fixture of [actorPrerequisite, athletePrerequisite, defensiveDuelistPrerequisite]) {
      const feat = feats.find(
        (candidate) => candidate.name === fixture.name && candidate.source === fixture.source,
      )
      expect(feat?.prerequisite).toEqual(fixture.prerequisite)
    }
  })

  test('Spellfire Adept needs level four plus an exact Spark feat or an earned casting feature', () => {
    const feats = parseFeats(JSON.parse(readFileSync(featsPath, 'utf8'))) as Feat5e[]
    const adept = feats.find(
      ({ name, source }) => name === 'Spellfire Adept' && source === 'FRHoF',
    )!
    const spark = feats.find(
      ({ name, source }) => name === 'Spellfire Spark' && source === 'FRHoF',
    )!
    const backgrounds = JSON.parse(readFileSync('data/backgrounds.json', 'utf8'))
      .background as Background5e[]
    const background = backgrounds.find(
      ({ name, source }) => name === 'Spellfire Initiate' && source === 'FRHoF',
    )!
    const docs = ['fighter', 'wizard', 'warlock'].map((name) => {
      const file = `class/class-${name}.json`
      return parseClassDocument(
        JSON.parse(readFileSync(`resources/srd/data/${file}`, 'utf8')),
        file,
      )
    })
    const data = makeGameDataFixture({
      classes: docs.flatMap(({ classes }) => classes as Class5e[]),
      classFeatures: docs.flatMap(({ classFeatures }) => classFeatures as ClassFeature[]),
      classCastingSources: docs.flatMap(({ classCastingSources }) => classCastingSources),
    })
    const catalogs = buildClassChoiceFeatureCatalogs(data)
    const actor = (name: string, levels: number) =>
      makeCharacterFixture({
        originSystem: '2024',
        allowedSources: ['XPHB', 'FRHoF'],
        classProgression: [{ name, source: 'XPHB', levels }],
      })
    const check = (
      character: ReturnType<typeof actor>,
      featCatalog: Feat5e[] = [adept, spark],
      originLookups: EntityLookupSet = {
        backgroundsByKey: { [getEntityLookupKey(background.name, background.source)]: background },
      },
    ) =>
      checkAllPrerequisites(adept, {
        progression: character.classProgression,
        ...getFeatPrerequisiteEvidence(character, catalogs, featCatalog, { originLookups }),
      }).status
    const fighter = actor('Fighter', 4)
    expect(check(actor('Wizard', 3))).toBe('unmet')
    expect(check(actor('Wizard', 4))).toBe('met')
    expect(check(actor('Warlock', 4))).toBe('met')
    const thirdLevelWizard = actor('Wizard', 3)
    const castingSnapshot = {
      progression: thirdLevelWizard.classProgression,
      ...getFeatPrerequisiteEvidence(thirdLevelWizard, catalogs, [adept, spark]),
    }
    const equivalentAdept = {
      ...adept,
      name: ' SPELLFIRE ADEPT ',
      source: ' frhof ',
      prerequisite: adept.prerequisite?.map((row) =>
        row.feat
          ? { ...row, feat: [' Spellfire Spark | FRHoF '] }
          : { ...row, feature: [' SPELLCASTING ', ' pact magic '] },
      ),
    }
    expect(checkAllPrerequisites(equivalentAdept, castingSnapshot).status).toBe('unmet')
    expect(
      checkAllPrerequisites({ ...equivalentAdept, source: 'CUSTOM' }, castingSnapshot).status,
    ).toBe('met')
    expect(
      check({
        ...fighter,
        features: [{ id: 'manual', name: 'Spellcasting', source: 'XPHB', description: '' }],
      }),
    ).toBe('unmet')
    const initiate = {
      ...fighter,
      background: background.name,
      backgroundSource: background.source,
      provenance: applyFeatGrantBlocks(
        fighter.provenance!,
        background.feats,
        'background',
        background.name,
        background.source,
      ),
    }
    expect(check(initiate)).toBe('met')
    expect(check(initiate, [adept], {})).toBe('unsupported')
    expect(check({ ...initiate, background: 'Different background' })).toBe('unsupported')

    const fisher = backgrounds.find(({ name, source }) => name === 'Fisher' && source === 'GoS')!
    const fisherDraft = { ...fighter, allowedSources: [...fighter.allowedSources!, 'GoS'] }
    const fisherActor = applyCharacterCommandResult(
      fisherDraft,
      applyBackgroundSelectionCommand(fisherDraft, fisherDraft.provenance!, fisher, [], new Map()),
    )
    const choice = fisherActor.provenance!.choices.find(({ domain }) => domain === 'feats')!
    const fisherWithSpark = applyCharacterCommandResult(
      fisherActor,
      resolveFeatChoiceCommand(fisherActor, fisherActor.provenance!, choice.id, spark),
    )
    const fisherKey = getEntityLookupKey(fisher.name, fisher.source)
    expect(
      check(fisherWithSpark, [adept, spark], { backgroundsByKey: { [fisherKey]: fisher } }),
    ).toBe('met')
    expect(check(fisherWithSpark, [adept, spark], {})).toBe('unsupported')
    expect(
      check(fisherWithSpark, [adept, spark], {
        backgroundsByKey: {
          [fisherKey]: { ...fisher, feats: [{ 'spellfire spark|frhof': true }] },
        },
      }),
    ).toBe('unsupported')
  })
})
