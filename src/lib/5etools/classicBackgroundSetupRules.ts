import {
  getSpellReferenceKey,
  isSourceQualifiedSpellReference,
} from '@/lib/calculations/spellIdentity'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Feat5e, Spell5e } from '@/types/5etools'
import type { AdditionalSpellBlock } from '@/types/additionalSpells'
import type { FeatOptionSelections } from '@/types/character'
import { parseAdditionalSpellBlocks } from './additionalSpells'
import {
  isBackgroundVariantFeat,
  isGiantStrikeFeat,
  isRuneShaperFeat,
} from './classicBackgroundFeatRules'
import { getClassicSpellReprints } from './classicSpellReprints'
import { projectAlignmentFeatSpellReprint } from './coreFeatSpellRules'
import { projectFixedFeatSpellReprint } from './fixedFeatSpellRules'
import { projectIncreasedAbilityFeatSpellReprint } from './increasedAbilityFeatSpellRules'
import { splitInlineTagSegments } from './inlineTagSegments'
import { asArray, asObject } from './parsers/shared'
import { isStrixhavenInitiate, projectStrixhavenCantripReprints } from './strixhavenSpellRules'

const dsotdq = 'initiate of high sorcery|dsotdq'
const scion = 'scion of the outer planes|sato'
const rune = 'rune shaper|bgg'

function classicSetupFeatKey(name?: string, source?: string) {
  return `${normalizeOwnerIdentity(name)}|${normalizeOwnerIdentity(source)}`
}

function spellReferences(text: unknown) {
  if (typeof text !== 'string') return []
  return splitInlineTagSegments(text).flatMap(({ tag }) =>
    tag?.name === 'spell' ? [getSpellReferenceKey(tag.fields[0], tag.fields[1] || 'PHB')] : [],
  )
}

function samePool(left: readonly string[], right: readonly string[]) {
  return left.slice().sort().join('|') === right.slice().sort().join('|')
}

const choices = ['int', 'wis', 'cha'] as const
const lunarUsage =
  'You can cast each of the chosen 1st-level spells without a spell slot, and you must finish a long rest before you can cast them in this way again. You can also cast the spells using any spell slots you have.'

type GiantStrikeRule = Extract<ReturnType<typeof getClassicBackgroundSetupRule>, { kind: 'strike' }>
type SetupRule = NonNullable<ReturnType<typeof readClassicBackgroundSetupRule>>
type SpellSetupRule = Exclude<SetupRule, { kind: 'strike' }>
type SpellVariantRule = Exclude<SpellSetupRule, { kind: 'rune' }>
const revisedSpellSetupRule = Symbol('revised background feat spell rule')

export function getSelectedGiantStrike(rule: GiantStrikeRule, options?: FeatOptionSelections) {
  if (
    !options ||
    options.spellcastingAbility ||
    options.spells?.length ||
    Object.keys(options).some(
      (key) => !['featVariant', 'spellcastingAbility', 'spells'].includes(key),
    )
  )
    return undefined
  return rule.variants.find(({ name }) => name === options.featVariant)
}

export function getSelectedBackgroundSpellVariant(
  rule: SpellVariantRule,
  options?: FeatOptionSelections,
) {
  if (
    !options ||
    !rule.abilityOptions.some((ability) => ability === options.spellcastingAbility) ||
    Object.keys(options).some(
      (key) => !['featVariant', 'spellcastingAbility', 'spells'].includes(key),
    )
  )
    return undefined
  const spells = options.spells ?? []
  if (
    !spells.every(isSourceQualifiedSpellReference) ||
    new Set(spells.map((ref) => getSpellReferenceKey(ref))).size !== spells.length
  )
    return undefined
  if (rule.kind === 'plane')
    return !spells.length
      ? rule.variants.find((row) => row.name === options.featVariant)?.name
      : undefined
  const moon = rule.variants.find((row) => row.name === options.featVariant)
  if (!moon || options.spells === undefined) return undefined
  const limitedCount = spells.filter((ref) => moon.pool.includes(getSpellReferenceKey(ref))).length
  if (limitedCount > 2 || spells.length - limitedCount > 1) return undefined
  return moon.name
}

export function getClassicBackgroundSetupRule(feat: Feat5e): SetupRule | undefined {
  return (
    (feat as Feat5e & { [revisedSpellSetupRule]?: SpellSetupRule })[revisedSpellSetupRule] ??
    readClassicBackgroundSetupRule(feat)
  )
}

