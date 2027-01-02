import { ArrowLeft, ArrowRight, Check, MagicWand } from '@phosphor-icons/react'
import { memo, useCallback, useMemo, useState } from 'react'
import { useStore } from 'zustand'
import { OptionalFeatureFollowUpFields } from '@/components/character/OptionalFeatureFollowUpFields'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useFilteredGameData } from '@/hooks/data/useFilteredGameData'
import { useSkillList, useSpellLookup } from '@/hooks/data/useGameData'
import { getFeatureTypes } from '@/lib/5etools/classData'
import { getClassicBackgroundSetupRule } from '@/lib/5etools/classicBackgroundSetupRules'
import { getCoreFeatSpellKind, getCoreFeatSpellRule } from '@/lib/5etools/coreFeatSpellRules'
import { hasDeclaredFeatMechanics } from '@/lib/5etools/declaredFeatAuthority'
import { hasExpertiseChoice } from '@/lib/5etools/featExpertiseRules'
import { getFeatOptionalFeatureStorageRule } from '@/lib/5etools/featOptionalFeatureRules'
import { isSkilledFeatTarget } from '@/lib/5etools/featSkillRules'
import { getHomebrewFeatSpellDeclarations } from '@/lib/5etools/homebrewFeatSpells'
import { getInheritedFeatSpellRule } from '@/lib/5etools/inheritedFeatSpellRules'
import {
  deriveClassicBackgroundSetupSteps,
  deriveFeatOptionSteps,
  deriveSpellStepsForClass,
  deriveStrixhavenFeatSteps,
  type FeatOptionStep,
} from '@/lib/5etools/parsers/featOptions'
import { resolveSpellReference } from '@/lib/5etools/spellResolvers'
import { exactStartingItemUid } from '@/lib/5etools/startingEquipmentIdentity'
import { isStrixhavenInitiate } from '@/lib/5etools/strixhavenSpellRules'
import { ABILITY_ABBREV_TO_TITLE } from '@/lib/calculations/abilityNames'
import { formatAbilityChoice } from '@/lib/calculations/abilityScoreDisplay'
import { isCommonLanguage } from '@/lib/calculations/languageOrigin'
import {
  getSpellNameKey,
  getSpellReferenceKey,
  parseSpellReference,
} from '@/lib/calculations/spellIdentity'
import { getSchoolName } from '@/lib/calculations/spellUtils'
import {
  isArcanaFeatCastingTarget,
  isArcanaFeatSpellListOption,
  isArcanaFixedSpellMissing,
} from '@/lib/character/arcanaFeatCasting'
import {
  getClassicRuneCount,
  isAuthoredFeatSpellSetupTarget,
  isClassicBackgroundSpellOption,
} from '@/lib/character/classicBackgroundFeatSpells'
import type { FeatOptionTarget } from '@/lib/character/commands/featCommandIdentity'
import {
  getAlignmentFeatSpellList,
  getCoreFeatSpellListAuthority,
  getInheritedFeatSpellListSources,
  isCoreFeatSpellListOption,
  isCoreFeatSpellSetupTarget,
  isCoreFixedFeatSpellMissing,
  isRitualBookOnlyEdit,
  resolveCoreFeatSpellCasting,
} from '@/lib/character/coreFeatCasting'
import { scopeInvocationFollowUpToExchange } from '@/lib/character/eldritchAdept'
import { getFeatExpertiseSkillPool } from '@/lib/character/featExpertiseSelections'
import {
  getCurrentExchangedFeatOptionSetup,
  getFeatOptionalFeaturePool,
  getFeatOptionalFeatureSetup,
} from '@/lib/character/featOptionalFeatureSetup'
import { getFeatOptionReplacementFor } from '@/lib/character/featOptionProgression'
import {
  getFeatProficiencyPickerPools,
  validateFeatProficiencySelections,
} from '@/lib/character/featProficiencyChoices'
import {
  canChooseSkilledProficiencies,
  getSkilledSkillAuthority,
  getSkilledToolChoices,
  withAdditionalFeatSkillProficiencies,
} from '@/lib/character/featSkillSelections'
import { assignSavedFeatSpells, createFeatSpellMatcher } from '@/lib/character/featSpellChoices'
import { isHomebrewFeatEnabled } from '@/lib/character/homebrewFeatAbility'
import { getHomebrewSpellSetup } from '@/lib/character/homebrewSpellSelections'
import { getInheritedSpellAbility, resolveAdeptSpell } from '@/lib/character/inheritedFeatCasting'
import {
  getOptionalFeatureFollowUp,
  resolveOptionalFeatureFollowUp,
} from '@/lib/character/optionalFeatureChoices'
import { getRevisedMagicInitiateLists } from '@/lib/character/revisedMagicInitiate'
import {
  findRevisedWeaponMasterChoice,
  getRevisedWeaponMasterPool,
} from '@/lib/character/revisedWeaponMaster'
import { getTotalCharacterLevel } from '@/lib/characterUtils'
import { formatProficiencyLabel } from '@/lib/displayLabels'
import { SELECTED_FEAT_ABILITY_BONUS } from '@/lib/featGrants'
import { getFeatSelectionKey } from '@/lib/provenance/featSelectionIdentity'
import { normalizeKey } from '@/lib/provenance/normalization'
import { savedSelectionsFirst } from '@/lib/selectionOrder'
import { cn } from '@/lib/utils'
import { useCharacterEditingStore } from '@/store/characterEditingContext'
import { toast } from '@/store/notificationToast'
import type { Feat5e, Language5e, OptionalFeatureLike, Spell5e } from '@/types/5etools'
import type { FeatOptionSelections } from '@/types/character'
import { RitualBookEditor } from './RitualBookEditor'

type StepSelections = Record<number, string | string[]>

function getStepValue(stepSels: StepSelections, idx: number): string | string[] {
  return stepSels[idx] ?? ''
}

function isStepComplete(step: FeatOptionStep, stepSels: StepSelections, idx: number): boolean {
  const val = getStepValue(stepSels, idx)
  switch (step.kind) {
    case 'homebrewSpellBlock':
    case 'spellcastingClass':
      return typeof val === 'string' && step.classOptions.some((option) => option.name === val)
    case 'featVariant':
      return typeof val === 'string' && step.options.includes(val)
    case 'spellcastingAbility':
    case 'maneuverAbility':
      return typeof val === 'string' && step.from.includes(val)
    case 'abilityScore':
    case 'spellListOwner':
    case 'weaponMastery':
    case 'optionalFeature':
    case 'expertise':
      return typeof val === 'string' && val.length > 0
    case 'spells': {
      const arr = Array.isArray(val) ? val : []
      return new Set(arr.map((reference) => getSpellReferenceKey(reference))).size === step.count
    }
    case 'optionalFeatures':
      return Array.isArray(val) && new Set(val.map(getSpellNameKey)).size === step.count
    case 'proficiency': {
      const arr = Array.isArray(val) ? val : []
      return arr.length >= step.count
    }
  }
}

