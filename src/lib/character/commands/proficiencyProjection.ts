import { canonicalProficiencyName } from '@/lib/5etools/classProficiencyIdentity'
import type { ClassChoiceFeatureCatalogs } from '@/lib/character/classChoiceFeatureCatalogs'
import { projectOwnedProficiencies } from '@/lib/character/classProficiencyFoundation'
import {
  captureFixedProficiencyManualOwners,
  FIXED_PROFICIENCY_FOUNDATION_DOMAINS,
} from '@/lib/character/fixedProficiencyOwnership'
import { retainSelectedFeatureSpellIntent } from '@/lib/character/managedClassSpellState'
import { retainEarnedPactWeapons } from '@/lib/character/pactWeapons'
import { addGrant } from '@/lib/provenance/ledger'
import type { Character } from '@/types/character'
import { captureKenseiManualOwners } from '../kenseiProficiencies'
import type { CharacterCommandResult } from './commandResult'

/** One command boundary for ordinary edits and owner transitions; only original values can be captured. */
export function projectProficiencyCommandResult(
  before: Character,
  result: CharacterCommandResult,
  catalogs?: ClassChoiceFeatureCatalogs,
): CharacterCommandResult {
  const retained = retainSelectedFeatureSpellIntent(before, {
    ...before,
    ...result.characterPatch,
    provenance: result.provenanceUpdate,
  })
  const pactWeapons = retainEarnedPactWeapons(before, retained)
  if (pactWeapons !== retained.pactWeapons)
    result = { ...result, characterPatch: { ...result.characterPatch, pactWeapons } }
  if (
    retained.managedClassSpellChoices !==
      (result.characterPatch.managedClassSpellChoices ?? before.managedClassSpellChoices) ||
    retained.managedClassSpellRevision !==
      (result.characterPatch.managedClassSpellRevision ?? before.managedClassSpellRevision)
  )
    result = {
      ...result,
      characterPatch: {
        ...result.characterPatch,
        managedClassSpellChoices: retained.managedClassSpellChoices,
        managedClassSpellRevision: retained.managedClassSpellRevision,
        spells: retained.spells,
      },
      provenanceUpdate: retained.provenance,
    }
  if (!catalogs) return result
  let next: Character = { ...before, ...result.characterPatch, provenance: result.provenanceUpdate }
  next = captureKenseiManualOwners(before, next, catalogs)
  const captured = captureFixedProficiencyManualOwners(
    { ...next, proficiencies: before.proficiencies, provenance: before.provenance },
    catalogs,
  )
  let ledger = next.provenance
  for (const domain of FIXED_PROFICIENCY_FOUNDATION_DOMAINS)
    for (const value of next.proficiencies[domain]) {
      const name = canonicalProficiencyName(value)
      if (name && !before.provenance.proficiencies[domain]?.[name]?.length) {
        for (const tag of captured.provenance.proficiencies[domain]?.[name] ?? [])
          if (tag.sourceType === 'manual') ledger = addGrant(ledger, domain, name, tag)
      }
    }
  next = projectOwnedProficiencies({ ...next, provenance: ledger }, catalogs, {
    persistable: true,
  }).effective
  return {
    ...result,
    characterPatch: { ...result.characterPatch, proficiencies: next.proficiencies },
    provenanceUpdate: next.provenance,
  }
}
