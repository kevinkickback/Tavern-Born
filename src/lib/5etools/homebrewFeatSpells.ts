import { hasDeclaredFeatMechanics } from '@/lib/5etools/declaredFeatAuthority'
import { getSpellNameKey, getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { isSpellOnClassList } from '@/lib/calculations/spellUtils'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import { getSourceCompatibility } from '@/lib/sourceCompatibility'
import type { Feat5e, GameData, Spell5e } from '@/types/5etools'
import type { AdditionalSpellBlock } from '@/types/additionalSpells'
import type { FeatOptionSelections } from '@/types/character'
import { parseAdditionalSpellBlocks } from './additionalSpells'
import { getDeclaredCoreFeatSpellRule, hasAuthoredSpellAttack } from './coreFeatSpellRules'
import { getFeatureSourceDigest } from './featureSourceAudit'
import {
  getScheduledFeatSpellRule,
  type ScheduledFeatSpellRule,
} from './homebrewFeatSpellSchedules'
import { asArray, asObject, entryTextGroups } from './parsers/shared'
import { hasUniqueSpellRouteSource } from './spellRouteSources'

type SpellRule = Extract<
  NonNullable<ReturnType<typeof getDeclaredCoreFeatSpellRule>>,
  { kind: 'fixed-ability' | 'increased-ability' }
>
export interface HomebrewFeatSpellDeclaration {
  id: string
  label: string
  named: boolean
  feat: Feat5e
  rule: SpellRule | ScheduledFeatSpellRule
  choices: Array<{
    id: string
    descriptor?: import('./additionalSpells').AdditionalSpellChoiceDescriptor
  }>
}
const declarations = new WeakMap<Feat5e, HomebrewFeatSpellDeclaration[]>()
const normalize = (value: unknown) =>
  typeof value === 'string' ? normalizeOwnerIdentity(value) : ''

/** New addresses deliberately do not reuse legacy school-less descriptor IDs. */
export function getHomebrewFeatSpellDeclarations(feat: Feat5e): HomebrewFeatSpellDeclaration[] {
  if (!hasDeclaredFeatMechanics(feat) || feat.sourceIdentityConflict) return []
  const cached = declarations.get(feat)
  if (cached) return cached
  let result: HomebrewFeatSpellDeclaration[] = []
  try {
    const blocks = feat.additionalSpells as AdditionalSpellBlock[] | undefined
    if (!Array.isArray(blocks) || !blocks.length || blocks.length > 6) return []
    const names = blocks.map((block) => normalize(block?.name))
    if (
      (blocks.length > 1 && names.some((name) => !name)) ||
      new Set(names).size !== names.length ||
      blocks.some(
        (block) =>
          block.name !== undefined &&
          (typeof block.name !== 'string' ||
            !block.name.trim() ||
            block.name.length > 80 ||
            /[{}\p{Cc}]/u.test(block.name)),
      )
    )
      return []
    const sections = asArray(feat.entries)
    if (
      names.some(
        (name) =>
          name &&
          sections.filter(
            (entry) =>
              normalize(asObject(entry).name) === name && asObject(entry).type === 'entries',
          ).length !== 1,
      )
    )
      return []
    const common = sections.filter((entry) => {
      const row = asObject(entry)
      return row.type !== 'entries' || !names.includes(normalize(row.name))
    })
    if (
      names.some(Boolean) &&
      [...entryTextGroups(common)]
        .flat()
        .some((text) =>
          /\b(?:cast|casting|slots?|rest|concentration|charges?|points?)\b|\b(?:share|shared)\b.*\buses?\b|\b(?:learn|know|prepare|prepared)\b.*\bspells?\b/i.test(
            text,
          ),
        )
    )
      return []
    result = blocks.flatMap((block, index) => {
      const { name: _name, ...body } = block
      const scoped: Feat5e = {
        ...feat,
        additionalSpells: [body],
        entries: sections.filter((entry) => {
          const row = asObject(entry),
            name = normalize(row.name)
          return row.type !== 'entries' || !names.includes(name) || name === names[index] || !name
        }),
      }
      const existing = getDeclaredCoreFeatSpellRule(scoped)
      const rule =
        existing?.kind === 'fixed-ability' || existing?.kind === 'increased-ability'
          ? existing
          : getScheduledFeatSpellRule(scoped)
      if (!rule) return []
      const [parsed] = parseAdditionalSpellBlocks([body], {
        includeGrantUsage: true,
        allowInheritedAbility: true,
        allowSchool: true,
        allowRitual: true,
        allowSpellAttack: true,
      })
      const choices = parsed.choices.map(({ id: _id, filter, pool, ...choice }) => ({
        ...choice,
        ...(filter && {
          filter: {
            ...filter,
            classes: filter.classes.map(normalize).sort(),
            ...(filter.schools && { schools: [...filter.schools].sort() }),
          },
        }),
        ...(pool && { pool: pool.map((reference) => getSpellReferenceKey(reference)).sort() }),
      }))
      const choiceIds = choices.map((choice) =>
        getFeatureSourceDigest(['homebrew-feat-spell-choice-v1', choice], false),
      )
      if (choiceIds.some((id) => !id) || new Set(choiceIds).size !== choiceIds.length) return []
      const certified =
        rule.kind === 'fixed-ability'
          ? {
              ...rule,
              abilities: [...rule.abilities].sort(),
              references: [...rule.references].sort(),
              unlocks: rule.unlocks?.map((row) => [row.level, row.reference]).sort(),
            }
          : rule.kind === 'scheduled'
            ? {
                kind: rule.kind,
                abilities: [...rule.abilities].sort(),
                castingFromAbilityIncrease: rule.castingFromAbilityIncrease,
              }
            : { ...rule, abilities: [...rule.abilities].sort(), spellChoice: choices[0] }
      const id = getFeatureSourceDigest(
        [
          'homebrew-feat-spell-block-v1',
          normalize(feat.name),
          normalize(feat.source),
          names[index],
          body.ability === 'inherit'
            ? 'inherit'
            : (parsed.ability ?? [...(parsed.abilityOptions ?? [])].sort()),
          parsed.grants
            .map((grant) => ({ ...grant, spellName: getSpellReferenceKey(grant.spellName) }))
            .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
          choices.map((choice) => JSON.stringify(choice)).sort(),
          parsed.expanded
            ?.map(({ reference, spellLevel }) => [getSpellReferenceKey(reference), spellLevel])
            .sort(),
          certified,
        ],
        false,
      )
      return id
        ? [
            {
              id,
              label: block.name?.trim() ?? 'Spell grant',
              named: !!names[index],
              feat: scoped,
              rule,
              choices: choiceIds.map((id, choiceIndex) => ({
                id: id as string,
                ...(rule.kind === 'scheduled' && { descriptor: parsed.choices[choiceIndex] }),
              })),
            },
          ]
        : []
    })
    if (result.length !== blocks.length) result = []
  } catch {
    result = []
  }
  declarations.set(feat, result)
  return result
}

export function getSelectedHomebrewFeatSpellDeclaration(
  feat: Feat5e,
  options?: FeatOptionSelections,
) {
  const rows = getHomebrewFeatSpellDeclarations(feat)
  if (options?.homebrewSpellSelections)
    return rows.find(({ id }) => id === options.homebrewSpellSelections?.activeBlock)
  // Legacy flat choices never infer a named or alternative block.
  return rows.length === 1 && !rows[0].named && rows[0].rule.kind !== 'scheduled'
    ? rows[0]
    : undefined
}

export function getHomebrewFeatSpellRule(feat: Feat5e, options?: FeatOptionSelections) {
  return getSelectedHomebrewFeatSpellDeclaration(feat, options)?.rule
}

export function createHomebrewFeatSpellValidator(data: GameData, ruleset: '2014' | '2024') {
  const books = new Map(
    data.sources.map((book) => [normalizeOwnerIdentity(book.abbreviation), book]),
  )
  let index: Map<string, Spell5e | undefined> | undefined
  return (feat: Feat5e) => {
    if (!feat.additionalSpells) return true
    const rows = getHomebrewFeatSpellDeclarations({ ...feat, installedHomebrew: true })
    if (!rows.length) return false
    if (!index) {
      index = new Map()
      for (const spell of data.spells) {
        const key = getSpellReferenceKey(spell.name, spell.source)
        index.set(key, index.has(key) ? undefined : spell)
      }
    }
    const usable = (spell: Spell5e | undefined): spell is Spell5e => {
      if (!spell || spell.sourceIdentityConflict || !hasUniqueSpellRouteSource(spell)) return false
      if (normalizeOwnerIdentity(spell.source) === normalizeOwnerIdentity(feat.source)) return true
      const book = books.get(normalizeOwnerIdentity(spell.source))
      return (
        !!book &&
        book.group !== 'homebrew' &&
        book.hasCharacterOptions !== false &&
        getSourceCompatibility(book, ruleset).compatible
      )
    }
    return rows.every(({ rule }) => {
      if (rule.kind === 'scheduled') {
        if (
          !rule.schedule.grants.every((grant) => {
            const spell = index?.get(getSpellReferenceKey(grant.spellName))
            return (
              usable(spell) &&
              (!grant.isCantrip || spell.level === 0) &&
              (!grant.castLevel || (spell.level > 0 && grant.castLevel >= spell.level))
            )
          })
        )
          return false
        const fixed = new Set(rule.schedule.grants.map((grant) => getSpellNameKey(grant.spellName)))
        const pools = rule.schedule.choices.map((choice) => {
          const eligible = new Set<string>()
          for (const spell of index?.values() ?? []) {
            if (
              usable(spell) &&
              (!choice.isCantrip || spell.level === 0) &&
              (choice.pool
                ? choice.pool.some(
                    (ref) =>
                      getSpellReferenceKey(ref) === getSpellReferenceKey(spell.name, spell.source),
                  )
                : choice.filter &&
                  spell.level === choice.filter.level &&
                  (!choice.filter.classes.length ||
                    choice.filter.classes.some((name) => isSpellOnClassList(spell, name))) &&
                  (!choice.filter.schools?.length ||
                    choice.filter.schools.includes(spell.school)) &&
                  (!choice.filter.ritual || spell.meta?.ritual) &&
                  (!choice.filter.spellAttack || hasAuthoredSpellAttack(spell)))
            )
              if (!fixed.has(getSpellNameKey(spell.name))) eligible.add(getSpellNameKey(spell.name))
          }
          return [...eligible]
        })
        // Distinct slots must be jointly satisfiable, not merely large enough one pool at a time.
        const slots = rule.schedule.choices.flatMap((choice, index) =>
          Array.from({ length: choice.count }, () => pools[index]),
        )
        const assigned = new Map<string, number>()
        const assign = (slot: number, visited: Set<string>): boolean => {
          for (const key of slots[slot]) {
            if (visited.has(key)) continue
            visited.add(key)
            const previous = assigned.get(key)
            if (previous === undefined || assign(previous, visited)) {
              assigned.set(key, slot)
              return true
            }
          }
          return false
        }
        return slots.every((_, index) => assign(index, new Set()))
      }
      const references =
        rule.kind === 'fixed-ability'
          ? [...rule.references, ...(rule.unlocks ?? []).map(({ reference }) => reference)]
          : [rule.fixedReference]
      if (
        !references.every((ref) => {
          const spell = index?.get(getSpellReferenceKey(ref))
          return usable(spell) && spell.level > 0
        })
      )
        return false
      if (rule.kind === 'fixed-ability') {
        const cantrip = rule.cantrip && index?.get(getSpellReferenceKey(rule.cantrip))
        return !rule.cantrip || (!!cantrip && usable(cantrip) && cantrip.level === 0)
      }
      const filter = rule.spellChoice.filter
      return [...(index?.values() ?? [])].some(
        (spell) =>
          usable(spell) &&
          spell.level === filter.level &&
          getSpellReferenceKey(spell.name, spell.source) !== rule.fixedReference &&
          (!filter.classes.length ||
            filter.classes.some((name) => isSpellOnClassList(spell, name))) &&
          (!filter.schools?.length || filter.schools.includes(spell.school)) &&
          (!filter.spellAttack || hasAuthoredSpellAttack(spell)),
      )
    })
  }
}