const SpellcastingClassStep = memo(function SpellcastingClassStep({
  step,
  value,
  onChange,
  disabled,
  eligibleLists,
  placeholder,
}: {
  step: Extract<
    FeatOptionStep,
    { kind: 'spellcastingClass' | 'featVariant' | 'homebrewSpellBlock' }
  >
  value: string
  onChange: (v: string) => void
  disabled?: boolean
  eligibleLists?: ReadonlySet<string>
  placeholder?: string
}) {
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{step.label}</p>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger aria-label={step.kind === 'homebrewSpellBlock' ? step.label : undefined}>
          <SelectValue
            placeholder={
              placeholder ?? (step.kind === 'featVariant' ? 'Choose an option…' : 'Choose a class…')
            }
          />
        </SelectTrigger>
        <SelectContent>
          {(step.kind === 'featVariant'
            ? step.options.map((name) => ({ name, label: name }))
            : step.classOptions
          ).map((opt) => (
            <SelectItem
              key={opt.name}
              value={opt.name}
              disabled={eligibleLists !== undefined && !eligibleLists.has(opt.name)}
              className="data-[state=checked]:bg-accent/10 data-[state=checked]:text-foreground"
            >
              {opt.label ?? opt.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
})

const SpellPickStep = memo(function SpellPickStep({
  step,
  selected,
  savedPicks,
  onToggle,
  spells,
  savedSpells,
  selectedElsewhere,
  spellLookup,
  matchesClass,
}: {
  step: Extract<FeatOptionStep, { kind: 'spells' }>
  selected: string[]
  savedPicks: readonly string[]
  onToggle: (id: string) => void
  spells: Spell5e[]
  savedSpells: Readonly<Record<string, Spell5e | undefined>>
  selectedElsewhere: ReadonlySet<string>
  spellLookup: Readonly<Record<string, Spell5e>>
  matchesClass?: (spell: Spell5e, name: string) => boolean
}) {
  const matches = useMemo(
    () =>
      createFeatSpellMatcher(
        step.chooseFilter,
        matchesClass,
        step.pool,
        step.requireUniquePrinting,
      ),
    [step.chooseFilter, matchesClass, step.pool, step.requireUniquePrinting],
  )
  const options = useMemo(() => {
    const priorReferences = new Set(Object.keys(savedSpells))
    const savedReferences = new Map<string, string>()
    for (const reference of [...priorReferences, ...selected]) {
      const key = getSpellReferenceKey(reference)
      if (!savedReferences.has(key)) savedReferences.set(key, reference)
    }
    const available = spells.filter(matches).map((spell) => ({
      spell: spell as Spell5e | undefined,
      id:
        savedReferences.get(getSpellReferenceKey(spell.name, spell.source)) ??
        `${spell.name}|${spell.source ?? ''}`,
      saved: false,
    }))
    const keys = new Set(available.map(({ id }) => getSpellReferenceKey(id)))
    for (const id of savedReferences.values()) {
      const spell =
        savedSpells[id] ??
        (parseSpellReference(id).source ? resolveSpellReference(id, spellLookup) : undefined)
      if (
        !keys.has(getSpellReferenceKey(id)) &&
        (selected.includes(id) || (spell && matches(spell)))
      ) {
        available.push({ spell, id, saved: priorReferences.has(id) })
      }
    }
    if (step.count <= 1 || !savedPicks.length) return available
    const openingKeys = new Set(savedPicks.map((pick) => getSpellReferenceKey(pick)))
    return savedSelectionsFirst(available, ({ id }) => openingKeys.has(getSpellReferenceKey(id)))
  }, [spells, matches, savedSpells, selected, spellLookup, savedPicks, step.count])

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {step.label}
        {selected.length > 0 && (
          <span className="ml-2 text-xs text-primary">
            ({selected.length}/{step.count} chosen)
          </span>
        )}
      </p>
      <div className="border rounded-md max-h-64 overflow-y-auto divide-y divide-border/50">
        {options.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground italic">No matching spells found.</p>
        ) : (
          options.map(({ spell, id, saved }) => {
            const reference = parseSpellReference(id)
            const checkboxId = `spell-cb-${id.replace(/[^a-zA-Z0-9]/g, '-')}`
            const isSelected = selected.includes(id)
            const atLimit =
              !isSelected &&
              (selected.length >= step.count || selectedElsewhere.has(getSpellReferenceKey(id)))
            return (
              <label
                key={id}
                htmlFor={checkboxId}
                className={cn(
                  'flex w-full items-center gap-3 px-3 py-2 transition-colors',
                  isSelected ? 'bg-accent/10 text-foreground' : 'hover:bg-muted/40',
                  atLimit ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer',
                )}
              >
                <Checkbox
                  id={checkboxId}
                  checked={isSelected}
                  onCheckedChange={() => !atLimit && onToggle(id)}
                  disabled={atLimit}
                  tabIndex={atLimit ? -1 : 0}
                  className="data-[state=checked]:border-accent data-[state=checked]:bg-accent data-[state=checked]:text-accent-foreground"
                />
                <div className="flex-1 min-w-0">
                  <span className="text-sm font-medium">
                    {step.optionLabels?.[getSpellReferenceKey(id)] &&
                      `${step.optionLabels[getSpellReferenceKey(id)]} · `}
                    {spell
                      ? spell.name
                      : `Spell data unavailable: ${reference.name}${reference.source ? ` (${reference.source})` : ''}`}
                  </span>
                  {spell && (
                    <span className="ml-2 text-xs text-muted-foreground">
                      {spell.level === 0 ? 'Cantrip' : `Level ${spell.level}`} ·{' '}
                      {getSchoolName(spell.school)}
                    </span>
                  )}
                  {saved && <Badge variant="outline">Saved choice</Badge>}
                  {!isSelected && selectedElsewhere.has(getSpellReferenceKey(id)) && (
                    <span className="block text-xs text-muted-foreground">
                      Chosen in another step
                    </span>
                  )}
                </div>
              </label>
            )
          })
        )}
      </div>
    </div>
  )
})

const SKILLED_TOOL_PICK_PREFIX = 'tool:'
const isToolPick = (pick: string) => pick.startsWith(SKILLED_TOOL_PICK_PREFIX)

const ProficiencyPickStep = memo(function ProficiencyPickStep({
  step,
  selected,
  savedPicks,
  onToggle,
  languages,
  skillNames,
  eligiblePicks,
  toolNames,
  weaponNames,
}: {
  step: Extract<FeatOptionStep, { kind: 'proficiency' }>
  selected: string[]
  savedPicks: readonly string[]
  onToggle: (name: string) => void
  languages: Language5e[]
  skillNames: readonly string[]
  eligiblePicks?: ReadonlySet<string>
  toolNames?: readonly string[]
  weaponNames?: readonly string[]
}) {
  const pool = useMemo(() => {
    if (step.domain === 'languages') {
      const options = step.optionPool?.length
        ? step.optionPool
        : [...new Set(languages.map((language) => language.name))].sort()
      return [
        ...options.filter((name) => !isCommonLanguage(name)),
        ...selected.filter(isCommonLanguage),
      ]
    }
    if (step.domain === 'tools') return toolNames ?? step.optionPool ?? []
    if (step.domain === 'weapons') return weaponNames ?? []
    if (step.optionPool && step.optionPool.length > 0) return step.optionPool
    if (step.domain === 'skills')
      return [
        ...skillNames,
        ...(step.includesTools
          ? (toolNames ?? []).map((name) => SKILLED_TOOL_PICK_PREFIX + name)
          : []),
      ]
    return []
  }, [
    step.domain,
    step.optionPool,
    step.includesTools,
    languages,
    selected,
    skillNames,
    toolNames,
    weaponNames,
  ])
  const orderedPool = useMemo(() => {
    if (step.count <= 1 || !savedPicks.length) return pool
    const openingKeys = new Set(savedPicks.map(normalizeKey))
    return savedSelectionsFirst(pool, (name) => openingKeys.has(normalizeKey(name)))
  }, [pool, savedPicks, step.count])

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {step.label}
        {selected.length > 0 && (
          <span className="ml-2 text-xs text-primary">
            ({selected.length}/{step.count} chosen)
          </span>
        )}
      </p>
      <div className="border rounded-md max-h-64 overflow-y-auto divide-y divide-border/50">
        {orderedPool
          .filter(
            (name) =>
              step.domain !== 'skills' ||
              !eligiblePicks ||
              eligiblePicks.has(normalizeKey(name)) ||
              selected.some((pick) => normalizeKey(pick) === normalizeKey(name)),
          )
          .map((name) => {
            const samePrinting = (pick: string) =>
              step.domain === 'weapons'
                ? pick.toLowerCase() === name.toLowerCase()
                : normalizeKey(pick) === normalizeKey(name)
            const saved = selected.find(samePrinting)
            const isSelected = !!saved
            const duplicateKind =
              step.domain === 'weapons' &&
              selected.some((pick) => normalizeKey(pick) === normalizeKey(name))
            const atLimit = (selected.length >= step.count || duplicateKind) && !isSelected
            const weapon = step.domain === 'weapons' ? exactStartingItemUid(name) : undefined
            const checkboxId = `prof-cb-${name.replace(/[^a-zA-Z0-9]/g, '-')}`
            return (
              <label
                key={name}
                htmlFor={checkboxId}
                className={cn(
                  'flex w-full items-center gap-3 px-3 py-2 transition-colors',
                  isSelected ? 'bg-accent/10 text-foreground' : 'hover:bg-muted/40',
                  atLimit ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer',
                )}
              >
                <Checkbox
                  id={checkboxId}
                  checked={isSelected}
                  onCheckedChange={() => !atLimit && onToggle(saved ?? name)}
                  disabled={atLimit}
                  tabIndex={atLimit ? -1 : 0}
                  className="data-[state=checked]:border-accent data-[state=checked]:bg-accent data-[state=checked]:text-accent-foreground"
                />
                <span className="text-sm">
                  {weapon
                    ? `${weapon.name} (${weapon.source})`
                    : formatProficiencyLabel(
                        isToolPick(name) ? name.slice(SKILLED_TOOL_PICK_PREFIX.length) : name,
                      )}
                </span>
                {step.domain === 'skills' &&
                  eligiblePicks &&
                  !eligiblePicks.has(normalizeKey(name)) && (
                    <span className="text-xs text-muted-foreground">Already proficient</span>
                  )}
              </label>
            )
          })}
      </div>
    </div>
  )
})

const AbilityScoreStep = memo(function AbilityScoreStep({
  feat,
  step,
  value,
  onChange,
}: {
  feat: Feat5e
  step: Extract<
    FeatOptionStep,
    { kind: 'abilityScore' | 'spellcastingAbility' | 'maneuverAbility' }
  >
  value: string
  onChange: (v: string) => void
}) {
  const blocks = feat.ability as Array<{ choose?: { count?: number; amount?: number } }> | undefined
  const choice = blocks?.[0]?.choose
  const isSingleBonus =
    step.kind === 'abilityScore' &&
    blocks?.length === 1 &&
    choice &&
    (choice.count ?? 1) === 1 &&
    (hasDeclaredFeatMechanics(feat) ||
      (choice.amount ?? SELECTED_FEAT_ABILITY_BONUS) === SELECTED_FEAT_ABILITY_BONUS)
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {isSingleBonus
          ? formatAbilityChoice(1, step.from, choice.amount ?? SELECTED_FEAT_ABILITY_BONUS)
          : step.label}
        {isSingleBonus && step.setsSpellcastingAbility && (
          <>. The increased ability is also your spellcasting ability for this feat.</>
        )}
      </p>
      <div className="flex flex-wrap gap-2">
        {step.from.map((abilityKey) => {
          const label = ABILITY_ABBREV_TO_TITLE[abilityKey] ?? abilityKey
          const isSelected = value === abilityKey
          return (
            <button
              key={abilityKey}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onChange(abilityKey)}
              className={cn(
                'px-4 py-2 rounded-lg border text-sm font-medium transition-colors',
                isSelected
                  ? 'border-accent bg-accent/10 text-foreground'
                  : 'border-border hover:border-accent/50 hover:bg-muted/40',
              )}
            >
              {label}
            </button>
          )
        })}
      </div>
    </div>
  )
})

