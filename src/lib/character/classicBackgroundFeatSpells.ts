import {
  getAstralDrifterSpellRule,
  isClassicMagicInitiate,
} from '@/lib/5etools/astralDrifterSpellRules'
import {
  getStrixhavenStudentCollege,
  isAstralDrifterBackground,
} from '@/lib/5etools/classicBackgroundFeatRules'
import type { EntityLookupSet } from '@/lib/5etools/entityResolvers'
import { resolveSpellReference } from '@/lib/5etools/spellResolvers'
import { getStrixhavenSpellRule, isStrixhavenInitiate } from '@/lib/5etools/strixhavenSpellRules'
import { getSpellNameKey, getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Feat5e, Spell5e } from '@/types/5etools'
import type { Character, FeatOptionSelections, SpellProfile } from '@/types/character'
import {
  isClassicBackgroundSpellFeatGrant,
  resolveCurrentClassicBackgroundFeat,
} from './classicBackgroundFeatAuthority'
import { hasCurrentClassSpellListRoute } from './classSpellAuthority'
import {
  type FeatOptionTarget,
  getFeatOptionSourceTag,
  isSameFeatOptionSource,
} from './commands/featCommandIdentity'
import { applyCharacterCommandResult } from './commands/featCommandSupport'
import { getSavedFeatOptions, retractFeatOptionsCommand } from './commands/featCommands'
import { isOnExactFeatSpellPool } from './featSpellChoices'

export function isClassicBackgroundSpellTarget(character: Character, target: FeatOptionTarget) {
  if (character.originSystem !== '2014' || !target.fixedGrant) return false
  const variant = normalizeOwnerIdentity(target.grantVariant)
  return (
    (variant === 'cleric' &&
      isClassicMagicInitiate(target.name, target.source) &&
      isAstralDrifterBackground(character.background, character.backgroundSource)) ||
    (!!variant &&
      isStrixhavenInitiate(target.name, target.source) &&
      getStrixhavenStudentCollege(character.background, character.backgroundSource) === variant)
  )
}

export function isClassicBackgroundSpellOption(
  character: Character,
  spell: Spell5e,
  classes: string,
) {
  return (
    !spell.sourceIdentityConflict &&
    classes
      .split(';')
      .some((name) =>
        hasCurrentClassSpellListRoute(
          character,
          { name, source: 'PHB', levels: 1 },
          spell,
          {},
          { directOnly: true, allowOptional: false },
        ),
      )
  )
}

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
  limitedSpell?: { reference: string; note: string; allowsSpellSlots: boolean }
}

/** Move the current feat's casting into its own read-only view without changing the saved setup. */
export function projectClassicBackgroundFeatSpells(
  character: Character,
  feats: readonly Feat5e[],
  lookups: EntityLookupSet,
) {
  let casting: ClassicBackgroundFeatCasting | undefined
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
      if (!options) continue
      const sourceTag = getFeatOptionSourceTag(target)
      const owned = options.spells?.filter((ref) =>
        character.provenance.spells[getSpellNameKey(ref)]?.some(
          (row) =>
            row.grantType === 'choice' &&
            isSameFeatOptionSource(row, sourceTag) &&
            getSpellReferenceKey(ref) ===
              getSpellReferenceKey(getSpellNameKey(ref), row.grantSource),
        ),
      )
      const feat = resolveCurrentClassicBackgroundFeat(character, name, tag, feats, lookups)
      const rule = feat && getSpellRule(feat, tag.grantVariant)
      const picks =
        rule &&
        getSpellPicks(character, rule, { ...options, spells: owned }, lookups.spellsByKey ?? {})
      if (feat && rule && picks && (picks.cantrips.length || picks.limited.length)) {
        const [reference] = picks.limited
        casting = {
          source: feat.source,
          profile: {
            id: `feat:${[name, tag.grantSource, tag.grantVariant, tag.sourceName, tag.sourceRef].map(normalizeOwnerIdentity).join('|')}`,
            type: 'special',
            label: `${feat.name} (${rule.variantLabel})`,
            castingAbility: picks.ability,
            cantrips: picks.cantrips,
            spellsKnown: picks.limited,
            preparedSpells: [],
            fixedSpells: [...picks.cantrips, ...picks.limited],
          },
          limitedSpell: reference
            ? {
                reference,
                allowsSpellSlots: rule.slotCasting,
                note: `Cast at level ${rule.limited.filter?.level} once per long rest through the feat, without expending a spell slot.${
                  rule.slotCasting ? ' You can also cast it using any spell slots you have.' : ''
                }`,
              }
            : undefined,
        }
      }
      character = applyCharacterCommandResult(
        character,
        retractFeatOptionsCommand(character, character.provenance, target, options),
      )
    }
  }
  return { character, casting }
}
