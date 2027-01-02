import {
  getAstralDrifterSpellRule,
  isClassicMagicInitiate,
} from '@/lib/5etools/astralDrifterSpellRules'
import {
  isAstralDrifterBackground,
  isClassicBackgroundSetupOwner,
  isGiantStrikeFeat,
  isRuneShaperFeat,
  isStrixhavenBackgroundFeatOwner,
} from '@/lib/5etools/classicBackgroundFeatRules'
import {
  getClassicBackgroundSetupRule,
  getSelectedBackgroundSpellVariant,
  getSelectedGiantStrike,
} from '@/lib/5etools/classicBackgroundSetupRules'
import type { EntityLookupSet } from '@/lib/5etools/entityResolvers'
import {
  getInheritedFeatSpellRule,
  isInheritedFeatSpellPrinting,
} from '@/lib/5etools/inheritedFeatSpellRules'
import { resolveSpellReference } from '@/lib/5etools/spellResolvers'
import { getStrixhavenSpellRule, isStrixhavenInitiate } from '@/lib/5etools/strixhavenSpellRules'
import { normalizeAbilityName } from '@/lib/calculations/abilityScores'
import { getProficiencyBonus } from '@/lib/calculations/gameRules'
import { checkAllPrerequisites } from '@/lib/calculations/prerequisiteRules'
import { getSpellNameKey, getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { getTotalCharacterLevel } from '@/lib/characterUtils'
import { SELECTED_FEAT_ABILITY_BONUS } from '@/lib/featGrants'
import { addAbilityBonus } from '@/lib/provenance/ledger'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Feat5e, Spell5e } from '@/types/5etools'
import type { Character, FeatOptionSelections, SpellProfile } from '@/types/character'
import type { CharacterEffect } from '@/types/effects'
import {
  isClassicBackgroundSpellFeatGrant,
  resolveCurrentClassicBackgroundFeat,
} from './classicBackgroundFeatAuthority'
import { isBackgroundFeatSpellListOption as isClassicBackgroundSpellOption } from './classSpellAuthority'
import {
  type FeatOptionTarget,
  getFeatOptionGrantName,
  getFeatOptionOwnerKey,
  getFeatOptionSourceTag,
  getFeatSelectionKey,
  isSameFeatOptionSource,
} from './commands/featCommandIdentity'
import { applyCharacterCommandResult } from './commands/featCommandSupport'
import { getSavedFeatOptions, retractFeatOptionsCommand } from './commands/featCommands'
import { getFeatPrerequisiteEvidence } from './featPrerequisiteEvidence'
import { getFeatSetupOwners } from './featSetupOwners'
import { isOnExactFeatSpellPool } from './featSpellChoices'
import { getEnvoySpells, getInheritedSpellAbility, resolveAdeptSpell } from './inheritedFeatCasting'

export function isClassicBackgroundSpellTarget(character: Character, target: FeatOptionTarget) {
  if (!target.fixedGrant) return false
  const variant = normalizeOwnerIdentity(target.grantVariant)
  return (
    (!variant &&
      isClassicBackgroundSetupOwner(
        target.name,
        target.source,
        character.background,
        character.backgroundSource,
      )) ||
    (character.originSystem === '2014' &&
      variant === 'cleric' &&
      isClassicMagicInitiate(target.name, target.source) &&
      isAstralDrifterBackground(character.background, character.backgroundSource)) ||
    isStrixhavenBackgroundFeatOwner(
      target.name,
      target.source,
      character.background,
      character.backgroundSource,
      variant,
    )
  )
}

export function isSelectedRuneShaper(target: FeatOptionTarget) {
  return (
    !target.fixedGrant &&
    target.grantVariant === undefined &&
    !!getFeatOptionOwnerKey(target) &&
    isRuneShaperFeat(target.name, target.source)
  )
}

export function isAuthoredFeatSpellSetupTarget(character: Character, target: FeatOptionTarget) {
  return (
    isClassicBackgroundSpellTarget(character, target) ||
    isSelectedRuneShaper(target) ||
    isSelectedInheritedSpellFeat(target)
  )
}

export function isSelectedInheritedSpellFeat(target: FeatOptionTarget) {
  return (
    !!target.selectionKind &&
    !!getFeatOptionOwnerKey(target) &&
    isInheritedFeatSpellPrinting(target.name, target.source)
  )
}

export function meetsRuneShaperPrerequisite(
  character: Character,
  feat: Feat5e,
  lookups?: EntityLookupSet,
  catalogs = lookups?.classChoiceFeatureCatalogs,
) {
  return checkAllPrerequisites(feat, {
    progression: character.classProgression,
    ...getFeatPrerequisiteEvidence(character, catalogs, [feat], { originLookups: lookups }),
  }).met
}