const OptionalFeatureStep = memo(function OptionalFeatureStep({
  step,
  value,
  onChange,
  optionalFeatures,
}: {
  step: Extract<FeatOptionStep, { kind: 'optionalFeature' }>
  value: string
  onChange: (v: string) => void
  optionalFeatures: OptionalFeatureLike[]
}) {
  const filtered = useMemo(
    () => optionalFeatures.filter((f) => getFeatureTypes(f).includes(step.featureType)),
    [optionalFeatures, step.featureType],
  )

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{step.label}</p>
      <div className="border rounded-md max-h-64 overflow-y-auto divide-y divide-border/50">
        {filtered.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground italic">No options found.</p>
        ) : (
          filtered.map((f) => {
            const isSelected = value === f.name
            return (
              <label
                key={`${f.name}|${f.source ?? ''}`}
                className={cn(
                  'flex cursor-pointer items-center gap-3 px-3 py-2 transition-colors',
                  isSelected ? 'bg-accent/10 text-foreground' : 'hover:bg-muted/40',
                )}
              >
                <input
                  type="radio"
                  name="optFeature"
                  checked={isSelected}
                  onChange={() => onChange(f.name)}
                  className="size-4 shrink-0 accent-primary"
                />
                <div className="min-w-0 flex-1">
                  <span className="text-sm font-medium">{f.name}</span>
                </div>
                {f.source && (
                  <Badge
                    variant="outline"
                    className="h-4 shrink-0 px-1 py-0 text-xs text-muted-foreground"
                  >
                    {f.source}
                  </Badge>
                )}
              </label>
            )
          })
        )}
      </div>
    </div>
  )
})

const ExpertiseStep = memo(function ExpertiseStep({
  step,
  value,
  onChange,
  proficientSkillNames,
  skillNames,
  strict = false,
}: {
  step: Extract<FeatOptionStep, { kind: 'expertise' }>
  value: string
  onChange: (v: string) => void
  proficientSkillNames: string[]
  skillNames: readonly string[]
  strict?: boolean
}) {
  const pool = strict || proficientSkillNames.length > 0 ? proficientSkillNames : skillNames
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{step.label}</p>
      {proficientSkillNames.length === 0 && (
        <p className="text-xs text-warning-foreground">
          {strict
            ? 'Choose skill proficiencies before selecting Expertise.'
            : 'No proficient skills found — showing all skills.'}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {pool.map((name) => (
          <button
            key={name}
            type="button"
            onClick={() => onChange(name)}
            className={cn(
              'px-3 py-1.5 rounded-lg border text-sm transition-colors',
              value === name
                ? 'border-accent bg-accent/10 text-foreground'
                : 'border-border hover:border-accent/50 hover:bg-muted/40',
            )}
          >
            {formatProficiencyLabel(name)}
          </button>
        ))}
      </div>
    </div>
  )
})

function seedStepSelections(
  steps: FeatOptionStep[],
  init: FeatOptionSelections,
  spellLookup: Readonly<Record<string, Spell5e>>,
  matchesClass?: (spell: Spell5e, name: string) => boolean,
  futureChoices: readonly string[] = [],
): { stepSels: StepSelections; unassignedSpells: string[] } {
  const addressed = init.homebrewSpellSelections
  const block = addressed?.blocks.find(({ id }) => id === addressed.activeBlock)
  const assigned = addressed
    ? {
        selections: Object.fromEntries(
          steps.flatMap((step, index) =>
            step.kind === 'spells' && step.declarationId
              ? [[index, block?.choices.find(({ id }) => id === step.declarationId)?.spells ?? []]]
              : [],
          ),
        ),
        unassigned:
          block?.choices
            .filter(
              ({ id }) =>
                !futureChoices.includes(id) &&
                !steps.some((step) => step.kind === 'spells' && step.declarationId === id),
            )
            .flatMap(({ spells }) => spells) ?? [],
      }
    : assignSavedFeatSpells(steps, init.spells ?? [], spellLookup, matchesClass)
  const result: StepSelections = { ...assigned.selections }
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]
    switch (step.kind) {
      case 'homebrewSpellBlock':
        if (addressed) result[i] = addressed.activeBlock
        break
      case 'spellcastingClass':
        if (init.spellcastingClass) result[i] = init.spellcastingClass
        break
      case 'spellListOwner':
        if (init.spellListOwner) result[i] = init.spellListOwner
        break
      case 'spellcastingAbility':
        if (block?.spellcastingAbility ?? init.spellcastingAbility)
          result[i] = block?.spellcastingAbility ?? init.spellcastingAbility ?? ''
        break
      case 'featVariant':
        if (init.featVariant) result[i] = init.featVariant
        break
      case 'spells':
        break
      case 'proficiency':
        if (step.includesTools) {
          result[i] = [
            ...(init.skills ?? []),
            ...(init.tools ?? []).map((name) => SKILLED_TOOL_PICK_PREFIX + name),
          ]
        } else if (step.domain === 'skills' && init.skills?.length) result[i] = [...init.skills]
        else if (step.domain === 'languages' && init.languages?.length)
          result[i] = [...init.languages]
        else if (step.domain === 'tools' && init.tools?.length) result[i] = [...init.tools]
        else if (step.domain === 'weapons' && init.weapons?.length) result[i] = [...init.weapons]
        break
      case 'abilityScore':
        if (block?.abilityScore ?? init.abilityScore)
          result[i] = block?.abilityScore ?? init.abilityScore ?? ''
        break
      case 'weaponMastery':
        if (init.weaponMastery) result[i] = init.weaponMastery
        break
      case 'optionalFeature':
        if (init.optionalFeature) result[i] = init.optionalFeature
        break
      case 'optionalFeatures':
        if (init.optionalFeatures) result[i] = [...init.optionalFeatures]
        break
      case 'maneuverAbility':
        if (init.maneuverAbility) result[i] = init.maneuverAbility
        break
      case 'expertise':
        if (init.expertiseSkill) result[i] = init.expertiseSkill
        break
    }
  }
  return { stepSels: result, unassignedSpells: assigned.unassigned }
}

function validateFixedSpellcastingClass(
  feat: Feat5e,
  fixedSpellcastingClass?: string,
): string | undefined {
  if (!fixedSpellcastingClass) return undefined
  const classStep = deriveFeatOptionSteps(feat).find((step) => step.kind === 'spellcastingClass')
  return classStep?.kind === 'spellcastingClass' &&
    classStep.classOptions.some((option) => option.name === fixedSpellcastingClass)
    ? fixedSpellcastingClass
    : undefined
}

function initWizardState(
  feat: Feat5e,
  initialSelections?: FeatOptionSelections,
  fixedSpellcastingClass?: string,
  spellLookup: Readonly<Record<string, Spell5e>> = {},
  matchesClass?: (spell: Spell5e, name: string) => boolean,
  strixhavenCollege?: string,
  additionalClassicCount?: number,
  characterLevel?: number,
): { steps: FeatOptionStep[]; stepSels: StepSelections; unassignedSpells: string[] } {
  let steps =
    additionalClassicCount !== undefined
      ? deriveClassicBackgroundSetupSteps(
          feat,
          additionalClassicCount,
          initialSelections?.featVariant,
        )
      : strixhavenCollege
        ? deriveStrixhavenFeatSteps(feat, strixhavenCollege)
        : deriveFeatOptionSteps(
            feat,
            characterLevel,
            initialSelections?.homebrewSpellSelections?.activeBlock,
          )
  const validatedFixedClass = validateFixedSpellcastingClass(feat, fixedSpellcastingClass)
  const seededSelections = validatedFixedClass
    ? {
        ...initialSelections,
        spellcastingClass: validatedFixedClass,
        spells:
          initialSelections?.spellcastingClass === validatedFixedClass
            ? initialSelections.spells
            : undefined,
      }
    : initialSelections

  if (seededSelections?.spellcastingClass) {
    const classIdx = steps.findIndex((s) => s.kind === 'spellcastingClass')
    if (classIdx >= 0) {
      const spellSteps = deriveSpellStepsForClass(feat, seededSelections.spellcastingClass).map(
        (step): FeatOptionStep => ({
          kind: 'spells',
          ...step,
        }),
      )
      steps = validatedFixedClass
        ? [
            ...steps.slice(0, classIdx),
            ...spellSteps,
            ...steps.slice(classIdx + 1).filter((s) => s.kind !== 'spells'),
          ]
        : [
            ...steps.slice(0, classIdx + 1),
            ...spellSteps,
            ...steps.slice(classIdx + 1).filter((s) => s.kind !== 'spells'),
          ]
    }
  }

  return {
    steps,
    ...seedStepSelections(
      steps,
      seededSelections ?? {},
      spellLookup,
      matchesClass,
      getHomebrewFeatSpellDeclarations(feat)
        .find((block) => block.id === seededSelections?.homebrewSpellSelections?.activeBlock)
        ?.choices.filter(({ descriptor }) => (descriptor?.level ?? 0) > (characterLevel ?? 1))
        .map(({ id }) => id),
    ),
  }
}

