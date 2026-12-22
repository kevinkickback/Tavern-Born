import { z } from 'zod'
import { getNativeRacialSpellSuiteKey } from '@/lib/calculations/nativeRacialSpells'
import { getSpellNameKey, getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { isSpellOnClassList } from '@/lib/calculations/spellUtils'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import { getSourceCompatibility } from '@/lib/sourceCompatibility'
import type { GameData, RaceAdditionalSpells, Spell5e } from '@/types/5etools'
import { parseRaceSpellBlocks } from './raceSpells'

// The native parser owns the nested grammar. Admission supplies limits and checks that the
// normalized declaration can be used by the current racial spell profile.
export const homebrewSpeciesSpells = z.array(z.custom<RaceAdditionalSpells>()).max(6)

export function createHomebrewSpeciesSpellValidator(data: GameData, ruleset: '2014' | '2024') {
  const books = new Map(
    data.sources.map((book) => [normalizeOwnerIdentity(book.abbreviation), book]),
  )
  let index: Map<string, Spell5e | undefined> | undefined
  return ({
    source,
    additionalSpells,
  }: {
    source: string
    additionalSpells?: RaceAdditionalSpells[]
  }) => {
    if (!additionalSpells?.length) return true
    try {
      const raw = JSON.stringify(additionalSpells)
      if (raw.length > 8192 || /#[1-9]/.test(raw)) return false
      const suites = parseRaceSpellBlocks(additionalSpells, true)
      if (new Set(suites.map(getNativeRacialSpellSuiteKey)).size !== suites.length) return false
      if (!index) {
        index = new Map()
        for (const spell of data.spells) {
          const key = getSpellReferenceKey(spell.name, spell.source)
          index.set(key, index.has(key) ? undefined : spell)
        }
      }
      const spellIndex = index
      const usable = (spell: Spell5e | undefined): spell is Spell5e => {
        if (!spell || spell.sourceIdentityConflict) return false
        const id = normalizeOwnerIdentity(spell.source)
        if (id === normalizeOwnerIdentity(source)) return true
        const book = books.get(id)
        return (
          !!book &&
          book.group !== 'homebrew' &&
          book.hasCharacterOptions !== false &&
          getSourceCompatibility(book, ruleset).compatible
        )
      }
      const exact = (reference: string, cantrip: boolean) => {
        const target = spellIndex.get(getSpellReferenceKey(reference))
        return reference.length <= 260 && usable(target) && (target.level === 0) === cantrip
          ? target
          : undefined
      }
      return suites.every((block) => {
        if (
          block.expanded?.length ||
          (block.name !== undefined &&
            (block.name.length > 128 || block.name.trim() !== block.name)) ||
          (!block.grants.length && !block.choices.length) ||
          block.grants.length > 24 ||
          block.choices.length > 8 ||
          new Set(block.choices.map(({ id }) => id)).size !== block.choices.length
        )
          return false
        const hasAbility = !!(block.ability || block.abilityOptions?.length)
        const fixed = new Set<string>()
        const daily = new Set<string>()
        const supportedUsage = (
          usage: string | undefined,
          source: string,
          level: number,
          count: number,
        ) => {
          if (!usage || usage === 'direct' || usage === 'will') return true
          if (!usage.startsWith('daily:')) return false
          if (usage.endsWith('e')) return true
          // The native profile stores each spell's uses separately. A shared limit
          // across multiple spells must not become an independent limit for each.
          const key = `${source}|${level}|${usage}`
          if (count !== 1 || daily.has(key)) return false
          daily.add(key)
          return true
        }
        for (const grant of block.grants) {
          const target = exact(grant.spellName, grant.isCantrip)
          const key = getSpellReferenceKey(grant.spellName)
          if (
            !target ||
            fixed.has(key) ||
            (!hasAbility &&
              [target.spellAttack, target.savingThrow].some((value) =>
                Array.isArray(value) ? value.length > 0 : value != null,
              )) ||
            !supportedUsage(grant.usage, grant.source, grant.level, 1)
          )
            return false
          fixed.add(key)
        }
        return block.choices.every((choice) => {
          if (
            !hasAbility ||
            choice.count > 6 ||
            !supportedUsage(choice.usage, choice.source, choice.level, choice.count)
          )
            return false
          if (choice.pool) {
            return (
              choice.pool.length <= 32 &&
              choice.pool.every((ref) => exact(ref, choice.isCantrip)) &&
              new Set(choice.pool.map((ref) => getSpellNameKey(ref))).size >= choice.count
            )
          }
          const filter = choice.filter
          if (!filter) return false
          const eligible = new Set<string>()
          for (const spell of spellIndex.values()) {
            if (
              usable(spell) &&
              spell.level === filter.level &&
              (!filter.classes.length ||
                filter.classes.some((name) => isSpellOnClassList(spell, name)))
            )
              eligible.add(getSpellNameKey(spell.name))
            if (eligible.size >= choice.count) return true
          }
          return false
        })
      })
    } catch {
      return false
    }
  }
}