export const getClassicRuneCount = (character: Character) =>
  Math.floor(getProficiencyBonus(getTotalCharacterLevel(character)) / 2)

function getAdditionalClassicSetup(
  character: Character,
  feat: Feat5e,
  options: FeatOptionSelections,
  spellsByKey: Readonly<Record<string, Spell5e>>,
) {
  const rule = getClassicBackgroundSetupRule(feat)
  const empty = { cantrips: [] as string[], limited: [] as string[], conditional: [] as string[] }
  if (rule?.kind === 'strike') {
    const strike = getSelectedGiantStrike(rule, options)
    return strike && { kind: rule.kind, strike, ...empty, complete: true, details: rule }
  }
  if (
    !rule ||
    Object.keys(options).some(
      (name) => !['featVariant', 'spellcastingAbility', 'spells'].includes(name),
    )
  )
    return
  const spells = options.spells ?? []
  if (new Set(spells.map((ref) => getSpellReferenceKey(ref))).size !== spells.length) return
  const fromPool = (ref: string, level: number, pool: string[]) => {
    const spell = resolveSpellReference(ref, spellsByKey)
    return !!spell && spell.level === level && isOnExactFeatSpellPool(spell, pool)
  }
  const materialize = (ref: string, level: number) => {
    const spell = resolveSpellReference(ref, spellsByKey)
    return spell && spell.level === level && isOnExactFeatSpellPool(spell, [ref])
      ? [`${spell.name}|${spell.source}`]
      : []
  }
  const ability = rule.abilityOptions.find((value) => value === options.spellcastingAbility)
  if (!ability) return
  const variant =
    rule.kind === 'rune' ? undefined : getSelectedBackgroundSpellVariant(rule, options)
  if (rule.kind === 'plane') {
    const plane = rule.variants.find(({ name }) => name === variant)
    if (!plane || spells.length) return
    const cantrips = materialize(plane.reference, 0)
    return { kind: rule.kind, plane, ability, ...empty, cantrips, complete: !!cantrips.length }
  }
  if (rule.kind === 'rune') {
    if (options.featVariant !== undefined) return
    const pool = rule.runes.map(({ reference }) => reference)
    const conditional = spells.filter((ref) => fromPool(ref, 1, pool))
    const count = getClassicRuneCount(character)
    const limited = materialize(rule.fixedReference, 1)
    return {
      kind: rule.kind,
      ability,
      ...empty,
      limited,
      conditional: conditional.slice(0, count),
      runeNames: Object.fromEntries(rule.runes.map(({ name, reference }) => [reference, name])),
      complete: spells.length === count && conditional.length === count && !!limited.length,
    }
  }
  const moon = rule.variants.find(({ name }) => name === variant)
  if (!moon) return
  const cantrips = spells.filter((ref) => {
    const spell = resolveSpellReference(ref, spellsByKey)
    return spell?.level === 0 && isClassicBackgroundSpellOption(character, spell, 'Wizard')
  })
  const limited = spells.filter((ref) => fromPool(ref, 1, moon.pool))
  if (cantrips.length > 1 || limited.length > 2) return
  return {
    kind: rule.kind,
    moon,
    ability,
    ...empty,
    cantrips,
    limited,
    complete: spells.length === 3 && cantrips.length === 1 && limited.length === 2,
  }
}

export { isClassicBackgroundSpellOption }

function getSpellRule(feat: Feat5e, variant?: string) {
  if (isStrixhavenInitiate(feat.name, feat.source)) {
    const rule = getStrixhavenSpellRule(feat, variant)
    return (
      rule && {
        ...rule,
        castAs: (options: FeatOptionSelections) =>
          rule.abilityOptions.find((ability) => ability === options.spellcastingAbility),
        abilityKey: 'spellcastingAbility',
        matchesCantrip: (spell: Spell5e) => isOnExactFeatSpellPool(spell, rule.cantrips.pool),
        cantripClasses: undefined,
      }
    )
  }
  const rule = getAstralDrifterSpellRule(feat)
  return (
    rule && {
      ...rule,
      variantLabel: rule.cantrips.filter?.classes[0],
      slotCasting: false,
      castAs: (options: FeatOptionSelections) =>
        options.spellcastingClass === rule.className ? rule.ability : undefined,
      abilityKey: 'spellcastingClass',
      matchesCantrip: undefined,
      cantripClasses: rule.cantrips.filter?.classes.join(';'),
    }
  )
}

