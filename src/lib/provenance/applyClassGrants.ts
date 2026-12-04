import { ALL_SKILLS } from '@/lib/calculations/skills'
import { applyProficiencyBlocks, toProficiencyBlocks } from './applyProficiencyBlocks'
import { addChoicePlaceholder, addGrant, addSpellGrant } from './ledger'
import { normalizeGenericToolChoice, normalizeKey, stripItemTag } from './normalization'
import { proficiencyChoiceId } from './proficiencyChoiceIdentity'
import { makeSourceTag } from './sourceLabels'
import type { ChoiceRecord, ProvenanceLedger, SpellSourceTag } from './types'

function isNarrativeChoiceTool(value: string): boolean {
  const key = normalizeKey(value)
  return key.includes('of your choice') || key.includes('choose') || key.includes('one type of')
}

/**
 * Apply proficiency grants from a class's startingProficiencies to the ledger.
 * Handles fixed armor/weapon/tool grants and skill choice placeholders.
 * Saving throw proficiency is tracked via the `proficiency` array on the class.
 */
export function applyClassGrants(
  cls: {
    name: string
    source?: string
    startingEquipment?: unknown
    multiclassing?: {
      proficienciesGained?: {
        armor?: string[]
        weapons?: string[]
        tools?: string[]
        toolProficiencies?: Array<
          Record<string, boolean | number | { choose?: { from?: string[]; count?: number } }>
        >
        skills?: Array<string | Record<string, unknown>>
      }
    }
    proficiency?: string[]
    startingProficiencies?: {
      armor?: string[]
      weapons?: string[]
      tools?: string[]
      toolProficiencies?: Array<
        Record<string, boolean | number | { choose?: { from?: string[]; count?: number } }>
      >
      skills?: Array<string | Record<string, unknown>> | Record<string, unknown>
    }
  },
  subclass:
    | {
        name: string
        source?: string
      }
    | undefined,
  ledger: ProvenanceLedger,
  options?: { isMulticlassGrant?: boolean },
): ProvenanceLedger {
  let result = ledger
  const clsTag = makeSourceTag('class', cls.name, 'fixed', cls.source)
  const profs = options?.isMulticlassGrant
    ? (cls.multiclassing?.proficienciesGained ?? {})
    : (cls.startingProficiencies ?? {})

  for (const name of profs.armor ?? []) {
    if (typeof name !== 'string') continue
    result = addGrant(result, 'armor', stripItemTag(name), clsTag)
  }

  for (const name of profs.weapons ?? []) {
    if (typeof name !== 'string') continue
    const cleanWeapon = stripItemTag(name)
    result = addGrant(result, 'weapons', cleanWeapon, clsTag)
  }

  // Fixed tool proficiencies.
  // When toolProficiencies[] is present it is the authoritative structured source
  // (mirrors fizbanes-forge: tools[] is display-only, toolProficiencies[] drives grants).
  // Fall back to tools[] only for classes that lack the structured field.
  const hasStructuredToolProfs = (profs.toolProficiencies?.length ?? 0) > 0
  if (!hasStructuredToolProfs) {
    if ((profs.tools?.length ?? 0) > 0) {
      console.warn(
        `[applyClassGrants] ${cls.name}: using flat tools[] fallback because toolProficiencies[] is empty.`,
      )
    }
    for (const name of profs.tools ?? []) {
      if (typeof name !== 'string') continue
      const cleanName = stripItemTag(name)
      if (isNarrativeChoiceTool(cleanName)) continue
      result = addGrant(result, 'tools', cleanName, clsTag)
    }
  }

  const toolBlocks = toProficiencyBlocks(profs.toolProficiencies)
  const singleToolAlternatives = toolBlocks.flatMap((block) => {
    const entries = Object.entries(block)
    const [category, count] = entries[0] ?? []
    const tool = entries.length === 1 && count === 1 && normalizeGenericToolChoice(category)
    return tool ? [tool] : []
  })
  // Each block is an alternative. One tool from either category is one choice.
  const toolChoices =
    toolBlocks.length > 1 && singleToolAlternatives.length === toolBlocks.length
      ? toProficiencyBlocks([{ choose: { from: [...new Set(singleToolAlternatives)], count: 1 } }])
      : toolBlocks
  result = applyProficiencyBlocks(result, 'tools', toolChoices, clsTag)

  const skillsArray = Array.isArray(profs.skills)
    ? profs.skills
    : profs.skills
      ? [profs.skills as Record<string, unknown>]
      : []
  const skillChoiceEntry = skillsArray.find(
    (s): s is Record<string, unknown> => typeof s === 'object' && s !== null && 'choose' in s,
  ) as { choose?: { from: string[]; count: number } } | undefined
  if (skillChoiceEntry?.choose)
    result = addClassSkillChoice(
      result,
      clsTag,
      skillChoiceEntry.choose.count ?? 2,
      skillChoiceEntry.choose.from ?? [],
    )
  else result = addAnyClassSkillChoice(result, cls, skillsArray)

  // Saving throw proficiencies (from cls.proficiency: e.g. ['str', 'con'])
  if (!options?.isMulticlassGrant) {
    for (const abbr of cls.proficiency ?? []) {
      result = addGrant(result, 'savingThrows', abbr.toLowerCase(), clsTag)
    }
  }

  // The equipment command owns the selected package and its exact physical/currency relation.

  // Subclass attribution (just tag it; features/spells come via modal confirms)
  if (subclass) {
    // Subclass source is recorded separately; grant applicator per-modal confirm
    // will attribute spell/feature picks to the subclass source tag.
    void subclass
  }

  return result
}