export function projectFeatSpellReprints(
  feats: Feat5e[],
  rawSpellsByKey: Readonly<Record<string, Spell5e>>,
): Feat5e[] {
  let reprints: ReturnType<typeof getClassicSpellReprints> | undefined
  const revised = (ref: string) => {
    reprints ??= getClassicSpellReprints(rawSpellsByKey)
    const reprint = reprints.byClassic.get(ref)
    return reprint && !reprint.classic.sourceIdentityConflict
      ? getSpellReferenceKey(reprint.revised)
      : ref
  }
  return feats.map((feat) => {
    if (isStrixhavenInitiate(feat.name, feat.source))
      return projectStrixhavenCantripReprints(feat, revised)
    if (
      !isBackgroundVariantFeat(feat.name, feat.source) &&
      !isRuneShaperFeat(feat.name, feat.source)
    )
      return projectIncreasedAbilityFeatSpellReprint(
        projectAlignmentFeatSpellReprint(projectFixedFeatSpellReprint(feat, revised), revised),
        revised,
      )
    const rule = readClassicBackgroundSetupRule(feat)
    if (!rule || rule.kind === 'strike') return feat
    if (rule.kind === 'rune') {
      return {
        ...feat,
        [revisedSpellSetupRule]: {
          ...rule,
          fixedReference: revised(rule.fixedReference),
          runes: rule.runes.map((row) => ({ ...row, reference: revised(row.reference) })),
        } satisfies SpellSetupRule,
      }
    }
    return {
      ...feat,
      [revisedSpellSetupRule]:
        rule.kind === 'moon'
          ? {
              ...rule,
              variants: rule.variants.map((row) => ({ ...row, pool: row.pool.map(revised) })),
            }
          : {
              ...rule,
              variants: rule.variants.map((row) => ({ ...row, reference: revised(row.reference) })),
            },
    }
  })
}

