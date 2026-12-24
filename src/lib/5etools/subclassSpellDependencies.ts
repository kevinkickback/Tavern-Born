import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import type { GameData } from '@/types/5etools'
import type { AdditionalSpellBlock } from '@/types/additionalSpells'
import { parseAdditionalSpellBlocks } from './additionalSpells'
import type { CatalogDependencyFailure } from './catalogCheckError'
import { hasUniqueSpellRouteSource } from './spellRouteSources'

export function getMissingSubclassSpells(data: GameData, additional: GameData) {
  const failures: Array<
    CatalogDependencyFailure & Required<Pick<CatalogDependencyFailure, 'subclass'>>
  > = []
  const available = new Set(
    data.spells
      .filter((spell) => !('classSpellRouteSource' in spell) || hasUniqueSpellRouteSource(spell))
      .map(({ name, source }) => getSpellReferenceKey(name, source)),
  )
  for (const parent of additional.classes) {
    for (const subclass of parent.subclasses ?? []) {
      for (const block of subclass.additionalSpells ?? []) {
        try {
          const [parsed] = parseAdditionalSpellBlocks([block as AdditionalSpellBlock])
          const references = [
            ...parsed.grants.map(({ spellName }) => spellName),
            ...parsed.choices.flatMap(({ pool }) => pool ?? []),
            ...(parsed.expanded ?? []).map(({ reference }) => reference),
          ]
          for (const reference of references) {
            if (!available.has(getSpellReferenceKey(reference)))
              failures.push({ parent, subclass, reference })
          }
        } catch {
          // Domain adapters own spell schedules outside the supported native format.
        }
      }
    }
  }
  return failures
}
