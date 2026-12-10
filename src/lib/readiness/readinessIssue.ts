import { getEntityLookupKey } from '@/lib/5etools/lookups'
import { BUILD_CHOICES_PATH } from '@/lib/character/buildChoices'
import { COMPANIONS_PATH } from '@/lib/navigation/companionNavigation'
import type { CharacterClassEntry } from '@/types/character'
import type {
  CharacterReadinessIssue,
  CharacterReadinessSection,
  CharacterReadinessSeverity,
} from './types'

const SECTION_TARGETS: Record<CharacterReadinessSection, string> = {
  identity: '/',
  rules: '/rules',
  race: '/build/race',
  class: '/build/class',
  background: '/build/background',
  'ability-scores': '/build/ability-scores',
  proficiencies: BUILD_CHOICES_PATH,
  feats: '/feats',
  spells: '/spells',
  equipment: '/equipment',
  companions: COMPANIONS_PATH,
  portrait: '/details/portrait',
  sources: '/sources',
}

export function readinessIssue(
  id: string,
  severity: CharacterReadinessSeverity,
  section: CharacterReadinessSection,
  title: string,
  explanation: string,
  navigationTarget = SECTION_TARGETS[section],
): CharacterReadinessIssue {
  return { id, severity, section, title, explanation, navigationTarget }
}

export function readinessClassKey(entry: Pick<CharacterClassEntry, 'name' | 'source'>): string {
  return getEntityLookupKey(entry.name, entry.source)
}
