import { z } from 'zod'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { getMaxSpellLevelForClassLevel } from '@/lib/calculations/spellSlots'
import { getSourceCompatibility } from '@/lib/sourceCompatibility'
import type { Class5e, GameData, HomebrewSubclassSpell, Spell5e } from '@/types/5etools'
import { parseAdditionalSpellBlocks } from './additionalSpells'
import { getClassSpellProfilePolicy } from './classCastingRules'
import { hasUniqueSpellRouteSource } from './spellRouteSources'
import { parseSpellToken } from './spellTokens'
import { parseSubclassSpells } from './subclassSpells'

const spellToken = z
  .string()
  .trim()
  .max(260)
  .regex(/^[^|#{}]+(?:#c)?(?:\|[^|#{}]+(?:#c)?)?$/i)
  .refine((token) => (token.match(/#/g)?.length ?? 0) <= 1)
const spellList = z.array(spellToken).min(1).max(32)
export const homebrewSubclassSpellList = z
  .array(spellToken.refine((token) => !token.includes('#')))
  .min(1)
  .max(32)
const classSchedule = z.record(z.string().regex(/^(?:[1-9]|1[0-9]|20)$/), spellList)
export const homebrewSubclassSpellBlocks = z.tuple([
  z.strictObject({
    prepared: classSchedule.optional(),
    known: classSchedule.optional(),
    expanded: z
      .record(z.string().regex(/^(?:s[1-9]|[1-9]|1[0-9]|20)$/), homebrewSubclassSpellList)
      .optional(),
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
    listedSpells?: readonly string[],
    allowPreparedCantrip = false,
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
    const expanded = Object.entries(blocks[0].expanded ?? {})
    const [parsed] = parseAdditionalSpellBlocks([
      {
        ...blocks[0],
        expanded: Object.fromEntries(expanded.filter(([key]) => key.startsWith('s'))),
      },
    ])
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
      ...parseSubclassSpells(
        [
          {
            expanded: Object.fromEntries(expanded.filter(([key]) => !key.startsWith('s'))),
          },
        ],
        20,
      ).map((grant) => ({
        reference: grant.spellName,
        classLevel: Math.max(selectionLevel, grant.level),
        spellMode: 'expanded' as const,
        expectsCantrip: grant.isCantrip,
        expandedRank: undefined,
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
        (grant.spellMode === 'prepared' &&
          target.level === 0 &&
          !(allowPreparedCantrip && grant.expectsCantrip)) ||
        (grant.spellMode === 'known' && target.level > 0 && mode !== 'known') ||
        (grant.spellMode === 'expanded'
          ? (grant.expandedRank !== undefined && target.level !== grant.expandedRank) ||
            !hasUniqueSpellRouteSource(target)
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
    // 5etools' flat spell-filter list supplies no earning level or grant mode.
    // Admit it only when the validated schedule already covers those exact printings.
    if (listedSpells?.some((token) => !seen.has(getSpellReferenceKey(parseSpellToken(token).name))))
      return undefined
    return spells.length ? spells : undefined
  }
}