const getSpellPicks = (
  character: Character,
  rule: NonNullable<ReturnType<typeof getSpellRule>>,
  options: FeatOptionSelections | undefined,
  spellsByKey: Readonly<Record<string, Spell5e>>,
) => {
  if (!options || Object.keys(options).some((key) => key !== rule.abilityKey && key !== 'spells'))
    return
  const ability = rule.castAs(options)
  if (!ability) return
  const picks = options.spells ?? []
  if (new Set(picks.map((ref) => getSpellReferenceKey(ref))).size !== picks.length) return
  const cantrips: string[] = []
  const limited: string[] = []
  for (const ref of picks) {
    const spell = resolveSpellReference(ref, spellsByKey)
    if (!spell) continue
    if (
      spell.level === 0 &&
      (rule.matchesCantrip?.(spell) ||
        (rule.cantripClasses &&
          isClassicBackgroundSpellOption(character, spell, rule.cantripClasses)))
    )
      cantrips.push(ref)
    if (
      spell.level === rule.limited.filter?.level &&
      isClassicBackgroundSpellOption(character, spell, rule.limited.filter.classes.join(';'))
    )
      limited.push(ref)
  }
  if (cantrips.length > rule.cantrips.count || limited.length > rule.limited.count) return
  return {
    ability,
    cantrips,
    limited,
    complete: cantrips.length === rule.cantrips.count && limited.length === rule.limited.count,
  }
}

export function validateClassicBackgroundSpellSetup(
  character: Character,
  feat: Feat5e | undefined,
  selections: FeatOptionSelections,
  spellsByKey: Readonly<Record<string, Spell5e>> = {},
  previous?: FeatOptionSelections,
  variant?: string,
) {
  if (feat && getClassicBackgroundSetupRule(feat)) {
    const setup = getAdditionalClassicSetup(character, feat, selections, spellsByKey)
    if (!setup || setup.complete) return !!setup?.complete
    const retained =
      setup.kind === 'moon'
        ? setup.cantrips.length + setup.limited.length
        : setup.kind === 'rune'
          ? setup.conditional.length
          : -1
    const remaining = selections.spells ?? []
    return (
      !!previous &&
      retained === remaining.length &&
      previous.featVariant === selections.featVariant &&
      previous.spellcastingAbility === selections.spellcastingAbility &&
      (previous.spells?.length ?? 0) > remaining.length &&
      remaining.every((spell) => previous.spells?.includes(spell))
    )
  }
  const rule = feat && getSpellRule(feat, variant)
  if (!rule) return false
  const picks = getSpellPicks(character, rule, selections, spellsByKey)
  if (!picks || picks.cantrips.length + picks.limited.length !== selections.spells?.length)
    return false
  return (
    picks.complete ||
    (previous &&
      rule.castAs(previous) === picks.ability &&
      (previous.spells?.length ?? 0) > selections.spells.length &&
      selections.spells.every((spell) => previous.spells?.includes(spell)))
  )
}

export interface ClassicBackgroundFeatCasting {
  profile: SpellProfile
  source: string
  spellUses: Array<{
    reference: string
    note: string
    allowsSpellSlots: boolean
    ritualOnly?: true
    conditional?: true
    ignoresMaterial?: true
    castOnly?: true
    castingTime?: string
    sharedResource?: {
      key: string
      maximum: number | 'pb'
      restType: 'short' | 'long'
      label: string
    }
  }>
}

function limitedSpell(
  reference: string,
  slots: boolean,
  level = 1,
  freeCastIgnoresMaterial = false,
) {
  return {
    reference,
    allowsSpellSlots: slots,
    note: `Cast at level ${level} once per long rest through the feat, without expending a spell slot${
      freeCastIgnoresMaterial ? ' or using material components' : ''
    }.${
      slots
        ? level === 1
          ? ' You can also cast it using any spell slots you have.'
          : ' You can also cast it using an appropriate spell slot.'
        : ''
    }`,
  }
}

interface ClassicGiantStrike {
  id: string
  name: string
  feat: string
  source: string
  entries: unknown[]
}

function getOwnedFeatSpells(
  character: Character,
  target: FeatOptionTarget,
  options: FeatOptionSelections,
) {
  const sourceTag = getFeatOptionSourceTag(target)
  return options.spells?.filter((reference) => {
    const name = getSpellNameKey(reference)
    const key = getSpellReferenceKey(reference)
    return character.provenance.spells[name]?.some(
      (row) =>
        row.grantType === 'choice' &&
        isSameFeatOptionSource(row, sourceTag) &&
        key === getSpellReferenceKey(name, row.grantSource),
    )
  })
}

