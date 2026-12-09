import { resolveRecordVersions } from '@/lib/5etools/copyResolution'
import type { Creature5e } from '@/types/5etools'
import { resolveCompanionCreature } from './companionBestiary'

const battleFamiliar = { name: 'Battle Familiar', source: 'AU' }
export const battleFamiliarForms = ['Brute', 'Flyer', 'Stalker'] as const

export function projectBattleFamiliar(
  creatures: readonly Creature5e[] | undefined,
  form: (typeof battleFamiliarForms)[number],
  level: number,
) {
  const parent = resolveCompanionCreature(battleFamiliar, creatures)
  if (
    !parent ||
    parent.summonedBySpell !== 'Battle Familiar|AU' ||
    parent.summonedBySpellLevel !== 2
  )
    return
  const versions = resolveRecordVersions({ ...parent }, 'monster')
  if (versions.diagnostics.length) return
  const matching = versions.records.filter(
    ({ name, source }) => name === `Battle Familiar (${form})` && source === 'AU',
  )
  if (matching.length !== 1) return
  const version = matching[0] as Creature5e
  const ac = version.ac?.[0]
  const formula = ac && typeof ac === 'object' && 'special' in ac ? String(ac.special) : ''
  const armor = /^(\d+) \+ the spell's level$/u.exec(formula)
  const hp = /^(\d+) \+ (\d+) for each spell level above 2$/u.exec(version.hp?.special ?? '')
  if (!armor || !hp) return
  return {
    ...version,
    ac: [Number(armor[1]) + level],
    hp: { average: Number(hp[1]) + Number(hp[2]) * (level - 2) },
  } satisfies Creature5e
}
