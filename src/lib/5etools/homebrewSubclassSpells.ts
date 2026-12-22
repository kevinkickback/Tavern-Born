import { z } from 'zod'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { getMaxSpellLevelForClassLevel } from '@/lib/calculations/spellSlots'
import { getSourceCompatibility } from '@/lib/sourceCompatibility'
import type { Class5e, GameData, HomebrewSubclassSpell, Spell5e } from '@/types/5etools'
import { parseAdditionalSpellBlocks } from './additionalSpells'
import { getClassSpellProfilePolicy } from './classCastingRules'
import { hasUniqueSpellRouteSource } from './spellRouteSources'

const spellToken = z
  .string()
  .trim()
  .max(260)
  .regex(/^[^|#{}]+(?:#c)?(?:\|[^|#{}]+(?:#c)?)?$/i)
  .refine((token) => (token.match(/#/g)?.length ?? 0) <= 1)
const spellList = z.array(spellToken).min(1).max(32)
const expandedList = z
  .array(spellToken.refine((token) => !token.includes('#')))
  .min(1)
  .max(32)
const classSchedule = z.record(z.string().regex(/^(?:[1-9]|1[0-9]|20)$/), spellList)
export const homebrewSubclassSpellBlocks = z.tuple([
  z.strictObject({
    prepared: classSchedule.optional(),
    known: classSchedule.optional(),
    expanded: z.record(z.string().regex(/^s[1-9]$/), expandedList).optional(),
  }),
])

/** Only the original game catalog can supply dependencies for this standalone schedule. */
export function createHomebrewSubclassSpellParser(base: GameData, edition: '2014' | '2024') {
  let spellIndex: Map<string, Spell5e | undefined> | undefined
  const sourceBooks = new Map(base.sources.map((book) => [book.abbreviation.toUpperCase(), book]))
  return (
    blocks: z.infer<typeof homebrewSubclassSpellBlocks>,
    parent: Class5e,
    selectionLevel: number,
  ): HomebrewSubclassSpell[] | undefined => {
    const { mode } = getClassSpellProfilePolicy(
      { name: parent.name, source: parent.source, levels: selectionLevel },
      base.classCastingSources,
    )
    if (mode === 'none' || !parent.spellcastingAbility) return undefined
    if (!spellIndex) {
      spellIndex = new Map()
      for (const spell of base.spells) {
        const key = getSpellReferenceKey(spell.name, spell.source)
        spellIndex.set(key, spellIndex.has(key) ? undefined : spell)
      }
    }
    const [parsed] = parseAdditionalSpellBlocks(blocks)
    const candidates = [
      ...parsed.grants.map((grant) => ({
        reference: grant.spellName,
        classLevel: Math.max(selectionLevel, grant.level),
        spellMode: grant.source,
        expectsCantrip: grant.isCantrip,
        expandedRank: undefined,
      })),
      ...(parsed.expanded ?? []).map((grant) => ({
        reference: grant.reference,
        classLevel: selectionLevel,
        spellMode: 'expanded' as const,
        expectsCantrip: false,
        expandedRank: grant.spellLevel,
      })),
    ]
    const spells: HomebrewSubclassSpell[] = []
    const seen = new Set<string>()
    for (const grant of candidates) {
      const key = getSpellReferenceKey(grant.reference)
      const target = spellIndex.get(key)
      if (!target || target.sourceIdentityConflict || seen.has(key)) return undefined
      const book = sourceBooks.get(target.source.toUpperCase())
      if (
        !book ||
        book.group === 'homebrew' ||
        book.hasCharacterOptions === false ||
        !getSourceCompatibility(book, edition).compatible ||
        (target.classSpellRouteSource && !hasUniqueSpellRouteSource(target))
      )
        return undefined
      if (
        grant.spellMode === 'innate' ||
        (grant.expectsCantrip && target.level !== 0) ||
        (grant.spellMode === 'prepared' && target.level === 0) ||
        (grant.spellMode === 'known' && target.level > 0 && mode !== 'known') ||
        (grant.spellMode === 'expanded'
          ? target.level !== grant.expandedRank || !hasUniqueSpellRouteSource(target)
          : target.level >
            getMaxSpellLevelForClassLevel(parent, grant.classLevel, base.classes, edition))
      )
        return undefined
      seen.add(key)
      spells.push({
        reference: `${target.name}|${target.source}`,
        classLevel: grant.classLevel,
        spellLevel: target.level,
        mode: grant.spellMode,
      })
    }
    return spells.length ? spells : undefined
  }
}