function getSpecialFeatCasting(
  id: string,
  feat: Feat5e,
  setup: Exclude<NonNullable<ReturnType<typeof getAdditionalClassicSetup>>, { kind: 'strike' }>,
): ClassicBackgroundFeatCasting | undefined {
  if (!setup.cantrips.length && !setup.limited.length && !setup.conditional.length) return
  const label =
    setup.kind === 'plane' ? setup.plane.name : setup.kind === 'moon' ? setup.moon.name : undefined
  const spellUses: ClassicBackgroundFeatCasting['spellUses'] = setup.limited.map((reference) =>
    limitedSpell(reference, true),
  )
  if (setup.kind === 'plane') {
    spellUses.push(
      ...setup.cantrips.map((reference) => ({
        reference,
        allowsSpellSlots: false,
        ignoresMaterial: true as const,
        note: 'Cast through the feat without material components.',
      })),
    )
  } else if (setup.kind === 'rune') {
    spellUses.push(
      ...setup.conditional.map((reference) => ({
        reference,
        allowsSpellSlots: true,
        conditional: true as const,
        note: `Inscribe the ${setup.runeNames[getSpellReferenceKey(reference)]} rune on a nonmagical object after a long rest. While wearing or carrying that object, cast with spell slots or invoke it once per long rest without a spell slot or material components. The inscription fades at the next long rest.`,
      })),
    )
  }
  return {
    source: feat.source,
    profile: {
      id,
      type: 'special',
      label: label ? `${feat.name} (${label})` : feat.name,
      castingAbility: setup.ability,
      cantrips: setup.cantrips,
      spellsKnown: setup.limited,
      preparedSpells: [],
      fixedSpells: [...setup.cantrips, ...setup.limited],
    },
    spellUses,
  }
}

