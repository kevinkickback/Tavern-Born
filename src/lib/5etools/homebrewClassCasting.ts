import type { Class5e } from '@/types/5etools'
import type {
  ClassCastingSourceProof,
  ClassSpellOwner,
  HomebrewClassCasting,
  ManagedClassSpellSlot,
} from '@/types/classCasting'
import type { CastingProducerRule } from './classCastingStructure'
import { readNativeClassSpellSlotTable } from './classSpellSlotTable'
import { optionalDeclarationDigest } from './optionalClassDeclarationStructure'

const highestRank = (row: number[]) =>
  row.reduce((rank, slots, index) => (slots ? index + 1 : rank), 0)
const norm = (value: string) => value.trim().toLowerCase()
export const homebrewCastingAddress = (owner: ClassSpellOwner, level: number, mode: string) =>
  `homebrew-spellcasting|${owner[1]}|${owner[2]}|${level}|${mode}`

export function readHomebrewCastingAddress(owner: ClassSpellOwner, target: string) {
  if (!Array.isArray(owner) || typeof target !== 'string') return undefined
  const parts = target.split('|')
  const level = Number(parts[3])
  const mode = parts[4]
  if (
    owner[0] !== 'class' ||
    owner.length !== 3 ||
    owner
      .slice(1)
      .some(
        (part) =>
          typeof part !== 'string' ||
          !part ||
          part.length > 128 ||
          part !== norm(part) ||
          /[|#{}\p{Cc}]/u.test(part),
      ) ||
    !Number.isInteger(level) ||
    level < 1 ||
    level > 20 ||
    (mode !== 'known' && mode !== 'daily' && mode !== 'spellbook') ||
    homebrewCastingAddress(owner, level, mode) !== target
  )
    return undefined
  return { level, mode }
}

export function isHomebrewCastingSlot(slot: ManagedClassSpellSlot) {
  const address = readHomebrewCastingAddress(slot[0], slot[2])
  return (
    !!address &&
    (slot[1] === 'class-cantrip' ||
      (address.mode === 'known' && slot[1] === 'class-known') ||
      (address.mode === 'spellbook' && slot[1] === 'class-spellbook')) &&
    Number.isInteger(slot[3]) &&
    slot[3] >= address.level &&
    slot[3] <= 20 &&
    Number.isInteger(slot[4]) &&
    slot[4] >= 0 &&
    slot[4] < 40
  )
}

function preparationFormula(casting: HomebrewClassCasting) {
  if (!casting.preparationFormula) return undefined
  const level =
    casting.preparationFormula === 'level'
      ? '<$level$>'
      : casting.preparationFormula === 'halfUp'
        ? '(<$level$> + 1) / 2'
        : '<$level$> / 2'
  return `${level} + <$${casting.ability}_mod$>`
}

export function homebrewCastingFields(casting: HomebrewClassCasting, displayTables?: unknown[]) {
  const { ability, mode, progression, slots, cantrips, spells, preparation } = casting
  const table = readNativeClassSpellSlotTable({
    classTableGroups: displayTables,
    casterProgression: progression,
  })
  const displays = (displayTables ?? []).flatMap((group) =>
    !group || typeof group !== 'object' || Array.isArray(group)
      ? []
      : group === table?.group
        ? table.remainder
          ? [table.remainder]
          : []
        : 'rowsSpellProgression' in group
          ? []
          : [group],
  )
  return {
    spellcastingAbility: ability,
    casterProgression: progression,
    cantripProgression: cantrips,
    classTableGroups:
      progression === 'pact'
        ? [
            ...displays,
            {
              colLabels: ['Spell Slots', 'Slot Level'],
              rows: slots.map((row) => {
                const rank = highestRank(row)
                return [row[rank - 1] ?? 0, rank]
              }),
              rowsSpellProgression: slots,
            },
          ]
        : [
            ...displays,
            {
              title: 'Spell slots per spell level',
              colLabels: slots[0].map((_, index) => String(index + 1)),
              rowsSpellProgression: slots,
            },
          ],
    ...(mode === 'known' &&
      (casting.preparedOnLevelUp
        ? { preparedSpellsChange: 'level', preparedSpellsProgression: spells }
        : { spellsKnownProgression: spells })),
    ...(mode === 'spellbook' && { spellsKnownProgression: spells }),
    ...(mode !== 'known' && {
      preparedSpellsChange: 'restLong',
      preparedSpellsProgression: preparation ?? (!casting.preparationFormula ? spells : undefined),
      preparedSpells: preparationFormula(casting),
    }),
  }
}

export function makeHomebrewCastingRule(
  owner: ClassSpellOwner,
  casting: HomebrewClassCasting,
): CastingProducerRule {
  const { level, mode, ability, cantrips, spells, preparation } = casting
  const formula = preparationFormula(casting)
  const target = homebrewCastingAddress(owner, level, mode)
  const gains = (values: number[]) =>
    values.flatMap((total, index) => {
      const count = total - (values[index - 1] ?? 0)
      return count > 0 ? [{ level: index + 1, count }] : []
    })
  return {
    declaration: {
      owner,
      level,
      target,
      path: [],
      certificate: '',
      parentMetadataDigest: '',
      parentFields: [],
      rootValues: [],
      features: [],
    },
    parent: JSON.stringify(owner),
    suppliers: {},
    domains: {
      'class-cantrip': gains(cantrips),
      ...(mode === 'known' && { 'class-known': gains(spells) }),
      ...(mode === 'spellbook' && { 'class-spellbook': gains(spells) }),
    },
    ...(mode === 'known' &&
      casting.preparedOnLevelUp && {
        preparation: {
          mode: 'level' as const,
          ability,
          capacity: { kind: 'progression' as const, values: spells },
          maximumByLevel: spells,
        },
      }),
    ...(mode !== 'known' && {
      preparation: {
        mode,
        ability,
        capacity: formula
          ? { kind: 'formula', formula, minimum: 1 }
          : { kind: 'progression', values: preparation ?? spells },
        maximumByLevel: formula ? spells.map((_, index) => index + 11) : (preparation ?? spells),
      },
    }),
  }
}

export function makeHomebrewCastingProof(
  cls: Class5e,
  casting: HomebrewClassCasting,
): ClassCastingSourceProof {
  return {
    kind: 'homebrew-casting',
    version: 1,
    target: JSON.stringify(['class', norm(cls.name), norm(cls.source)]),
    origin: 'homebrew',
    certificate: optionalDeclarationDigest(casting) ?? '',
    verified: true,
    homebrew: casting,
  }
}

export function getHomebrewCastingProof(
  owner: ClassSpellOwner,
  proofs?: readonly ClassCastingSourceProof[],
) {
  const candidates = proofs?.filter(
    (proof) => proof.kind === 'homebrew-casting' && proof.target === JSON.stringify(owner),
  )
  if (candidates?.length !== 1) return undefined
  const [proof] = candidates
  return proof.version === 1 &&
    proof.verified &&
    (proof.origin === 'homebrew' ||
      (typeof proof.origin === 'string' &&
        !!proof.origin.trim() &&
        typeof proof.nativeRoot === 'string' &&
        !!proof.nativeRoot)) &&
    proof.homebrew &&
    proof.certificate === optionalDeclarationDigest(proof.homebrew)
    ? proof.homebrew
    : undefined
}
