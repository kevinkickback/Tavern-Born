import { resolveRecordVersions } from '@/lib/5etools/copyResolution'
import {
  getCurrentSelectedClass,
  permitsClassRuleSource,
} from '@/lib/5etools/earnedClassFeatureSource'
import { isInheritedClassicSubclass } from '@/lib/5etools/nativeSubclassFeatureSource'
import { optionalDeclarationObject as record } from '@/lib/5etools/optionalClassDeclarationStructure'
import { getOwnedSubclassFeature } from '@/lib/5etools/ownedSubclassFeature'
import {
  getWarlockPatronConfigurations,
  isValidWarlockPatronConfiguration,
} from '@/lib/5etools/warlockPatronConfigurations'
import { normalizeOwnerIdentity as norm } from '@/lib/provenance/normalization'
import type { Creature5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import {
  type ClassChoiceFeatureCatalogs,
  scopeClassChoiceFeatureCatalogs,
} from './classChoiceFeatureCatalogs'
import { getFeatureOwnerKey } from './classChoiceIdentity'
import { resolveCompanionCreature } from './companionBestiary'
import { companionGrantId, companionGrantKey } from './companionIdentity'
import { companionSourceRule } from './companionRules'
import {
  getCompanionModificationProgress,
  getReanimatedCompanionRules,
} from './reanimatedCompanion'
import { getCompanionSummonForms } from './summonCompanionForms'

const companionRules = [
  [
    'Artificer',
    'Battle Smith',
    'Steel Defender',
    'Steel Defender',
    'TCE',
    'TCE',
    'TCE',
    3,
    'feature',
  ],
  [
    'Artificer',
    'Battle Smith',
    'Steel Defender',
    'Steel Defender',
    'EFA',
    'EFA',
    'EFA',
    3,
    'feature',
  ],
  [
    'Artificer',
    'Reanimator',
    'Reanimated Companion',
    'Reanimated Companion',
    'EFA',
    'RHW',
    'RHW',
    3,
    'reference',
  ],
  [
    'Warlock',
    'Vestige Patron',
    'Vestige Companion',
    'Vestige Companion',
    'XPHB',
    'AU',
    'AU',
    3,
    'feature',
  ],
  [
    'Druid',
    'Circle of Wildfire',
    'Summon Wildfire Spirit',
    'Wildfire Spirit',
    'PHB',
    'TCE',
    'TCE',
    2,
    'reference',
  ],
  [
    'Bard',
    'College of Creation',
    'Animating Performance',
    'Dancing Item',
    'PHB',
    'TCE',
    'TCE',
    6,
    'reference',
  ],
  [
    'Sorcerer',
    'Shadow Magic',
    'Hound of Ill Omen',
    'Hound of Ill Omen',
    'PHB',
    'XGE',
    'XGE',
    6,
    'reference',
  ],
  ['Warlock', 'The Hexblade', 'Accursed Specter', 'Specter', 'PHB', 'XGE', 'MM', 6, 'reference'],
] as const

const defenderImprovement =
  'subclass-feature|improved defender|artificer|tce|battle smith|tce|15|tce'
const defenderArmor = 'Your steel defender gains a +2 bonus to {@variantrule Armor Class|XPHB}.'
const defenderReaction =
  'Whenever your steel defender uses its Deflect Attack, the attacker takes force damage equal to {@damage 1d4} + your Intelligence modifier.'
const revisedDefenderImprovement =
  'subclass-feature|improved defender|artificer|efa|battle smith|efa|15|efa'

export function getSubclassCompanions(
  character: Character,
  catalogs: ClassChoiceFeatureCatalogs | undefined,
) {
  if (!catalogs) return []
  return character.classProgression.flatMap((entry) => {
    const rule = companionRules.find(
      ([className, subclass, , , printing, source]) =>
        norm(entry.name) === norm(className) &&
        norm(entry.subclass) === norm(subclass) &&
        entry.subclassSource === source &&
        permitsClassRuleSource(character, source) &&
        (entry.source === printing || (printing === 'PHB' && entry.source === 'XPHB')),
    )
    if (!rule) return []
    const [, , feature, creatureName, origin, source, creatureSource, printedLevel, kind] = rule
    const cls = getCurrentSelectedClass(character, entry, catalogs)
    const subclasses = cls?.subclasses?.filter(
      (row) =>
        row.name === entry.subclass && row.source === source && row.classSource === entry.source,
    )
    if (!cls || subclasses?.length !== 1) return []
    const [subclass] = subclasses
    if (entry.source !== origin ? !isInheritedClassicSubclass(subclass) : '_copy' in subclass)
      return []
    const scoped = scopeClassChoiceFeatureCatalogs(
      catalogs,
      getFeatureOwnerKey(entry.name, entry.source, entry.subclass, entry.subclassSource),
    )
    const target = `subclass-feature|${norm(feature)}|${norm(entry.name)}|${norm(origin)}|${norm(subclass.shortName)}|${norm(source)}|${printedLevel}|${norm(source)}`
    const grant = getOwnedSubclassFeature(cls, subclass, target, scoped)
    if (!grant || grant.level > entry.levels) return []
    const references = (grant.feature.entries ?? []).flatMap((value) =>
      typeof value === 'string'
        ? [...value.matchAll(/\{@creature ([^{}|]+)(?:\|([^{}|]+))?(?:\|[^{}]+)?\}/gu)]
        : [],
    )
    if (
      !references.some(
        ([, name, referenceSource]) =>
          norm(name) === norm(creatureName) &&
          norm(referenceSource ?? 'MM') === norm(creatureSource),
      )
    )
      return []
    const exact = resolveCompanionCreature(
      { name: creatureName, source: creatureSource },
      catalogs.creatures,
    )
    const vestigeChoice =
      creatureName === 'Vestige Companion' &&
      getWarlockPatronConfigurations(cls, subclass, catalogs.classes).find(
        (choice) => choice.label === 'Vestige Companion Type',
      )
    const vestigeSelection =
      vestigeChoice &&
      character.classChoiceSelections?.filter(
        (selection) =>
          selection.choiceId === vestigeChoice.id && isValidWarlockPatronConfiguration(selection),
      )
    if (
      creatureName === 'Vestige Companion' &&
      (!vestigeSelection || vestigeSelection.length !== 1)
    )
      return []
    const vestigeType = vestigeSelection && norm(vestigeSelection[0]?.selected[0]?.name)
    const vestigeVersions = exact && vestigeType && resolveRecordVersions({ ...exact }, 'monster')
    const vestigeForm =
      vestigeVersions && !vestigeVersions.diagnostics.length
        ? (vestigeVersions.records.find(
            ({ type, source }) => type === vestigeType && source === 'AU',
          ) as Creature5e | undefined)
        : undefined
    const vestigePower =
      vestigeType && entry.levels >= 6
        ? getOwnedSubclassFeature(
            cls,
            subclass,
            'subclass-feature|vestige power|warlock|xphb|vestige|au|6|au',
            scoped,
          )?.feature
        : undefined
    const semblance =
      vestigeForm && entry.levels >= 14
        ? getOwnedSubclassFeature(
            cls,
            subclass,
            'subclass-feature|semblance of life|warlock|xphb|vestige|au|14|au',
            scoped,
          )?.feature
        : undefined
    const spiritSpell =
      vestigeType === 'celestial'
        ? 'Summon Celestial'
        : vestigeType === 'fiend'
          ? 'Summon Fiend'
          : 'Summon Undead'
    const spells =
      semblance?.entries?.some(
        (value) => typeof value === 'string' && value.includes(`{@spell ${spiritSpell}|XPHB}`),
      ) && permitsClassRuleSource(character, 'XPHB')
        ? catalogs.spells?.filter(
            (spell) =>
              spell.name === spiritSpell &&
              spell.source === 'XPHB' &&
              !spell.sourceIdentityConflict &&
              !('_copy' in spell),
          )
        : undefined
    const row = {
      kind,
      target,
      name: creatureName,
      source: creatureSource,
      featureName: grant.feature.name,
      featureSource: source,
      startingTemporaryHp:
        feature === 'Accursed Specter' || feature === 'Hound of Ill Omen'
          ? Math.floor(entry.levels / 2)
          : undefined,
      className: entry.name,
      classSource: entry.source,
      subclassName: subclass.name,
      subclassSource: subclass.source,
      creature: vestigeForm ?? exact,
      semblance:
        semblance?.entries && spells?.length === 1
          ? {
              level: Math.min(9, Math.floor(entry.levels / 2)),
              rules: [
                { name: semblance.name, entries: semblance.entries },
                ...(vestigePower?.entries
                  ? [{ name: vestigePower.name, entries: vestigePower.entries }]
                  : []),
              ],
              forms: getCompanionSummonForms(spells[0], catalogs.creatures),
            }
          : undefined,
      reanimation:
        creatureName === 'Reanimated Companion'
          ? getReanimatedCompanionRules(cls, subclass, scoped, entry.levels)
          : undefined,
    }
    const base = row.creature
    if (!base) return [row]
    const improved =
      creatureName === 'Steel Defender' && entry.levels >= 15
        ? getOwnedSubclassFeature(
            cls,
            subclass,
            source === 'EFA' ? revisedDefenderImprovement : defenderImprovement,
            scoped,
          )
        : undefined
    const improvements = (improved?.feature.entries ?? [])
      .map(record)
      .flatMap((row) => (row.type === 'list' && Array.isArray(row.items) ? row.items : []))
    const revisedDeflection = (improved?.feature.entries ?? [])
      .map(record)
      .find((row) => row.name === 'Improved Deflection' && Array.isArray(row.entries))
    const deflectEntries = revisedDeflection?.entries as unknown[] | undefined
    const creature = {
      ...base,
      ...(vestigeType && { type: vestigeType }),
      ...(vestigePower?.entries && {
        trait: [...(base.trait ?? []), { name: vestigePower.name, entries: vestigePower.entries }],
      }),
      ...(feature === 'Accursed Specter' && {
        action: base.action?.map((action) => ({
          ...action,
          entries: action.entries?.map((entry) =>
            typeof entry === 'string'
              ? entry.replace(/\{@hit ([+-]?\d+)\}/gu, '{@hit $1} plus your Charisma modifier')
              : entry,
          ),
        })),
      }),
      ...(improvements.includes(defenderArmor) && {
        ac: base.ac?.map((ac) => {
          const armor = record(ac)
          if (typeof ac === 'number') return ac + 2
          return typeof armor.ac === 'number' ? { ...armor, ac: armor.ac + 2 } : ac
        }),
      }),
      ...((deflectEntries || improvements.includes(defenderReaction)) && {
        reaction: base.reaction?.map((row) =>
          row.name === 'Deflect Attack'
            ? {
                ...row,
                entries: [...(row.entries ?? []), ...(deflectEntries ?? [defenderReaction])],
              }
            : row,
        ),
      }),
    }
    const instructions = (grant.feature.entries ?? []).filter((value) =>
      typeof value === 'string' ? !value.startsWith('{@i ') : record(value).type !== 'statblock',
    )
    return [
      {
        ...row,
        creature: {
          ...creature,
          trait: [...(creature.trait ?? []), companionSourceRule(feature, instructions)],
        },
      },
    ]
  })
}

export function getReanimatedCompanionChoices(
  character: Character,
  catalogs: ClassChoiceFeatureCatalogs | undefined,
) {
  return getSubclassCompanions(character, catalogs).flatMap((grant) => {
    const rules = grant.reanimation
    if (!grant.creature || !rules?.setupTarget) return []
    const id = companionGrantId(companionGrantKey(grant), grant)
    const { required, selected } = getCompanionModificationProgress(
      rules,
      character.companionDetails?.[id]?.referenceOptions,
    )
    if (!required) return []
    return [
      {
        id,
        className: grant.className,
        classSource: grant.classSource,
        subclassName: grant.subclassName,
        subclassSource: grant.subclassSource,
        featureName: grant.featureName,
        grantTarget: grant.target,
        setupTarget: rules.setupTarget,
        required,
        selected,
      },
    ]
  })
}