/** Project each current feat's casting without changing the saved setup. */
export function projectClassicBackgroundFeatSpells(
  character: Character,
  feats: readonly Feat5e[],
  lookups: EntityLookupSet,
  rawSpellsByKey?: Readonly<Record<string, Spell5e>>,
) {
  const castings: ClassicBackgroundFeatCasting[] = []
  const activeInheritedFeatKeys = new Set<string>()
  let runeShaperProjected = false
  const effects: CharacterEffect[] = []
  let giantStrike: ClassicGiantStrike | undefined
  let planarInfusion: { name: string; feat: string; source: string; resistance: string } | undefined
  for (const [name, tags] of Object.entries(character.provenance.feats)) {
    for (const tag of tags) {
      if (!isClassicBackgroundSpellFeatGrant(character, name, tag)) continue
      const target = {
        name,
        source: tag.grantSource,
        fixedGrant: true,
        grantVariant: tag.grantVariant,
      }
      const options = getSavedFeatOptions(character, character.provenance, target)
      const runeShaper = isRuneShaperFeat(name, tag.grantSource)
      if (!options && !runeShaper) continue
      const feat = resolveCurrentClassicBackgroundFeat(character, name, tag, feats, lookups)
      if (feat && runeShaper) runeShaperProjected = true
      if (!options) continue
      const owned = isGiantStrikeFeat(name, tag.grantSource)
        ? undefined
        : getOwnedFeatSpells(character, target, options)
      const id = `feat:${[name, tag.grantSource, tag.grantVariant, tag.sourceName, tag.sourceRef].map(normalizeOwnerIdentity).join('|')}`
      const special =
        feat &&
        getAdditionalClassicSetup(
          character,
          feat,
          { ...options, ...(owned && { spells: owned }) },
          lookups.spellsByKey ?? {},
        )
      if (feat && special?.kind === 'strike') {
        const { strike, details } = special
        giantStrike = {
          id,
          name: strike.name,
          feat: feat.name,
          source: feat.source,
          entries: [
            details.trigger.slice(details.trigger.indexOf('Once per turn')),
            ...strike.entries,
            details.dc,
            details.usage,
          ],
        }
      } else if (feat && special && special.kind !== 'strike') {
        if (special.kind === 'plane') {
          planarInfusion = {
            name: special.plane.name,
            feat: feat.name,
            source: feat.source,
            resistance: special.plane.resistance,
          }
          effects.push({
            id,
            label: special.plane.name,
            source: { kind: 'feat', name: feat.name, source: feat.source },
            target: { kind: 'damage-resistance', damageType: special.plane.resistance },
            operation: { kind: 'grant' },
          })
        }
        const casting = getSpecialFeatCasting(id, feat, special)
        if (casting) castings.push(casting)
      }
      const rule = feat && getSpellRule(feat, tag.grantVariant)
      const picks =
        rule &&
        getSpellPicks(character, rule, { ...options, spells: owned }, lookups.spellsByKey ?? {})
      if (feat && rule && picks && (picks.cantrips.length || picks.limited.length)) {
        castings.push({
          source: feat.source,
          profile: {
            id,
            type: 'special',
            label: `${feat.name} (${rule.variantLabel})`,
            castingAbility: picks.ability,
            cantrips: picks.cantrips,
            spellsKnown: picks.limited,
            preparedSpells: [],
            fixedSpells: [...picks.cantrips, ...picks.limited],
          },
          spellUses: picks.limited.map((reference) => limitedSpell(reference, rule.slotCasting)),
        })
      }
      character = applyCharacterCommandResult(
        character,
        retractFeatOptionsCommand(character, character.provenance, target, options),
      )
    }
  }
  const selectedFeatCatalog = feats.filter(
    ({ name, source }) =>
      isRuneShaperFeat(name, source) || isInheritedFeatSpellPrinting(name, source),
  )
  const abilityBonuses = character.provenance.abilityBonuses.filter(
    ({ sourceTag }) =>
      sourceTag.sourceType !== 'feat' ||
      !isInheritedFeatSpellPrinting(getFeatOptionGrantName(sourceTag), sourceTag.sourceRef),
  )
  if (abilityBonuses.length !== character.provenance.abilityBonuses.length)
    character = { ...character, provenance: { ...character.provenance, abilityBonuses } }
  for (const { target, data, options } of getFeatSetupOwners(character, selectedFeatCatalog)) {
    if (isSelectedInheritedSpellFeat(target)) {
      const rule = data && getInheritedFeatSpellRule(data)
      const ability =
        data && rule && getInheritedSpellAbility(character, data, rule, target, feats, lookups)
      const selected = rule?.kind === 'adept' && resolveAdeptSpell(rule, options, lookups)
      const ownsSpell = options && getOwnedFeatSpells(character, target, options)?.length === 1
      if (options) {
        character = applyCharacterCommandResult(
          character,
          retractFeatOptionsCommand(character, character.provenance, target, options),
        )
      }
      if (data && rule && ability) {
        activeInheritedFeatKeys.add(getFeatSelectionKey(target))
        const score =
          rule.kind === 'envoy' &&
          options?.abilityScore &&
          rule.scores.includes(options.abilityScore) &&
          normalizeAbilityName(options.abilityScore)
        if (score) {
          character = {
            ...character,
            provenance: addAbilityBonus(character.provenance, {
              ability: score,
              value: SELECTED_FEAT_ABILITY_BONUS,
              sourceTag: getFeatOptionSourceTag(target),
            }),
          }
        }
        const spells =
          rule.kind === 'envoy'
            ? getEnvoySpells(character, rule, lookups, rawSpellsByKey)
            : selected && ownsSpell
              ? [{ spell: selected, freeCastIgnoresMaterial: false }]
              : []
        if (spells.length) {
          const spellUses = spells.map(({ spell, freeCastIgnoresMaterial }) =>
            limitedSpell(
              `${spell.name}|${spell.source}`,
              true,
              spell.level,
              freeCastIgnoresMaterial,
            ),
          )
          const known = spellUses.map(({ reference }) => reference)
          castings.push({
            source: data.source,
            profile: {
              id: `feat:${getFeatSelectionKey(target)}:${getFeatOptionOwnerKey(target)}`,
              type: 'special',
              label: data.name,
              castingAbility: ability,
              cantrips: [],
              spellsKnown: known,
              preparedSpells: [],
              fixedSpells: known,
            },
            spellUses,
          })
        }
      }
      continue
    }
    if (!options || !isSelectedRuneShaper(target)) continue
    if (
      data &&
      !runeShaperProjected &&
      (character.originSystem === '2024' || meetsRuneShaperPrerequisite(character, data, lookups))
    ) {
      const setup = getAdditionalClassicSetup(
        character,
        data,
        { ...options, spells: getOwnedFeatSpells(character, target, options) },
        lookups.spellsByKey ?? {},
      )
      if (setup?.kind === 'rune') {
        const id = `feat:${getFeatSelectionKey(target)}:${getFeatOptionOwnerKey(target)}`
        const casting = getSpecialFeatCasting(id, data, setup)
        if (casting) {
          castings.push(casting)
          runeShaperProjected = true
        }
      }
    }
    character = applyCharacterCommandResult(
      character,
      retractFeatOptionsCommand(character, character.provenance, target, options),
    )
  }
  return { character, castings, effects, giantStrike, planarInfusion, activeInheritedFeatKeys }
}
