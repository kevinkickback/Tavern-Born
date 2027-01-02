import { readClassSkillProficiencies } from '@/lib/5etools/classSkillProficiencies'
import { toAbilityName } from '@/lib/calculations/abilityNames'
import { applyClassGrants, applyMulticlassGrants } from '@/lib/provenance/applyClassGrants'
import {
  iterateProficiencyBlocks,
  toProficiencyBlocks,
} from '@/lib/provenance/applyProficiencyBlocks'
import { readFlatClassTools } from '@/lib/provenance/classTools'
import { emptyProvenance } from '@/lib/provenance/ledger'
import { normalizeKey, normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { ChoiceRecord } from '@/lib/provenance/types'
import { getEffectiveSources } from '@/lib/sourceCompatibility'
import type { Character } from '@/types/character'
import type { ClassChoiceFeatureCatalogs } from '../classChoiceFeatureCatalogs'

/** Regenerate ordinary class training authority; saved placeholders cannot authorize new grants alone. */
export function isCurrentClassProficiencyChoice(
  character: Character,
  choice: ChoiceRecord,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  if (
    choice.sourceTag.sourceType !== 'class' ||
    (choice.domain !== 'tools' && choice.domain !== 'skills')
  )
    return false
  const same = (
    left: { name: string; source?: string },
    right: { name: string; source?: string },
  ) =>
    normalizeOwnerIdentity(left.name) === normalizeOwnerIdentity(right.name) &&
    normalizeOwnerIdentity(left.source) === normalizeOwnerIdentity(right.source)
  const owner = { name: choice.sourceTag.sourceName, source: choice.sourceTag.sourceRef }
  if (!character.classProgression.some((entry) => same(entry, owner))) return false
  const allowed =
    character.allowedSources &&
    getEffectiveSources(character.allowedSources, character.originSystem, catalogs?.sourceCatalog)
  if (
    allowed &&
    !allowed.some(
      (source) => normalizeOwnerIdentity(source) === normalizeOwnerIdentity(owner.source),
    )
  )
    return false
  const candidates = catalogs?.classes?.filter((cls) => same(cls, owner)) ?? []
  if (candidates.length !== 1 || candidates[0].sourceIdentityConflict) return false
  const initial = character.initialClass ?? character.classProgression[0]
  const ledger =
    initial && same(initial, owner)
      ? applyClassGrants(candidates[0], undefined, emptyProvenance())
      : applyMulticlassGrants(candidates[0], emptyProvenance())
  const expected = ledger.choices.find(
    ({ id, domain }) => id === choice.id && domain === choice.domain,
  )
  const pool = (values: readonly string[]) => [...values].map(normalizeKey).sort()
  return (
    !!expected &&
    expected.chooseCount === choice.chooseCount &&
    JSON.stringify(pool(expected.optionPool)) === JSON.stringify(pool(choice.optionPool))
  )
}

export function normalizeSavingThrowName(name: string): string {
  const normalized = normalizeKey(name)
  return toAbilityName(normalized) ?? normalized
}

export function mergeClassSkillProficiencies(existing: readonly string[], value: unknown) {
  const names = Array.isArray(value)
    ? value.filter((name): name is string => typeof name === 'string')
    : []
  return [...new Set([...existing, ...names, ...(readClassSkillProficiencies(value)?.fixed ?? [])])]
}

export function mergeClassToolProficiencies(
  existing: readonly string[],
  proficiencies: { tools?: string[]; toolProficiencies?: unknown[] },
): string[] {
  const display = readFlatClassTools(proficiencies.tools).fixed
  const blocks = toProficiencyBlocks(proficiencies.toolProficiencies)
  const names = new Map(existing.map((name) => [normalizeKey(name), name]))
  const add = (name: string) => {
    const key = normalizeKey(name)
    if (!names.has(key)) names.set(key, name)
  }
  if (!Array.isArray(proficiencies.toolProficiencies)) {
    for (const tool of display) add(tool)
  } else {
    const labels = new Map(display.map((name) => [normalizeKey(name), name]))
    for (const entry of iterateProficiencyBlocks(blocks, 'tools')) {
      if (entry.kind === 'fixed' || entry.kind === 'numeric')
        add(labels.get(normalizeKey(entry.key)) ?? entry.key)
    }
  }
  return [...names.values()]
}