export interface FeatOptionsModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  feat: Feat5e
  optionTarget?: FeatOptionTarget
  proficientSkillNames?: string[]
  additionalProficientSkillNames?: readonly string[]
  additionalProficientToolNames?: readonly string[]
  initialSelections?: FeatOptionSelections
  fixedSpellcastingClass?: string
  onClear?: () => void
  clearDisabledReason?: string
  onFinish: (selections: FeatOptionSelections) => void
  onDismiss?: () => void
}

export const FeatOptionsModal = memo(function FeatOptionsModal({
  open,
  onOpenChange,
  feat,
  optionTarget,
  proficientSkillNames = [],
  additionalProficientSkillNames,
  additionalProficientToolNames,
  initialSelections,
  fixedSpellcastingClass,
  onClear,
  clearDisabledReason,
  onFinish,
  onDismiss,
}: FeatOptionsModalProps) {
  const editingStore = useCharacterEditingStore()
  const [openingDraft] = useState(() => {
    const { activeCharacter, editSession } = editingStore.getState()
    return { store: editingStore, characterId: activeCharacter?.id, editSession }
  })
  const canConfirmDraft = useCallback(() => {
    const { activeCharacter, editSession } = editingStore.getState()
    if (
      openingDraft.store === editingStore &&
      openingDraft.characterId === activeCharacter?.id &&
      openingDraft.editSession === editSession
    )
      return true
    toast.info('The character changed. Reopen the feat choices.')
    onOpenChange(false)
    return false
  }, [editingStore, onOpenChange, openingDraft])
  const clearCurrentDraft = () => {
    if (canConfirmDraft()) onClear?.()
  }
  const activeCharacter = useStore(editingStore, (state) => state.activeCharacter)
  const fixedBackgroundSpells =
    !!activeCharacter &&
    !!optionTarget &&
    isAuthoredFeatSpellSetupTarget(activeCharacter, optionTarget)
  const additionalClassicCount =
    activeCharacter && fixedBackgroundSpells && getClassicBackgroundSetupRule(feat)
      ? getClassicRuneCount(activeCharacter)
      : undefined
  const arcanaCasting = !!optionTarget && isArcanaFeatCastingTarget(optionTarget)
  const coreSpellSetup =
    !!activeCharacter &&
    !!optionTarget &&
    isCoreFeatSpellSetupTarget(activeCharacter, optionTarget, feat)
  const coreRule = useMemo(() => getCoreFeatSpellRule(feat), [feat])
  const inheritedListRule = coreRule?.kind === 'inherited-list' ? coreRule : undefined
  const alignmentRule = coreRule?.kind === 'alignment-list' ? coreRule : undefined
  const homebrewSpellBlocks = useMemo(() => getHomebrewFeatSpellDeclarations(feat), [feat])
  const increasedAbilityCasting =
    coreRule?.kind === 'increased-ability' || homebrewSpellBlocks.length > 0
  const alignmentList =
    alignmentRule && activeCharacter
      ? getAlignmentFeatSpellList(activeCharacter, alignmentRule)
      : undefined
  const matchesClass = useMemo(
    () =>
      activeCharacter && fixedBackgroundSpells
        ? (spell: Spell5e, name: string) =>
            isClassicBackgroundSpellOption(activeCharacter, spell, name)
        : activeCharacter && arcanaCasting
          ? (spell: Spell5e, name: string) =>
              isArcanaFeatSpellListOption(activeCharacter, spell, name)
          : activeCharacter && coreSpellSetup
            ? (spell: Spell5e, name: string) =>
                isCoreFeatSpellListOption(
                  activeCharacter,
                  getCoreFeatSpellListAuthority(activeCharacter, feat, coreRule),
                  spell,
                  name,
                )
            : undefined,
    [activeCharacter, fixedBackgroundSpells, arcanaCasting, coreSpellSetup, feat, coreRule],
  )
  const calculation = useCharacterCalculationContext(activeCharacter)
  const fixedSpellMissing =
    (arcanaCasting && isArcanaFixedSpellMissing(feat, calculation?.lookups.primary)) ||
    (coreSpellSetup &&
      isCoreFixedFeatSpellMissing(feat, calculation?.lookups.primary, activeCharacter))
  const ownedExpertise = hasExpertiseChoice(feat)
  const { spells, optionalfeatures, languages, feats } = useFilteredGameData()
  const inheritedRule = optionTarget && getInheritedFeatSpellRule(feat)
  const inheritedAbility =
    inheritedRule &&
    activeCharacter &&
    getInheritedSpellAbility(
      activeCharacter,
      feat,
      inheritedRule,
      optionTarget,
      feats,
      calculation?.lookups.primary,
    )
  const rawSpellLookup = useSpellLookup()
  const savedSpells = useMemo(
    () =>
      Object.fromEntries(
        [
          ...(initialSelections?.spells ?? []),
          ...(initialSelections?.homebrewSpellSelections?.blocks ?? []).flatMap((block) =>
            block.choices.flatMap(({ spells }) => spells),
          ),
        ].map((reference) => [
          reference,
          parseSpellReference(reference).source
            ? resolveSpellReference(reference, rawSpellLookup)
            : undefined,
        ]),
      ),
    [initialSelections?.spells, initialSelections?.homebrewSpellSelections, rawSpellLookup],
  )
  const skillNames = useSkillList()
  const validatedFixedSpellcastingClass = validateFixedSpellcastingClass(
    feat,
    alignmentList?.label ?? fixedSpellcastingClass,
  )

  const effectiveCharacter =
    activeCharacter &&
    withAdditionalFeatSkillProficiencies(
      calculation?.effectiveCharacter ?? activeCharacter,
      additionalProficientSkillNames,
      additionalProficientToolNames,
    )
  const optionalFeatPool = useMemo(
    () =>
      effectiveCharacter
        ? getFeatOptionalFeaturePool(
            effectiveCharacter,
            feat,
            calculation?.classChoices.catalogs,
            calculation?.abilityScores.total,
          )
        : [],
    [
      calculation?.classChoices.catalogs,
      calculation?.abilityScores.total,
      effectiveCharacter,
      feat,
    ],
  )
  const [stepIndex, setStepIndex] = useState(0)
  const repairFollowUp =
    effectiveCharacter &&
    getCurrentExchangedFeatOptionSetup(
      effectiveCharacter,
      feat,
      initialSelections,
      calculation?.classChoices.catalogs,
      calculation?.abilityScores.total,
    )
  const [followUps, setFollowUps] = useState(
    repairFollowUp ? repairFollowUp.followUps : (initialSelections?.optionalFeatureFollowUps ?? []),
  )
  const [openingWizard] = useState(() =>
    initWizardState(
      feat,
      (() => {
        if (alignmentList && initialSelections) {
          const spellChoices = deriveSpellStepsForClass(feat, alignmentList.label)
          const matchers = spellChoices.map(({ chooseFilter, requireUniquePrinting }) =>
            createFeatSpellMatcher(chooseFilter, matchesClass, undefined, requireUniquePrinting),
          )
          return {
            ...initialSelections,
            spellcastingClass: alignmentList.label,
            spells: initialSelections.spells?.filter((reference) => {
              const spell = resolveSpellReference(reference, rawSpellLookup)
              return !spell || matchers.some((matches) => matches(spell))
            }),
          }
        }
        if (repairFollowUp)
          return { ...initialSelections, optionalFeatures: repairFollowUp.parents }
        const saved = initialSelections?.optionalFeature
        if (!saved || initialSelections.optionalFeatures) return initialSelections
        const legacy = optionalFeatPool.filter(
          ({ name }) => getSpellNameKey(name) === getSpellNameKey(saved),
        )
        return legacy.length === 1
          ? { ...initialSelections, optionalFeatures: [legacy[0].reference] }
          : initialSelections
      })(),
      validatedFixedSpellcastingClass,
      rawSpellLookup,
      matchesClass,
      fixedBackgroundSpells && isStrixhavenInitiate(feat.name, feat.source)
        ? optionTarget?.grantVariant
        : undefined,
      additionalClassicCount,
      activeCharacter ? getTotalCharacterLevel(activeCharacter) : undefined,
    ),
  )
  const [blockDrafts, setBlockDrafts] = useState(
    initialSelections?.homebrewSpellSelections?.blocks ?? [],
  )
  const [wizard, setWizard] = useState(openingWizard)
  const { steps: allSteps, stepSels, unassignedSpells } = wizard
  const inheritedLists = useMemo(
    () =>
      inheritedListRule && effectiveCharacter
        ? getInheritedFeatSpellListSources(
            effectiveCharacter,
            inheritedListRule,
            calculation?.lookups.primary,
            optionTarget,
          )
        : [],
    [inheritedListRule, effectiveCharacter, calculation?.lookups.primary, optionTarget],
  )
  const inheritedListStep = allSteps.findIndex(({ kind }) => kind === 'spellListOwner')
  const selectedInheritedList = inheritedLists.find(
    ({ focusKey }) => focusKey === stepSels[inheritedListStep],
  )
  const establishedCastingAbility = getFeatOptionalFeatureStorageRule(feat)?.castingAbilities?.find(
    (ability) => ability === initialSelections?.spellcastingAbility,
  )
  const masteryStep = allSteps.findIndex(({ kind }) => kind === 'weaponMastery')
  const weaponMasteryPool = useMemo(
    () =>
      masteryStep >= 0 && effectiveCharacter
        ? getRevisedWeaponMasterPool(effectiveCharacter, calculation?.classChoices.catalogs)
        : [],
    [effectiveCharacter, calculation?.classChoices.catalogs, masteryStep],
  )
  const weaponMastery = findRevisedWeaponMasterChoice(
    String(stepSels[masteryStep] ?? ''),
    weaponMasteryPool,
  )
  const masteryAbility = initialSelections?.weaponMastery && initialSelections.abilityScore
  const classicRitualCaster = getCoreFeatSpellKind(feat) === 'classic-ritual'
  const [ritualBook, setRitualBook] = useState(() => ({
    spellcastingClass: initialSelections?.spellcastingClass,
    copies: initialSelections?.ritualBookSpells ?? [],
  }))
  const ritualBookList = getStepValue(
    stepSels,
    allSteps.findIndex(({ kind }) => kind === 'spellcastingClass'),
  )
  const ritualBookListChanged =
    classicRitualCaster &&
    ritualBook.copies.length > 0 &&
    typeof ritualBookList === 'string' &&
    normalizeKey(ritualBookList) !== normalizeKey(ritualBook.spellcastingClass ?? '')
  const startingRituals = useMemo(
    () =>
      allSteps.flatMap((step, index) =>
        step.kind === 'spells' && Array.isArray(stepSels[index]) ? stepSels[index] : [],
      ),
    [allSteps, stepSels],
  )
  const ritualBookOverlap =
    classicRitualCaster &&
    ritualBook.copies.some((copy) =>
      startingRituals.some((start) => getSpellNameKey(copy) === getSpellNameKey(start)),
    )
  const newSkills = allSteps.flatMap((step, index) =>
    step.kind === 'proficiency' && step.domain === 'skills' && Array.isArray(stepSels[index])
      ? (stepSels[index] as string[]).filter((pick) => !step.includesTools || !isToolPick(pick))
      : [],
  )
  const localExpertisePool = [
    ...new Set(
      [...(effectiveCharacter?.proficiencies.skills ?? proficientSkillNames), ...newSkills].map(
        (name) => name.trim().toLowerCase(),
      ),
    ),
  ].filter(
    (name) =>
      name === initialSelections?.expertiseSkill?.trim().toLowerCase() ||
      !effectiveCharacter?.proficiencies.expertise.some(
        (skill) => skill.trim().toLowerCase() === name,
      ),
  )
  const expertisePool =
    ownedExpertise && activeCharacter && optionTarget
      ? getFeatExpertiseSkillPool(
          activeCharacter,
          effectiveCharacter ?? activeCharacter,
          optionTarget,
          { ...initialSelections, skills: newSkills },
          feats as Feat5e[],
          calculation?.classChoices.catalogs,
          skillNames,
        )
      : localExpertisePool
  const skilled = isSkilledFeatTarget(feat)
  const proficiencyPools = getFeatProficiencyPickerPools(
    feat,
    activeCharacter &&
      withAdditionalFeatSkillProficiencies(
        effectiveCharacter ?? activeCharacter,
        additionalProficientSkillNames,
        additionalProficientToolNames,
      ),
    optionTarget,
    initialSelections,
    calculation?.lookups.primary,
  )
  const skilledAuthority =
    skilled && activeCharacter && optionTarget
      ? getSkilledSkillAuthority(
          activeCharacter,
          withAdditionalFeatSkillProficiencies(
            effectiveCharacter ?? activeCharacter,
            additionalProficientSkillNames,
            additionalProficientToolNames,
          ),
          optionTarget,
          feats as Feat5e[],
          skillNames,
          getSkilledToolChoices(
            optionTarget.source,
            calculation?.lookups.primary.startingEquipmentItems,
          ),
        )
      : undefined
  const skilledPool =
    skilledAuthority &&
    new Set([
      ...skilledAuthority.pool,
      ...skilledAuthority.toolPool.map((name) => normalizeKey(SKILLED_TOOL_PICK_PREFIX + name)),
    ])
  const validSkilledSelections =
    !skilled ||
    (!!skilledAuthority &&
      canChooseSkilledProficiencies(skilledAuthority, {
        skills: newSkills,
        tools: allSteps.flatMap((step, index) =>
          step.kind === 'proficiency' && step.includesTools && Array.isArray(stepSels[index])
            ? (stepSels[index] as string[])
                .filter(isToolPick)
                .map((name) => name.slice(SKILLED_TOOL_PICK_PREFIX.length))
            : [],
        ),
      }))

  const currentStep = allSteps[stepIndex]
  const eligibleLists = useMemo(() => {
    if (!coreSpellSetup || currentStep?.kind !== 'spellcastingClass') return undefined
    const initiateLists =
      activeCharacter && getCoreFeatSpellKind(feat) === 'revised-initiate'
        ? getRevisedMagicInitiateLists(
            activeCharacter,
            feat,
            calculation?.lookups.primary,
            optionTarget,
          )
        : undefined
    return new Set(
      currentStep.classOptions
        .filter(({ name }) => !initiateLists || initiateLists.includes(name))
        .filter(({ name }) =>
          deriveSpellStepsForClass(feat, name).every(({ count, chooseFilter }) => {
            const matches = createFeatSpellMatcher(chooseFilter, matchesClass, undefined, true)
            let eligible = 0
            return (spells as Spell5e[]).some((spell) => matches(spell) && ++eligible === count)
          }),
        )
        .map(({ name }) => name),
    )
  }, [
    activeCharacter,
    calculation,
    coreSpellSetup,
    currentStep,
    feat,
    matchesClass,
    optionTarget,
    spells,
  ])
  const openingValue = getStepValue(
    openingWizard.stepSels,
    openingWizard.steps.indexOf(currentStep),
  )
  const savedPicks = Array.isArray(openingValue) ? openingValue : []
  const selectedElsewhere = useMemo(() => {
    const keys = new Set<string>()
    allSteps.forEach((step, index) => {
      const selected = stepSels[index]
      if (index !== stepIndex && step.kind === 'spells' && Array.isArray(selected)) {
        for (const reference of selected) keys.add(getSpellReferenceKey(reference))
      }
    })
    return keys
  }, [allSteps, stepSels, stepIndex])

  const setSingle = useCallback((idx: number, val: string) => {
    setWizard((prev) => ({ ...prev, stepSels: { ...prev.stepSels, [idx]: val } }))
  }, [])

  const chooseInheritedList = (value: string) => {
    setWizard((previous) => {
      if (previous.stepSels[inheritedListStep] === value) return previous
      const stepSels = { ...previous.stepSels, [inheritedListStep]: value }
      previous.steps.forEach((step, index) => {
        if (step.kind === 'spells') delete stepSels[index]
      })
      return { ...previous, stepSels, unassignedSpells: [] }
    })
  }

  const chooseFeatVariant = (variant: string) => {
    if (additionalClassicCount === undefined) return
    setWizard((previous) => {
      if (previous.stepSels[0] === variant) return previous
      const steps = deriveClassicBackgroundSetupSteps(feat, additionalClassicCount, variant)
      const abilityIndex = previous.steps.findIndex((step) => step.kind === 'spellcastingAbility')
      const newAbilityIndex = steps.findIndex((step) => step.kind === 'spellcastingAbility')
      const stepSels: StepSelections = { 0: variant }
      if (abilityIndex >= 0 && newAbilityIndex >= 0)
        stepSels[newAbilityIndex] = previous.stepSels[abilityIndex]
      const cantrip = previous.steps.findIndex(
        (step) => step.kind === 'spells' && step.chooseFilter.startsWith('level=0'),
      )
      if (cantrip >= 0) stepSels[cantrip] = previous.stepSels[cantrip]
      return { steps, stepSels, unassignedSpells: [] }
    })
  }

  const toggleMulti = useCallback((idx: number, val: string, limit: number) => {
    setWizard((prev) => {
      const current = Array.isArray(prev.stepSels[idx]) ? (prev.stepSels[idx] as string[]) : []
      if (current.includes(val))
        return { ...prev, stepSels: { ...prev.stepSels, [idx]: current.filter((v) => v !== val) } }
      if (current.length >= limit) return prev
      const isSpell = prev.steps[idx]?.kind === 'spells'
      const key = getSpellReferenceKey(val)
      if (
        isSpell &&
        prev.steps.some((step, index) => {
          const selected = prev.stepSels[index]
          return (
            step.kind === 'spells' &&
            Array.isArray(selected) &&
            selected.some((reference) => getSpellReferenceKey(reference) === key)
          )
        })
      )
        return prev
      return {
        ...prev,
        stepSels: { ...prev.stepSels, [idx]: [...current, val] },
        unassignedSpells: isSpell
          ? prev.unassignedSpells.filter((reference) => getSpellReferenceKey(reference) !== key)
          : prev.unassignedSpells,
      }
    })
  }, [])

  const handleClassChosen = useCallback(
    (className: string, stepIdx: number) => {
      const spellSteps = deriveSpellStepsForClass(feat, className).map(
        (step): FeatOptionStep => ({
          kind: 'spells',
          ...step,
        }),
      )
      setWizard((prev) => {
        if (prev.stepSels[stepIdx] === className) return prev
        const before = prev.steps.slice(0, stepIdx + 1)
        const after = prev.steps.slice(stepIdx + 1).filter((s) => s.kind !== 'spells')
        const steps = [...before, ...spellSteps, ...after]
        const stepSels: StepSelections = { [stepIdx]: className }
        for (let index = 0; index < steps.length; index++) {
          if (index === stepIdx || steps[index].kind === 'spells') continue
          const oldIndex = prev.steps.indexOf(steps[index])
          if (oldIndex >= 0 && prev.stepSels[oldIndex] !== undefined) {
            stepSels[index] = prev.stepSels[oldIndex]
          }
        }
        return { steps, stepSels, unassignedSpells: [] }
      })
    },
    [feat],
  )

  const buildSelections = useCallback((): FeatOptionSelections => {
    const result: FeatOptionSelections = {
      ...(ownedExpertise ? initialSelections : {}),
      ...(validatedFixedSpellcastingClass && !alignmentRule
        ? { spellcastingClass: validatedFixedSpellcastingClass }
        : {}),
      ...(selectedInheritedList && {
        spellListOwner: selectedInheritedList.focusKey,
        spellcastingClass: selectedInheritedList.list.label,
      }),
    }
    if (ownedExpertise)
      for (const step of allSteps) {
        if (step.kind === 'proficiency') delete result[step.domain]
        else if (step.kind === 'expertise') delete result.expertiseSkill
        else if (step.kind === 'abilityScore') delete result.abilityScore
        else if (step.kind === 'optionalFeature') delete result.optionalFeature
        else if (step.kind === 'spells') delete result.spells
      }
    const skills: string[] = []
    const languages: string[] = []
    const tools: string[] = []
    const weapons: string[] = []
    const spellKeys: string[] = []

    for (let i = 0; i < allSteps.length; i++) {
      const step = allSteps[i]
      const val = getStepValue(stepSels, i)
      switch (step.kind) {
        case 'spellcastingClass':
          if (typeof val === 'string') result.spellcastingClass = val
          break
        case 'featVariant':
          if (typeof val === 'string' && step.options.includes(val)) result.featVariant = val
          break
        case 'spellcastingAbility':
          if (typeof val === 'string' && step.from.includes(val))
            result.spellcastingAbility = val as FeatOptionSelections['spellcastingAbility']
          break
        case 'spells':
          if (Array.isArray(val)) spellKeys.push(...val)
          break
        case 'proficiency': {
          const picks = Array.isArray(val) ? val : []
          if (step.includesTools) {
            skills.push(...picks.filter((pick) => !isToolPick(pick)))
            tools.push(
              ...picks
                .filter(isToolPick)
                .map((name) => name.slice(SKILLED_TOOL_PICK_PREFIX.length)),
            )
          } else if (step.domain === 'skills') skills.push(...picks)
          else if (step.domain === 'languages') languages.push(...picks)
          else if (step.domain === 'tools') tools.push(...picks)
          else if (step.domain === 'weapons') weapons.push(...picks)
          break
        }
        case 'abilityScore':
          if (typeof val === 'string') result.abilityScore = val
          break
        case 'weaponMastery':
          if (typeof val === 'string') result.weaponMastery = val
          break
        case 'optionalFeature':
          if (typeof val === 'string') result.optionalFeature = val
          break
        case 'optionalFeatures':
          if (Array.isArray(val)) result.optionalFeatures = val
          break
        case 'maneuverAbility':
          if (val === 'str' || val === 'dex') result.maneuverAbility = val
          break
        case 'expertise':
          if (typeof val === 'string') result.expertiseSkill = val
          break
      }
    }

    if (spellKeys.length > 0) {
      const remaining = new Map(
        spellKeys.map((reference) => [getSpellReferenceKey(reference), reference]),
      )
      result.spells = []
      for (const reference of initialSelections?.spells ?? []) {
        const key = getSpellReferenceKey(reference)
        const selected = remaining.get(key)
        if (selected !== undefined) {
          result.spells.push(selected)
          remaining.delete(key)
        }
      }
      result.spells.push(...remaining.values())
    }
    if (skills.length > 0) result.skills = skills
    if (languages.length > 0) result.languages = languages
    if (tools.length > 0) result.tools = tools
    if (weapons.length > 0) result.weapons = weapons
    if (classicRitualCaster && ritualBook.copies.length) result.ritualBookSpells = ritualBook.copies
    const currentFollowUps = followUps.filter(({ parent }) =>
      result.optionalFeatures?.some(
        (reference) => getSpellReferenceKey(reference) === getSpellReferenceKey(parent),
      ),
    )
    if (currentFollowUps.length) result.optionalFeatureFollowUps = currentFollowUps
    if (homebrewSpellBlocks.length) {
      const packageIndex = allSteps.findIndex((step) => step.kind === 'homebrewSpellBlock')
      const activeBlock =
        packageIndex >= 0 ? String(stepSels[packageIndex] ?? '') : homebrewSpellBlocks[0].id
      const block = {
        id: activeBlock,
        label: homebrewSpellBlocks.find(({ id }) => id === activeBlock)?.label,
        ...(result.abilityScore && { abilityScore: result.abilityScore }),
        ...(result.spellcastingAbility && { spellcastingAbility: result.spellcastingAbility }),
        choices: [
          ...(blockDrafts.find(({ id }) => id === activeBlock)?.choices ?? []).filter(
            (choice) =>
              !allSteps.some((step) => step.kind === 'spells' && step.declarationId === choice.id),
          ),
          ...allSteps.flatMap((step, index) =>
            step.kind === 'spells' &&
            step.declarationId &&
            Array.isArray(stepSels[index]) &&
            stepSels[index].length
              ? [{ id: step.declarationId, spells: stepSels[index] as string[] }]
              : [],
          ),
        ],
      }
      const blocks = [...blockDrafts.filter(({ id }) => id !== activeBlock), block]
      return {
        homebrewSpellSelections: { activeBlock, blocks },
        deriveGrantsFromHomebrew: true,
        ...(blocks.some(({ abilityScore }) => abilityScore) && {
          deriveAbilityFromHomebrew: true as const,
        }),
      }
    }
    return result
  }, [
    allSteps,
    stepSels,
    validatedFixedSpellcastingClass,
    alignmentRule,
    ownedExpertise,
    initialSelections,
    classicRitualCaster,
    followUps,
    ritualBook.copies,
    selectedInheritedList,
    homebrewSpellBlocks,
    blockDrafts,
  ])

  const chooseHomebrewSpellBlock = (id: string) => {
    const selections = buildSelections().homebrewSpellSelections
    const blocks =
      selections?.blocks.filter(
        (block) =>
          block.id && (block.abilityScore || block.spellcastingAbility || block.choices.length),
      ) ?? blockDrafts
    setBlockDrafts(blocks)
    const steps = deriveFeatOptionSteps(
      feat,
      activeCharacter ? getTotalCharacterLevel(activeCharacter) : 1,
      id,
    )
    setWizard({
      steps,
      ...seedStepSelections(
        steps,
        { homebrewSpellSelections: { activeBlock: id, blocks } },
        rawSpellLookup,
        matchesClass,
        homebrewSpellBlocks
          .find((block) => block.id === id)
          ?.choices.filter(
            ({ descriptor }) =>
              (descriptor?.level ?? 0) >
              (activeCharacter ? getTotalCharacterLevel(activeCharacter) : 1),
          )
          .map(({ id }) => id),
      ),
    })
    setStepIndex(0)
  }

  const isLast = stepIndex === allSteps.length - 1
  const stepValue = getStepValue(stepSels, stepIndex)
  const spellReferencesToCheck = isLast
    ? (getHomebrewSpellSetup(
        feat,
        buildSelections(),
        activeCharacter ? getTotalCharacterLevel(activeCharacter) : 1,
      )?.options.spells ??
      buildSelections().spells ??
      [])
    : currentStep?.kind === 'spells' && Array.isArray(stepValue)
      ? stepValue
      : []
  const hasMissingSpell = spellReferencesToCheck.some(
    (reference) =>
      !parseSpellReference(reference).source || !resolveSpellReference(reference, rawSpellLookup),
  )
  const canSaveOnlyBook =
    isLast && classicRitualCaster && isRitualBookOnlyEdit(initialSelections, buildSelections())
  const currentValue = getStepValue(stepSels, stepIndex)
  const optionalFeatureSelections =
    currentStep?.kind === 'optionalFeatures' && Array.isArray(currentValue) ? currentValue : []
  const currentFollowUps = effectiveCharacter
    ? optionalFeatureSelections.flatMap((parent) => {
        const rulesCatalogs = calculation?.classChoices.catalogs
        const rule = scopeInvocationFollowUpToExchange(
          effectiveCharacter,
          getOptionalFeatureFollowUp(effectiveCharacter, parent, rulesCatalogs),
          repairFollowUp
            ? getFeatOptionReplacementFor(parent, repairFollowUp.replacements)
            : undefined,
          rulesCatalogs,
        )
        return rule ? [rule] : []
      })
    : []
  const missingOptions = optionalFeatureSelections.filter(
    (ref) =>
      !optionalFeatPool.some(
        ({ reference }) => getSpellReferenceKey(reference) === getSpellReferenceKey(ref),
      ),
  )
  const canAdvance =
    !!currentStep &&
    (!inheritedRule || !!inheritedAbility) &&
    (inheritedRule?.kind !== 'adept' ||
      !!resolveAdeptSpell(inheritedRule, buildSelections(), calculation?.lookups.primary)) &&
    validSkilledSelections &&
    (!isLast || validateFeatProficiencySelections(proficiencyPools, buildSelections())) &&
    (!ownedExpertise ||
      (!isLast && currentStep.kind !== 'expertise') ||
      allSteps.every(
        (step, index) =>
          step.kind !== 'expertise' ||
          expertisePool.includes(
            String(stepSels[index] ?? '')
              .trim()
              .toLowerCase(),
          ),
      )) &&
    isStepComplete(currentStep, stepSels, stepIndex) &&
    (!(inheritedListRule || alignmentRule || increasedAbilityCasting) ||
      ((!inheritedListRule || !!selectedInheritedList) &&
        (!alignmentRule || !!alignmentList) &&
        (!isLast ||
          (!!effectiveCharacter &&
            !!optionTarget &&
            !!resolveCoreFeatSpellCasting(
              effectiveCharacter,
              optionTarget,
              feat,
              {
                ...buildSelections(),
                ...(hasDeclaredFeatMechanics(feat) && { deriveGrantsFromHomebrew: true as const }),
              },
              calculation?.lookups.primary,
            )?.complete)))) &&
    ((currentStep.kind !== 'weaponMastery' && !isLast) || masteryStep < 0 || !!weaponMastery) &&
    missingOptions.length === 0 &&
    currentFollowUps.every(
      (rule) =>
        resolveOptionalFeatureFollowUp(
          rule,
          followUps.find(
            ({ parent }) => getSpellReferenceKey(parent) === getSpellReferenceKey(rule.parent),
          ),
        )?.complete,
    ) &&
    (!isLast ||
      !allSteps.some(({ kind }) => kind === 'optionalFeatures') ||
      (!!effectiveCharacter &&
        !!getFeatOptionalFeatureSetup(
          effectiveCharacter,
          feat,
          buildSelections(),
          calculation?.classChoices.catalogs,
          calculation?.abilityScores.total,
        )?.complete)) &&
    (!hasMissingSpell || canSaveOnlyBook) &&
    (!isLast ||
      (!ritualBookListChanged &&
        !ritualBookOverlap &&
        unassignedSpells.length === 0 &&
        allSteps.every((step, index) => isStepComplete(step, stepSels, index))))

  const handleNext = useCallback(() => {
    if (!canAdvance) return
    if (!isLast) {
      setStepIndex((i) => i + 1)
    } else if (canConfirmDraft()) {
      if (hasDeclaredFeatMechanics(feat)) {
        const match = feats.filter((row) => getFeatSelectionKey(row) === getFeatSelectionKey(feat))
        if (
          !activeCharacter ||
          !isHomebrewFeatEnabled(
            activeCharacter,
            feat.source,
            calculation?.classChoices.catalogs?.sourceCatalog,
          ) ||
          match.length !== 1 ||
          !hasDeclaredFeatMechanics(match[0]) ||
          match[0].sourceIdentityConflict ||
          JSON.stringify(match[0].ability) !== JSON.stringify(feat.ability)
        ) {
          toast.info(
            'This feat changed while setup was open. Reopen it to use the current choices.',
          )
          return
        }
      }
      onFinish(buildSelections())
    }
  }, [
    canAdvance,
    isLast,
    canConfirmDraft,
    activeCharacter,
    feat,
    feats,
    buildSelections,
    onFinish,
    calculation?.classChoices.catalogs?.sourceCatalog,
  ])

  const handleOpenChange = useCallback(
    (isOpen: boolean) => {
      if (!isOpen) onDismiss?.()
      onOpenChange(isOpen)
    },
    [onOpenChange, onDismiss],
  )

  const missingAlignment = !!alignmentRule && !alignmentList
  if (!currentStep || fixedSpellMissing || missingAlignment) {
    const savedChoices = [
      [
        'Saved spell packages',
        initialSelections?.homebrewSpellSelections?.blocks
          .map(
            (block) =>
              `${block.label ?? 'Saved package'}: ${[block.abilityScore, block.spellcastingAbility, ...block.choices.flatMap(({ spells }) => spells)].filter(Boolean).join(', ')}`,
          )
          .join('; '),
      ],
      ['Spellcasting class', initialSelections?.spellcastingClass],
      [
        'Spellcasting ability',
        initialSelections?.spellcastingAbility &&
          ABILITY_ABBREV_TO_TITLE[initialSelections.spellcastingAbility],
      ],
      [
        'Spells',
        initialSelections?.spells
          ?.map((reference) => {
            const { name, source } = parseSpellReference(reference)
            return `${name}${source ? ` (${source})` : ''}`
          })
          .join(', '),
      ],
      ['Skills', initialSelections?.skills?.join(', ')],
      ['Languages', initialSelections?.languages?.join(', ')],
      ['Tools', initialSelections?.tools?.join(', ')],
      ['Weapons', initialSelections?.weapons?.join(', ')],
      ['Mastered weapon', initialSelections?.weaponMastery],
      [
        'Ability score',
        initialSelections?.abilityScore
          ? (ABILITY_ABBREV_TO_TITLE[initialSelections.abilityScore] ??
            initialSelections.abilityScore)
          : undefined,
      ],
      ['Optional feature', initialSelections?.optionalFeature],
      [
        initialSelections?.maneuverAbility ? 'Maneuvers' : 'Options',
        initialSelections?.optionalFeatures?.join(', '),
      ],
      ['Selected benefit', initialSelections?.featVariant],
      ['Expertise', initialSelections?.expertiseSkill],
    ].filter(([, value]) => value)

    return (
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Configure: {feat.name}</DialogTitle>
            <DialogDescription>
              {fixedSpellMissing
                ? 'The spell required by this feat is unavailable in the current sources.'
                : missingAlignment
                  ? 'Choose an alignment in Details, then reopen this feat setup.'
                  : `Current rules for ${feat.name} (${feat.source}) have no setup choices.`}
            </DialogDescription>
          </DialogHeader>
          {savedChoices.length > 0 && (
            <>
              <p className="text-sm text-muted-foreground">
                {fixedSpellMissing
                  ? 'Your choices are saved. Restore the spell’s source data to use this feat’s spell.'
                  : missingAlignment
                    ? 'Your choices are saved while the alignment is unset.'
                    : 'Your saved setup and its benefits are unchanged. Cancel to keep them, then reopen setup after restoring the rules to edit your choices.'}
              </p>
              <dl className="max-h-64 space-y-2 overflow-y-auto text-sm">
                {savedChoices.map(([label, value]) => (
                  <div key={label}>
                    <dt className="font-medium">{label}</dt>
                    <dd className="text-muted-foreground">{value}</dd>
                  </div>
                ))}
              </dl>
              {onClear && (
                <p className="text-sm text-muted-foreground">
                  Clearing removes all choices above and only the benefits owned by this setup; the
                  feat remains on your character.
                </p>
              )}
              {clearDisabledReason && <p role="status">{clearDisabledReason}</p>}
            </>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => handleOpenChange(false)}>
              Cancel
            </Button>
            {savedChoices.length > 0 && onClear && (
              <Button
                variant="destructive"
                disabled={!!clearDisabledReason}
                onClick={clearCurrentDraft}
              >
                Clear saved setup
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <MagicWand className="h-5 w-5 text-primary" weight="duotone" />
            <DialogTitle>Configure: {feat.name}</DialogTitle>
          </div>
          <DialogDescription>
            Step {stepIndex + 1} of {allSteps.length} — complete the choices granted by this feat.
          </DialogDescription>
          {inheritedRule && (
            <p className="text-sm text-muted-foreground">
              {inheritedAbility
                ? `Uses ${ABILITY_ABBREV_TO_TITLE[inheritedAbility]} from ${inheritedRule.parent.name}.`
                : `Complete the matching ${inheritedRule.parent.name} setup to configure this feat.`}
            </p>
          )}
        </DialogHeader>

        {allSteps.length > 1 && (
          <div className="flex items-center gap-1.5 pt-1">
            {allSteps.map((step, i) => (
              <div
                key={step.label}
                className={cn(
                  'rounded-full transition-all',
                  i === stepIndex
                    ? 'h-2 w-4 bg-primary'
                    : i < stepIndex
                      ? 'h-2 w-2 bg-primary/50'
                      : 'h-2 w-2 bg-border',
                )}
              />
            ))}
          </div>
        )}

        <div className="py-2">
          {initialSelections?.homebrewSpellSelections &&
            !homebrewSpellBlocks.some(
              ({ id }) => id === initialSelections.homebrewSpellSelections?.activeBlock,
            ) && (
              <p role="status" className="mb-3 text-sm text-muted-foreground">
                Your saved spell package is unavailable or has changed. Choose a current package to
                configure it. Previous choices stay saved for exact restoration.
              </p>
            )}
          {unassignedSpells.length > 0 && (
            <div className="mb-4 space-y-2 rounded-md border p-3" role="status">
              <p className="text-sm font-medium">Saved spells need attention</p>
              <p className="text-sm text-muted-foreground">
                These saved choices could not be placed in the current spell steps. Restore their
                rules and select them in a matching step, or remove them before finishing.
              </p>
              {unassignedSpells.map((reference) => {
                const parsed = parseSpellReference(reference)
                const label = `${parsed.name}${parsed.source ? ` (${parsed.source})` : ''}`
                return (
                  <div key={reference} className="flex items-center justify-between gap-2 text-sm">
                    <span>{label}</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Remove saved choice: ${label}`}
                      onClick={() =>
                        setWizard((prev) => ({
                          ...prev,
                          unassignedSpells: prev.unassignedSpells.filter(
                            (value) => value !== reference,
                          ),
                        }))
                      }
                    >
                      Remove
                    </Button>
                  </div>
                )
              })}
            </div>
          )}
          {currentStep.kind === 'homebrewSpellBlock' && (
            <SpellcastingClassStep
              step={currentStep}
              value={typeof currentValue === 'string' ? currentValue : ''}
              onChange={chooseHomebrewSpellBlock}
              placeholder="Choose a spell package…"
            />
          )}
          {currentStep.kind === 'spellcastingClass' && (
            <SpellcastingClassStep
              step={currentStep}
              value={typeof currentValue === 'string' ? currentValue : ''}
              onChange={(v) => handleClassChosen(v, stepIndex)}
              disabled={!!validatedFixedSpellcastingClass}
              eligibleLists={eligibleLists}
            />
          )}
          {currentStep.kind === 'featVariant' && (
            <SpellcastingClassStep
              step={currentStep}
              value={typeof currentValue === 'string' ? currentValue : ''}
              onChange={chooseFeatVariant}
            />
          )}
          {currentStep.kind === 'spellListOwner' && (
            <SpellcastingClassStep
              step={{
                kind: 'spellcastingClass',
                label: currentStep.label,
                classOptions: inheritedLists.map(({ focusKey, list, label, ability }) => ({
                  name: focusKey,
                  label: `${list.label} · ${ABILITY_ABBREV_TO_TITLE[ability] ?? ability} · ${label}`,
                })),
              }}
              value={selectedInheritedList?.focusKey ?? ''}
              placeholder="Select the granting feat…"
              onChange={chooseInheritedList}
            />
          )}
          {currentStep.kind === 'spells' && (
            <SpellPickStep
              step={
                selectedInheritedList
                  ? {
                      ...currentStep,
                      chooseFilter: `${currentStep.chooseFilter}|class=${selectedInheritedList.list.name}`,
                    }
                  : currentStep
              }
              selected={Array.isArray(currentValue) ? currentValue : []}
              savedPicks={savedPicks}
              onToggle={(id) => toggleMulti(stepIndex, id, currentStep.count)}
              spells={spells as Spell5e[]}
              savedSpells={savedSpells}
              selectedElsewhere={selectedElsewhere}
              spellLookup={rawSpellLookup}
              matchesClass={matchesClass}
            />
          )}
          {currentStep.kind === 'spells' &&
            classicRitualCaster &&
            activeCharacter &&
            typeof ritualBookList === 'string' && (
              <RitualBookEditor
                character={activeCharacter}
                feat={feat}
                spellcastingClass={ritualBookList}
                spells={spells as Spell5e[]}
                startingSpells={startingRituals}
                copies={ritualBook.copies}
                previousListCopies={
                  normalizeKey(ritualBookList) !==
                  normalizeKey(initialSelections?.spellcastingClass ?? '')
                    ? initialSelections?.ritualBookSpells
                    : undefined
                }
                changedList={ritualBookListChanged}
                onChange={(copies) => setRitualBook({ spellcastingClass: ritualBookList, copies })}
              />
            )}
          {currentStep.kind === 'proficiency' && (
            <ProficiencyPickStep
              step={currentStep}
              selected={Array.isArray(currentValue) ? currentValue : []}
              savedPicks={savedPicks}
              onToggle={(name) => toggleMulti(stepIndex, name, currentStep.count)}
              languages={languages}
              skillNames={skillNames}
              eligiblePicks={skilledPool}
              toolNames={
                currentStep.domain === 'tools' ? proficiencyPools.tools : skilledAuthority?.toolPool
              }
              weaponNames={proficiencyPools.weapons}
            />
          )}
          {currentStep.kind === 'weaponMastery' && (
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">
                You can change this weapon after a Long Rest.
              </p>
              {currentValue && !weaponMastery && (
                <p role="status" className="text-sm">
                  The saved weapon is currently unavailable.
                </p>
              )}
              <Select
                value={weaponMastery ? `${weaponMastery.name}|${weaponMastery.source}` : ''}
                onValueChange={(reference) => setSingle(stepIndex, reference)}
                disabled={!weaponMasteryPool.length}
              >
                <SelectTrigger aria-label="Mastered weapon">
                  <SelectValue
                    placeholder={
                      weaponMasteryPool.length ? 'Choose a weapon' : 'No eligible weapons available'
                    }
                  />
                </SelectTrigger>
                <SelectContent>
                  {weaponMasteryPool.map((item) => {
                    const reference = `${item.name}|${item.source}`
                    return (
                      <SelectItem key={reference} value={reference}>
                        {item.name} ({item.source}) · {item.mastery?.[0].split('|')[0]}
                      </SelectItem>
                    )
                  })}
                </SelectContent>
              </Select>
            </div>
          )}
          {currentStep.kind === 'optionalFeatures' && (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">{currentStep.label}</p>
              {repairFollowUp && (
                <p className="text-sm text-muted-foreground">
                  Exchange this option at an eligible level gain.
                </p>
              )}
              {missingOptions.map((reference) => (
                <Button
                  type="button"
                  key={reference}
                  size="sm"
                  variant="ghost"
                  onClick={() => toggleMulti(stepIndex, reference, currentStep.count)}
                >
                  Remove unavailable option {reference}
                </Button>
              ))}
              {!optionalFeatPool.length && (
                <p role="status" className="text-sm">
                  No options are available in the current sources.
                </p>
              )}
              <div className="max-h-64 overflow-y-auto divide-y divide-border rounded-md border">
                {optionalFeatPool.map((feature) => {
                  const saved = optionalFeatureSelections.find(
                    (reference) =>
                      getSpellReferenceKey(reference) === getSpellReferenceKey(feature.reference),
                  )
                  const checked = !!saved
                  const taken = optionalFeatureSelections.some(
                    (ref) => getSpellNameKey(ref) === getSpellNameKey(feature.reference),
                  )
                  return (
                    <label
                      key={feature.reference}
                      className="flex items-center gap-3 px-3 py-2 text-sm"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={
                          !!repairFollowUp ||
                          (!checked &&
                            (taken || optionalFeatureSelections.length >= currentStep.count))
                        }
                        onChange={() =>
                          toggleMulti(stepIndex, saved ?? feature.reference, currentStep.count)
                        }
                      />
                      <span className="flex-1">{feature.name}</span>
                      <Badge variant="outline">{feature.source}</Badge>
                    </label>
                  )
                })}
              </div>
              {currentFollowUps.map((followUp) => {
                const { parent } = followUp
                const key = getSpellReferenceKey(parent)
                return (
                  <OptionalFeatureFollowUpFields
                    key={key}
                    label={parseSpellReference(parent).name}
                    followUp={followUp}
                    value={followUps.find((row) => getSpellReferenceKey(row.parent) === key)}
                    onChange={(next) =>
                      setFollowUps((saved) => [
                        ...saved.filter((row) => getSpellReferenceKey(row.parent) !== key),
                        next,
                      ])
                    }
                  />
                )
              })}
            </div>
          )}
          {(currentStep.kind === 'abilityScore' ||
            currentStep.kind === 'spellcastingAbility' ||
            currentStep.kind === 'maneuverAbility') && (
            <AbilityScoreStep
              feat={feat}
              step={
                currentStep.kind === 'abilityScore' &&
                (masteryAbility || proficiencyPools.abilities)
                  ? {
                      ...currentStep,
                      from: masteryAbility
                        ? [masteryAbility]
                        : (proficiencyPools.abilities ?? currentStep.from),
                    }
                  : currentStep.kind === 'spellcastingAbility' && establishedCastingAbility
                    ? { ...currentStep, from: [establishedCastingAbility] }
                    : currentStep
              }
              value={typeof currentValue === 'string' ? currentValue : ''}
              onChange={(v) => setSingle(stepIndex, v)}
            />
          )}
          {currentStep.kind === 'optionalFeature' && (
            <OptionalFeatureStep
              step={currentStep}
              value={typeof currentValue === 'string' ? currentValue : ''}
              onChange={(v) => setSingle(stepIndex, v)}
              optionalFeatures={optionalfeatures as OptionalFeatureLike[]}
            />
          )}
          {currentStep.kind === 'expertise' && (
            <ExpertiseStep
              step={currentStep}
              value={typeof currentValue === 'string' ? currentValue : ''}
              onChange={(v) => setSingle(stepIndex, v)}
              proficientSkillNames={ownedExpertise ? expertisePool : localExpertisePool}
              strict={ownedExpertise}
              skillNames={skillNames}
            />
          )}
        </div>

        <DialogFooter className="flex items-center gap-2 sm:justify-between">
          <Button
            variant="ghost"
            size="sm"
            disabled={stepIndex === 0}
            onClick={() => setStepIndex((i) => i - 1)}
            className="gap-1.5"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back
          </Button>
          {(ownedExpertise ||
            fixedBackgroundSpells ||
            arcanaCasting ||
            coreRule?.kind === 'fixed-ability' ||
            coreRule?.kind === 'fixed-list' ||
            alignmentRule ||
            increasedAbilityCasting) &&
            Object.keys(initialSelections ?? {}).length > 0 &&
            onClear && (
              <Button
                variant="destructive"
                size="sm"
                disabled={!!clearDisabledReason}
                title={clearDisabledReason}
                onClick={clearCurrentDraft}
              >
                Clear saved setup
              </Button>
            )}
          <Button size="sm" disabled={!canAdvance} onClick={handleNext} className="gap-1.5">
            {isLast ? (
              <>
                <Check className="h-3.5 w-3.5" />
                Finish
              </>
            ) : (
              <>
                Next
                <ArrowRight className="h-3.5 w-3.5" />
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
})
