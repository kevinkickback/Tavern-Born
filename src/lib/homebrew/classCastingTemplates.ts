import { getClassSpellProfilePolicy } from '@/lib/5etools/classCastingRules'
import {
  getClassCastingLevelAccess,
  getCurrentClassCastingProducer,
} from '@/lib/5etools/classCastingSource'
import {
  getCasterLevelContribution,
  getSpellSlotsFromClassData,
} from '@/lib/calculations/spellSlots'
import { buildClassChoiceFeatureCatalogs } from '@/lib/character/classChoiceFeatureCatalogs'
import { getSourceCompatibility } from '@/lib/sourceCompatibility'
import type { GameData } from '@/types/5etools'
import type { HomebrewClassCasting } from '@/types/classCasting'

const levels = Array.from({ length: 20 }, (_, index) => String(index + 1))
const ranks = Array.from({ length: 9 }, (_, index) => index + 1)
const zeros = () => levels.map(() => 0)
const abilities = ['int', 'wis', 'cha', 'str', 'dex', 'con'] as const
const progressions = ['full', '1/2', '1/3', 'artificer', 'pact'] as const

export function getClassCastingTemplates(catalog: GameData | undefined, edition: '2014' | '2024') {
  if (!catalog) return []
  const castingCatalog = buildClassChoiceFeatureCatalogs(catalog)
  return catalog.classes.flatMap((cls) => {
    const { name, source } = cls
    const book = catalog.sources.find(
      (row) => row.abbreviation.toUpperCase() === source.toUpperCase(),
    )
    if (
      cls.installedHomebrew ||
      cls.sourceIdentityConflict ||
      !getSourceCompatibility(book ?? source, edition).compatible
    )
      return []
    const { owner, rule, mode } = getClassSpellProfilePolicy(
      { name, source, levels: 1 },
      catalog.classCastingSources,
    )
    if (!rule || mode === 'none') return []
    const { target, level } = rule.declaration
    const current = getCurrentClassCastingProducer(castingCatalog, owner, target, level)
    const progression = progressions.find((value) => value === current?.effective.casterProgression)
    const ability = abilities.find((value) => value === current?.effective.spellcastingAbility)
    if (!current || !progression || !ability) return []
    const slots = levels.map((value) => {
      const classLevel = Number(value)
      if (classLevel < level) return ranks.map(() => 0)
      const own = getSpellSlotsFromClassData(current.effective, classLevel)
      const fallback =
        own === null
          ? getClassCastingLevelAccess(castingCatalog, owner, target, level, classLevel)?.provider
          : undefined
      const data =
        own ??
        (fallback &&
          getSpellSlotsFromClassData(fallback, getCasterLevelContribution(progression, classLevel)))
      return ranks.map((rank) => data?.[rank]?.max ?? 0)
    })
    const totals = (domain: 'class-cantrip' | 'class-known' | 'class-spellbook') =>
      levels.map((value) =>
        (rule.domains[domain] ?? []).reduce(
          (total, gain) => total + (gain.level <= Number(value) ? gain.count : 0),
          0,
        ),
      )
    const capacity = rule.preparation?.capacity
    let preparationFormula: HomebrewClassCasting['preparationFormula']
    if (capacity?.kind === 'formula') {
      const modifier = `<$${ability}_mod$>`
      const normalized = capacity.formula.replace(/\s/g, '')
      if (capacity.minimum !== 1) return []
      if (normalized === `<$level$>+${modifier}`) preparationFormula = 'level'
      else if (normalized === `<$level$>/2+${modifier}`) preparationFormula = 'halfDown'
      else if (normalized === `(<$level$>+1)/2+${modifier}`) preparationFormula = 'halfUp'
      else return []
    }
    const preparation =
      capacity?.kind === 'progression'
        ? levels.map((_, index) => (index + 1 < level ? 0 : (capacity.values[index] ?? 0)))
        : undefined
    const casting: HomebrewClassCasting = {
      ability,
      mode,
      ...(mode === 'known' && rule.preparation?.mode === 'level' && { preparedOnLevelUp: true }),
      progression,
      level,
      slots,
      cantrips: totals('class-cantrip'),
      spells:
        mode === 'daily'
          ? (preparation ?? zeros())
          : totals(mode === 'known' ? 'class-known' : 'class-spellbook'),
      ...(mode === 'spellbook' && preparation && { preparation }),
      ...(preparationFormula && { preparationFormula }),
      listBase: { name, source },
    }
    return [{ name, source, casting }]
  })
}