function addClassSkillChoice(
  ledger: ProvenanceLedger,
  cls: ReturnType<typeof makeSourceTag>,
  count: number,
  pool: readonly string[],
) {
  const choice: ChoiceRecord = {
    id: proficiencyChoiceId(
      'skills',
      { type: 'class', name: cls.sourceName, source: cls.sourceRef ?? '' },
      'choose',
    ),
    domain: 'skills',
    sourceTag: { ...cls, grantType: 'placeholder' },
    chooseCount: count,
    optionPool: [...pool],
    selected: [],
    status: 'pending',
  }
  return addChoicePlaceholder(ledger, choice)
}

/** A structured all-skill option has no explicit `choose.from` list. */
function addAnyClassSkillChoice(
  ledger: ProvenanceLedger,
  cls: { name: string; source?: string },
  skills: readonly unknown[],
) {
  const block = skills.length === 1 ? skills[0] : undefined
  if (!block || typeof block !== 'object' || !('any' in block) || Object.keys(block).length !== 1)
    return ledger
  const count = block.any
  return typeof count === 'number' &&
    Number.isInteger(count) &&
    count > 0 &&
    count <= ALL_SKILLS.length
    ? addClassSkillChoice(
        ledger,
        makeSourceTag('class', cls.name, 'fixed', cls.source),
        count,
        ALL_SKILLS,
      )
    : ledger
}
export function applyMulticlassGrants(
  cls: Parameters<typeof applyClassGrants>[0],
  ledger: ProvenanceLedger,
): ProvenanceLedger {
  return applyClassGrants(cls, undefined, ledger, { isMulticlassGrant: true })
}

/**
 * Record a spell granted by a class (either directly or via a level-up pick).
 * grantType 'fixed' for automatically-granted spells, 'choice' for user-picked.
 */
export function applyClassSpellGrant(
  ledger: ProvenanceLedger,
  className: string,
  classSource: string | undefined,
  spellName: string,
  grantType: 'fixed' | 'choice',
  options?: {
    spellGrantedAtLevel?: number
    spellAttributionMode?: 'exact' | 'inferred-lowest-eligible'
    grantVariant?: string
  },
): ProvenanceLedger {
  const normSpell = normalizeKey(spellName)
  const existingTags = ledger.spells[normSpell] ?? []
  const retained = existingTags.filter(
    (tag) =>
      !(
        tag.sourceType === 'class' &&
        tag.sourceName === className &&
        (tag.sourceRef ?? '') === (classSource ?? '')
      ),
  )

  const nextSpells =
    retained.length > 0
      ? { ...ledger.spells, [normSpell]: retained }
      : Object.fromEntries(Object.entries(ledger.spells).filter(([key]) => key !== normSpell))

  const nextLedger = { ...ledger, spells: nextSpells }
  const tag: SpellSourceTag = {
    ...makeSourceTag('class', className, grantType, classSource),
    ...(options?.grantVariant ? { grantVariant: options.grantVariant } : {}),
    ...(options?.spellGrantedAtLevel ? { spellGrantedAtLevel: options.spellGrantedAtLevel } : {}),
    ...(options?.spellAttributionMode
      ? { spellAttributionMode: options.spellAttributionMode }
      : {}),
  }

  return addSpellGrant(nextLedger, spellName, tag)
}
