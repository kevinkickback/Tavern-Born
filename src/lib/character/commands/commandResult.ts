import type { ConfirmedProficiencyEdit } from '@/lib/character/characterProficiencyHistory'
import type { ProvenanceLedger } from '@/lib/provenance/types'
import type { Character } from '@/types/character'
import type { FeatSetupHistoryChange } from '@/types/characterHistory'

export interface CharacterCommandResult {
  characterPatch: Partial<Character>
  provenanceUpdate: ProvenanceLedger
  featSetupChange?: FeatSetupHistoryChange
  proficiencyEdit?: ConfirmedProficiencyEdit
}
