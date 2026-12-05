import {
  getAstralDrifterSpellRule,
  isClassicMagicInitiate,
} from '@/lib/5etools/astralDrifterSpellRules'
import { isAstralDrifterBackground } from '@/lib/5etools/classicBackgroundFeatRules'
import type { EntityLookupSet } from '@/lib/5etools/entityResolvers'
import { resolveSpellReference } from '@/lib/5etools/spellResolvers'
import { getSpellNameKey, getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Feat5e, Spell5e } from '@/types/5etools'
import type { Character, FeatOptionSelections, SpellProfile } from '@/types/character'
import {
  isAstralDrifterFeatGrant,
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

export function isAstralDrifterSpellTarget(character: Character, target: FeatOptionTarget) {
  return (
    character.originSystem === '2014' &&
    isAstralDrifterBackground(character.background, character.backgroundSource) &&
    !!target.fixedGrant &&
    isClassicMagicInitiate(target.name, target.source) &&
    normalizeOwnerIdentity(target.grantVariant) === 'cleric'
  )
}

export function isAstralDrifterSpellOption(character: Character, spell: Spell5e) {
  return (
    !spell.sourceIdentityConflict &&
    hasCurrentClassSpellListRoute(
      character,
      { name: 'Cleric', source: 'PHB', levels: 1 },
      spell,
      {},
      { directOnly: true, allowOptional: false },
    )
  )
}

const getSpellPicks = (
  character: Character,
  rule: NonNullable<ReturnType<typeof getAstralDrifterSpellRule>>,
  options: FeatOptionSelections | undefined,
  spellsByKey: Readonly<Record<string, Spell5e>>,
) => {
  if (
    options?.spellcastingClass !== rule.className ||
    Object.keys(options).some((key) => key !== 'spellcastingClass' && key !== 'spells')
  )
    return
  const picks = options.spells ?? []
  if (new Set(picks.map((ref) => getSpellReferenceKey(ref))).size !== picks.length) return
  const cantrips: string[] = []
  const limited: string[] = []
  for (const ref of picks) {
    const spell = resolveSpellReference(ref, spellsByKey)
    if (!spell || !isAstralDrifterSpellOption(character, spell)) continue
    if (spell.level === rule.cantrips.filter?.level) cantrips.push(ref)
    if (spell.level === rule.limited.filter?.level) limited.push(ref)
  }
  if (cantrips.length > rule.cantrips.count || limited.length > rule.limited.count) return
  return {
    cantrips,
    limited,
    complete: cantrips.length === rule.cantrips.count && limited.length === rule.limited.count,
  }
}

export function validateAstralDrifterSpellSetup(
  character: Character,
  feat: Feat5e | undefined,
  selections: FeatOptionSelections,
  spellsByKey: Readonly<Record<string, Spell5e>> = {},
  previous?: FeatOptionSelections,
) {
  const rule = feat && getAstralDrifterSpellRule(feat)
  if (!rule) return false
  const picks = getSpellPicks(character, rule, selections, spellsByKey)
  if (!picks || picks.cantrips.length + picks.limited.length !== selections.spells?.length)
    return false
  return (
    picks.complete ||
    (previous?.spellcastingClass === rule.className &&
      (previous.spells?.length ?? 0) > selections.spells.length &&
      selections.spells.every((spell) => previous.spells?.includes(spell)))
  )
}

export interface AstralDrifterCasting {
  profile: SpellProfile
  source: string
  limitedSpell?: { reference: string; note: string }
}

/** Move the current feat's casting into its own read-only view without changing the saved setup. */
export function projectAstralDrifterSpells(
  character: Character,
  feats: readonly Feat5e[],
  lookups: EntityLookupSet,
) {
  let casting: AstralDrifterCasting | undefined
  for (const [name, tags] of Object.entries(character.provenance.feats)) {
    for (const tag of tags) {
      if (!isAstralDrifterFeatGrant(character, name, tag)) continue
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
      const rule = feat && getAstralDrifterSpellRule(feat)
      const picks =
        rule &&
        getSpellPicks(character, rule, { ...options, spells: owned }, lookups.spellsByKey ?? {})
      if (feat && rule && picks && (picks.cantrips.length || picks.limited.length)) {
        const [reference] = picks.limited
        casting = {
          source: feat.source,
          profile: {
            id: 'feat:magic initiate|phb|cleric|astral drifter|aag',
            type: 'special',
            label: `${feat.name} (${rule.cantrips.filter?.classes[0]})`,
            castingAbility: rule.ability,
            cantrips: picks.cantrips,
            spellsKnown: picks.limited,
            preparedSpells: [],
            fixedSpells: [...picks.cantrips, ...picks.limited],
          },
          limitedSpell: reference
            ? {
                reference,
                note: `Cast at level ${rule.limited.filter?.level} once per long rest through the feat, without expending a spell slot.`,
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
