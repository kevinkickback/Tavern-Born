import { filterCharacterGameData } from '@/lib/5etools/filterGameData'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { getCachedCharacterCalculationContext } from '@/lib/calculations/cachedCharacterCalculationContext'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import type { GameData } from '@/types/5etools'
import type { Character } from '@/types/character'
import type { PendingCatalogSpellHistoryEntry } from '@/types/characterHistory'
import { characterizeSpellHistoryOwner } from './characterSpellHistory'
import { isManagedClassSpellProfile, managedClassSpellId } from './managedClassSpellIdentity'

interface AcceptedCatalog {
  data: GameData
  contentFingerprint: string
}

function makeStatusReader(data: GameData) {
  const rawLookups = data.lookups ?? buildGameDataLookups(data)
  return (character: Character) => {
    const { allowedSources, originSystem, variantRules } = character
    const filtered = filterCharacterGameData(data, {
      allowedSources,
      originSystem,
      preferNewerPrintings: variantRules?.preferNewerPrintings,
    })
    const calculation = getCachedCharacterCalculationContext(character, filtered, rawLookups)
    return new Map(
      calculation.managedClassSpellStatuses.map(({ choice, active }) => {
        const key = getSpellReferenceKey(choice.target.name, choice.target.source)
        const profile = calculation.character.spells.spellProfiles.find((candidate) =>
          isManagedClassSpellProfile(choice.slot, candidate),
        )
        const levelUpPrepared =
          choice.slot[1] === 'class-known' &&
          calculation.classCasting.details.some(
            ({ profileId, isLevelOnlyPreparedCaster }) =>
              profileId === profile?.id && isLevelOnlyPreparedCaster,
          )
        const prepared =
          active &&
          !!profile &&
          (levelUpPrepared ||
            profile.alwaysPrepared === true ||
            [...profile.preparedSpells, ...(profile.alwaysPreparedSpells ?? [])].some(
              (reference) => getSpellReferenceKey(reference) === key,
            ))
        return [managedClassSpellId(choice.slot), { available: active, prepared }]
      }),
    )
  }
}

const unavailable = { available: false, prepared: false }

/** Compare the same saved intent against the old and newly approved catalogs. */
export function captureCatalogSpellHistory(
  prior: AcceptedCatalog,
  next: AcceptedCatalog,
  characters: readonly Character[],
): Map<Character, PendingCatalogSpellHistoryEntry[]> {
  const affected = new Map<Character, PendingCatalogSpellHistoryEntry[]>()
  if (prior.contentFingerprint === next.contentFingerprint) return affected
  const at = new Date().toISOString()
  let operationId: string | undefined
  const readOld = makeStatusReader(prior.data)
  const readNew = makeStatusReader(next.data)
  for (const character of characters) {
    if (!character.managedClassSpellChoices?.length) continue
    const oldStatuses = readOld(character)
    const newStatuses = readNew(character)
    const events = character.managedClassSpellChoices.flatMap(({ slot, target, policy }) => {
      const id = managedClassSpellId(slot)
      const before = oldStatuses.get(id) ?? unavailable
      const after = newStatuses.get(id) ?? unavailable
      if (before.available === after.available && before.prepared === after.prepared) return []
      operationId ??= crypto.randomUUID()
      return [
        {
          id: crypto.randomUUID(),
          operationId,
          at,
          actor: 'catalog' as const,
          kind: 'catalog-spell-status' as const,
          slot,
          ownerLabel: characterizeSpellHistoryOwner(character, slot),
          catalogBefore: prior.contentFingerprint,
          catalogAfter: next.contentFingerprint,
          before: { ...target, policy, ...before },
          after: { ...target, policy, ...after },
        },
      ]
    })
    if (events.length) affected.set(character, events)
  }
  return affected
}
