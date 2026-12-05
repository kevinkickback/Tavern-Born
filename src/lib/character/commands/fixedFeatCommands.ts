import { getFixedFeatOptionKey } from '@/lib/featGrants'
import type { ProvenanceLedger } from '@/lib/provenance/types'
import type { Character } from '@/types/character'
import type { CharacterCommandResult } from './commandResult'
import { reconcileExpertiseOwnership } from './expertiseCommands'
import { applyCharacterCommandResult } from './featCommandSupport'
import { retractFeatOptionsCommand } from './featCommands'

function fixedIdentities(ledger: ProvenanceLedger): Set<string> {
  return new Set(
    Object.entries(ledger.feats).flatMap(([name, tags]) =>
      tags
        .filter((tag) => tag.grantType === 'fixed')
        .map((tag) => getFixedFeatOptionKey(name, tag.grantSource ?? '', tag.grantVariant)),
    ),
  )
}

/** Reconcile after all replacement owners have been applied, not midway through removal. */
export function reconcileFixedFeatOptionsCommand(
  character: Character,
  previousLedger: ProvenanceLedger,
  result: CharacterCommandResult,
): CharacterCommandResult {
  const previous = fixedIdentities(previousLedger)
  const retained = fixedIdentities(result.provenanceUpdate)
  let working = applyCharacterCommandResult(character, result)
  const fixedFeatOptions = { ...working.fixedFeatOptions }
  const removed = [...previous].filter((key) => !retained.has(key))
  if (!removed.length) return reconcileExpertiseOwnership(result)
  for (const key of removed) {
    const [name, source, variant] = key.split('|')
    working = applyCharacterCommandResult(
      working,
      retractFeatOptionsCommand(
        working,
        working.provenance,
        { name, source, grantVariant: variant || undefined, fixedGrant: true },
        fixedFeatOptions[key],
        true,
      ),
    )
    delete fixedFeatOptions[key]
  }
  return reconcileExpertiseOwnership({
    characterPatch: {
      ...result.characterPatch,
      ...(working.fixedFeatOptions ? { fixedFeatOptions } : {}),
      spells: working.spells,
      proficiencies: working.proficiencies,
    },
    provenanceUpdate: working.provenance,
  })
}
