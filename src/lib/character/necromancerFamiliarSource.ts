import { optionalDeclarationObject as record } from '@/lib/5etools/optionalClassDeclarationStructure'
import {
  getEarnedSubclassFeatureSource,
  getOwnedSubclassFeature,
} from '@/lib/5etools/ownedSubclassFeature'
import type { CompanionCreatureReference } from '@/lib/schema/customCompanionSchema'
import type { Character } from '@/types/character'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import type { ClassFixedSpellStatus } from './optionalClassFixedSpells'

const inscription = 'subclass-feature|necromancy spellbook|wizard|xphb|necromancer|au|3|au'

export function creatureReferences(entry: string): CompanionCreatureReference[] {
  return [...entry.matchAll(/\{@creature ([^{}|]+)\|([^{}|]+)(?:\|[^{}]+)?\}/giu)].map(
    ([, name, source]) => ({ name, source: source.toUpperCase() }),
  )
}

export function getNecromancerFamiliar(
  character: Character,
  catalogs: ClassChoiceFeatureCatalogs | undefined,
) {
  const wizard = character.classProgression.find(
    ({ name, source, subclassSource }) =>
      name === 'Wizard' && source === 'XPHB' && subclassSource === 'AU',
  )
  const source = wizard && getEarnedSubclassFeatureSource(character, wizard, catalogs)
  const feature =
    source && getOwnedSubclassFeature(source.cls, source.subclass, inscription, source.scoped)
  if (!feature || !wizard || feature.level > wizard.levels) return
  const entry = feature.feature.entries?.map(record).find(({ name }) => name === 'Undead Familiar')
  const first = Array.isArray(entry?.entries) ? entry.entries[0] : undefined
  if (
    typeof first !== 'string' ||
    !first.includes('{@spell Find Familiar|XPHB} spell appears in your spellbook')
  )
    return
  const forms = creatureReferences(first)
  if (
    forms.length !== 2 ||
    !forms.some(({ name, source }) => name === 'Skeleton' && source === 'XMM') ||
    !forms.some(({ name, source }) => name === 'Zombie' && source === 'XMM')
  )
    return
  const ritual: ClassFixedSpellStatus = {
    owner: ['subclass', 'wizard', 'xphb', 'necromancer', 'AU'],
    target: inscription,
    featureName: 'Necromancy Spellbook',
    reference: 'Find Familiar|XPHB',
    level: 3,
    active: true,
    prepared: false,
    castOnly: { castingTime: 'Ritual only' },
    castingNote:
      'Inscribed in your spellbook. Ritual Adept lets you cast it as a ritual while unprepared.',
  }
  return { ritual, forms, rule: { name: 'Undead Familiar', entries: entry?.entries as unknown[] } }
}
