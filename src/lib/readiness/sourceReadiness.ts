import { getSelectedSubclassData } from '@/lib/5etools/classData'
import { findClassReference } from '@/lib/5etools/classReference'
import { getEntityLookupKey } from '@/lib/5etools/lookups'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { getRaceDisplayName } from '@/lib/calculations/raceDisplay'
import { requiresDraconicAncestry } from '@/lib/calculations/raceUtils'
import { getCharacterClassEntries } from '@/lib/characterUtils'
import { knownPlaytestSources } from '@/lib/playtestSources'
import type { Character } from '@/types/character'
import { readinessClassKey, readinessIssue } from './readinessIssue'
import type { CharacterReadinessIssue } from './types'

export function validateSourceReferences(
  character: Character,
  calculation: CharacterCalculationContext,
): CharacterReadinessIssue[] {
  const issues: CharacterReadinessIssue[] = []
  if (
    requiresDraconicAncestry(calculation.raceResolution.parentRace) &&
    calculation.raceResolution.subraceData?._isVersion !== true
  ) {
    issues.push(
      readinessIssue(
        'identity:race',
        'blocking',
        'race',
        'Choose a draconic ancestry',
        'The selected Dragonborn needs a dragon ancestor for its breath weapon and resistance.',
      ),
    )
  }
  if (character.race && !calculation.raceResolution.parentRace) {
    issues.push(
      readinessIssue(
        `source:race:${getEntityLookupKey(character.race, character.raceSource)}`,
        'blocking',
        'sources',
        `Restore the source for ${character.race}`,
        'The selected race or species cannot be resolved from the enabled or cached content.',
      ),
    )
  }
  if (character.subrace && !calculation.raceResolution.subraceData) {
    issues.push(
      readinessIssue(
        `source:subrace:${getEntityLookupKey(character.subrace, character.subraceSource)}`,
        'blocking',
        'sources',
        `Restore the source for ${getRaceDisplayName(character.race, character.subrace)}`,
        'The selected subrace cannot be resolved from the enabled or cached content.',
      ),
    )
  }
  if (character.background && !calculation.background) {
    issues.push(
      readinessIssue(
        `source:background:${getEntityLookupKey(character.background, character.backgroundSource)}`,
        'blocking',
        'sources',
        `Restore the source for ${character.background}`,
        'The selected background cannot be resolved from the enabled or cached content.',
      ),
    )
  }
  for (const entry of getCharacterClassEntries(character)) {
    const owner = findClassReference(entry, calculation.classes)
    if (owner && !entry.subclass) continue
    const [playtest] = knownPlaytestSources([
      (owner && entry.subclass ? entry.subclassSource : entry.source) ?? '',
    ])
    const homebrewSubclass = calculation.lookups.primary.sourceCatalog?.some(
      (source) =>
        source.homebrewInternal &&
        source.abbreviation.toUpperCase() === entry.subclassSource?.toUpperCase(),
    )
    if (owner && ((!playtest && !homebrewSubclass) || getSelectedSubclassData(owner, entry)))
      continue
    if (playtest) {
      const label = owner ? entry.subclass : entry.name
      issues.push(
        readinessIssue(
          `source:playtest:${playtest}`,
          'blocking',
          'sources',
          `Restore the playtest source for ${label}`,
          `This character needs ${playtest} and its prerequisites.`,
          '/sources',
        ),
      )
      continue
    }
    if (owner && homebrewSubclass) {
      issues.push(
        readinessIssue(
          `source:subclass:${JSON.stringify([entry.name, entry.source, entry.subclass, entry.subclassSource])}`,
          'blocking',
          'sources',
          `Restore the source for ${entry.subclass} (${entry.subclassSource})`,
          'The selected subclass cannot be resolved from its exact Homebrew source. Restore its content pack in Additional Content.',
        ),
      )
      continue
    }
    issues.push(
      readinessIssue(
        `source:class:${readinessClassKey(entry)}`,
        'blocking',
        'sources',
        `Restore the source for ${entry.name}`,
        'A selected class cannot be resolved from the enabled or cached content.',
      ),
    )
  }
  return issues
}
