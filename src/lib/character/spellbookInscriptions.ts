import { getEarnedUndeadThralls } from '@/lib/5etools/undeadThralls'
import { toClassProfileId } from '@/lib/calculations/spellProfiles.constants'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Character } from '@/types/character'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import { getNecromancerFamiliar } from './necromancerFamiliarSource'
import type { ClassFixedSpellStatus } from './optionalClassFixedSpells'

const classicProfile = toClassProfileId('Wizard', 'PHB')

type SpellbookInscription = ClassFixedSpellStatus & {
  inscribedSpellRank: number
  inscribedProfileId: string
}

export function getSpellbookInscriptions(
  character: Character,
  catalogs?: ClassChoiceFeatureCatalogs,
): SpellbookInscription[] {
  const familiar = getNecromancerFamiliar(character, catalogs)?.ritual
  const wizard = character.classProgression.find(
    ({ name, source }) => toClassProfileId(name, source) === classicProfile,
  )
  const thralls = wizard && getEarnedUndeadThralls(character, wizard, catalogs)
  return [
    ...(familiar
      ? [
          {
            ...familiar,
            inscribedSpellRank: 1,
            inscribedProfileId: toClassProfileId('Wizard', 'XPHB'),
          },
        ]
      : []),
    ...(thralls && !thralls.revised
      ? [
          {
            owner: ['subclass', 'wizard', 'phb', normalizeOwnerIdentity(wizard?.subclass), 'phb'],
            target: thralls.target,
            featureName: thralls.rule.name,
            reference: 'Animate Dead|PHB',
            inscribedSpellRank: 3,
            inscribedProfileId: classicProfile,
            level: 6,
            active: true,
            prepared: false,
          } satisfies SpellbookInscription,
        ]
      : []),
  ]
}