/** Exact source families that require a choice inside the already-owned feat. */
function readClassicBackgroundSetupRule(feat: Feat5e) {
  if (feat.sourceIdentityConflict || !Array.isArray(feat.entries)) return undefined
  const entries = feat.entries.map(asObject)
  const key = classicSetupFeatKey(feat.name, feat.source)
  try {
    if (isGiantStrikeFeat(feat.name, feat.source)) {
      const effects = entries.filter(
        (entry) =>
          entry.type === 'entries' &&
          typeof entry.name === 'string' &&
          /^[A-Za-z]+ Strike$/.test(entry.name),
      )
      if (effects.length !== 6 || new Set(effects.map(({ name }) => name)).size !== 6) return
      const dc = effects
        .flatMap((effect) => asArray(effect.entries))
        .find(
          (line) =>
            typeof line === 'string' &&
            line.startsWith('The saving throw DC for these effects equals '),
        )
      const usage = effects
        .flatMap((effect) => asArray(effect.entries))
        .find(
          (line) =>
            typeof line === 'string' &&
            line.startsWith('You can use this feat a number of times equal to '),
        )
      const trigger = feat.entries[0]
      if (typeof dc !== 'string' || typeof usage !== 'string' || typeof trigger !== 'string') return
      const versionNames = asArray(asObject(feat)._versions)
        .map(asObject)
        .flatMap((row) =>
          row.source === feat.source &&
          typeof row.name === 'string' &&
          row.name.startsWith(`${feat.name}; `)
            ? [`${row.name.slice(feat.name.length + 2)} Strike`]
            : [],
        )
      if (
        !trigger.includes(
          'Once per turn, when you hit a target with a melee weapon attack or a ranged weapon attack using a thrown weapon',
        ) ||
        !samePool(
          effects.map(({ name }) => String(name)),
          versionNames,
        )
      )
        return
      return {
        kind: 'strike' as const,
        label: 'Choose a giant strike',
        trigger,
        dc,
        usage,
        variants: effects.map(({ name, entries }) => ({
          name: String(name),
          entries: asArray(entries).filter((entry) => entry !== dc && entry !== usage),
        })),
      }
    }
    if (key !== dsotdq && key !== scion && key !== rune) return
    const blocks = parseAdditionalSpellBlocks(feat.additionalSpells as AdditionalSpellBlock[])
    if (key === rune) {
      const list = entries.find((entry) => entry.type === 'list')
      const parts = asArray(list?.items).map(asObject)
      const fixed = parts.find((part) => part.name === 'Comprehend Languages')
      const magic = parts.find((part) => part.name === 'Rune Magic')
      const prose = asArray(magic?.entries)
        .filter((entry): entry is string => typeof entry === 'string')
        .join(' ')
      const table = asArray(magic?.entries)
        .map(asObject)
        .find((entry) => entry.type === 'table')
      const runes = asArray(table?.rows)
        .map(asArray)
        .flatMap(([name, spell]) =>
          typeof name === 'string' && spellReferences(spell).length === 1
            ? [{ name, reference: spellReferences(spell)[0] }]
            : [],
        )
      const fixedReference = spellReferences(asArray(fixed?.entries)[0])[0]
      const authored = blocks.flatMap((block) =>
        block.grants.map(({ spellName }) => getSpellReferenceKey(spellName)),
      )
      if (
        !fixedReference ||
        blocks.length !== 1 ||
        !!blocks[0].choices.length ||
        blocks[0].grants.some(
          (grant) =>
            grant.source !== 'innate' ||
            grant.dailyUses !== 1 ||
            grant.level !== 0 ||
            grant.isCantrip,
        ) ||
        !prose.includes('half your proficiency bonus (rounded down)') ||
        !prose.includes('Whenever you finish a long rest, you can inscribe each rune') ||
        !prose.includes('wearing or carrying') ||
        !prose.includes('using any spell slots you have') ||
        !prose.includes('without expending a spell slot or using material components') ||
        runes.length !== 13 ||
        new Set(runes.map(({ name }) => name)).size !== 13 ||
        !samePool([fixedReference, ...runes.map(({ reference }) => reference)], authored)
      )
        return
      return { kind: 'rune' as const, fixedReference, runes, abilityOptions: choices }
    }
    const tables = entries.filter((entry) => entry.type === 'table')
    const table = tables.find((entry) =>
      key === dsotdq
        ? entry.caption === 'Lunar Spells'
        : asArray(entry.colLabels).join('|') === 'Plane|Damage Resistance|Cantrip',
    )
    const rows = asArray(table?.rows).map(asArray)
    if (
      rows.length !== blocks.length ||
      !blocks.every(
        (block) =>
          !block.ability &&
          !block.expanded?.length &&
          samePool(block.abilityOptions ?? [], choices),
      ) ||
      new Set(blocks.map(({ name }) => name)).size !== blocks.length
    )
      return
    if (key === dsotdq) {
      if (blocks.length !== 3 || !feat.entries.includes(lunarUsage)) return
      const moons = rows.flatMap(([name, cell]) => {
        const block = blocks.find((entry) => entry.name === name)
        if (typeof name !== 'string' || !block || block.choices.length !== 2 || block.grants.length)
          return []
        const cantrip = block.choices.find((choice) => choice.source === 'known')
        const limited = block.choices.find((choice) => choice.source === 'innate')
        const references = spellReferences(cell)
        return cantrip?.usage === 'direct' &&
          cantrip.level === 0 &&
          cantrip.count === 1 &&
          cantrip.filter?.level === 0 &&
          cantrip.filter.classes.map(normalizeOwnerIdentity).join() === 'wizard' &&
          limited?.usage === 'daily:1e' &&
          limited.level === 0 &&
          limited.count === 2 &&
          references.length === 4 &&
          new Set(references).size === 4 &&
          typeof cell === 'string' &&
          cell.startsWith('Choose two from ') &&
          samePool(limited.pool?.map((ref) => getSpellReferenceKey(ref)) ?? [], references)
          ? [{ name, pool: references }]
          : []
      })
      if (moons.length !== 3 || new Set(moons.map(({ name }) => name)).size !== 3) return
      return {
        kind: 'moon' as const,
        label: 'Choose a moon',
        variants: moons,
        abilityOptions: choices,
      }
    }
    if (
      blocks.length !== 5 ||
      !feat.entries.some(
        (entry) =>
          typeof entry === 'string' &&
          entry.includes('You can cast this cantrip without material components'),
      )
    )
      return
    const planes = rows.flatMap(([name, resistance, cell]) => {
      const block = blocks.find((entry) => entry.name === name)
      const [grant] = block?.grants ?? []
      const [reference, ...other] = spellReferences(cell)
      return typeof name === 'string' &&
        typeof resistance === 'string' &&
        reference &&
        !other.length &&
        block?.grants.length === 1 &&
        !block.choices.length &&
        grant.source === 'known' &&
        grant.level === 0 &&
        grant.isCantrip &&
        grant.dailyUses === undefined &&
        reference === getSpellReferenceKey(grant.spellName)
        ? [{ name, reference, resistance: normalizeOwnerIdentity(resistance) }]
        : []
    })
    const resistanceRows = asArray(feat.resist)
    const resistancePool = asArray(asObject(asObject(resistanceRows[0]).choose).from)
    if (
      planes.length !== 5 ||
      new Set(planes.map(({ name }) => name)).size !== 5 ||
      resistanceRows.length !== 1 ||
      !samePool(
        planes.map(({ resistance }) => resistance),
        resistancePool.filter((value): value is string => typeof value === 'string'),
      )
    )
      return
    return {
      kind: 'plane' as const,
      label: 'Choose a plane',
      variants: planes,
      abilityOptions: choices,
    }
  } catch {
    return undefined
  }
}
