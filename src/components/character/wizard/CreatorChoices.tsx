import { useCallback, useRef, useState } from 'react'
import { useStore } from 'zustand'
import { FeatOptionsModal } from '@/components/modals/FeatOptionsModal'
import { FeatSelectionModal } from '@/components/modals/FeatSelectionModal'
import { SpellSelectionModal } from '@/components/modals/SpellSelectionModal'
import { Button } from '@/components/ui/button'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useFeatProvenanceMutations } from '@/hooks/character/useFeatProvenanceMutations'
import { useLanguageChoiceMutations } from '@/hooks/character/useLanguageChoiceMutations'
import { useSpellProfileMutations } from '@/hooks/character/useSpellProfileMutations'
import { useFilteredGameData } from '@/hooks/data/useFilteredGameData'
import { useRetainedToolProficiencyPools } from '@/hooks/data/useGameData'
import { useRouteFocusTarget } from '@/hooks/ui/useRouteFocusTarget'
import { isArcanaCastingFeat } from '@/lib/5etools/arcanaFeatSpellRules'
import { hasFeatOptions } from '@/lib/5etools/parsers/featOptions'
import { resolveSpellReference } from '@/lib/5etools/spellResolvers'
import { resolveCurrentOriginFeatChoicePool } from '@/lib/calculations/featChoices'
import { getNativeRacialSpellOwners } from '@/lib/calculations/nativeRacialSpells'
import { buildPrerequisiteSnapshot } from '@/lib/calculations/prerequisites'
import { updateOriginProficiencyChoice } from '@/lib/character/commands/creatorProficiencyChoices'
import type { FeatOptionTarget } from '@/lib/character/commands/featCommandIdentity'
import { getFeatChoiceSelectedRefs } from '@/lib/character/commands/featCommandSupport'
import { formatProficiencyLabel } from '@/lib/displayLabels'
import { getFixedSpellcastingClass } from '@/lib/featGrants'
import {
  getFeatSelectionKey,
  isExactOriginFeatChoice,
} from '@/lib/provenance/featSelectionIdentity'
import { normalizeKey } from '@/lib/provenance/normalization'
import { isRevisedHumanFeatAddress } from '@/lib/provenance/revisedHumanFeatIdentity'
import { NativeRacialSpellControls } from '@/pages/spells/components/NativeRacialSpellControls'
import { useCharacterEditingStore } from '@/store/characterEditingContext'
import { useGameDataStore } from '@/store/gameDataStore'
import { toast } from '@/store/notificationToast'
import type { Feat5e } from '@/types/5etools'
import type { Character, FeatOptionSelections } from '@/types/character'
import { useChoiceDetails } from '../ChoiceDetails'
import { CreatorChoicePill, CreatorSpellPills, RaceChoiceRow } from '../RaceChoiceRow'
import { ChoiceDropdown } from '../WorkbenchChoiceSelect'
import {
  type CreatorChoiceScope,
  getCreatorChoiceGroups,
  getCreatorFeatSetupStatus,
  getCreatorRaceProficiencyReader,
  getCreatorRacialSpellOptions,
} from './creatorChoiceGroups'

const workbenchProficiencyCopy = {
  skills: { title: 'Skill Proficiency', placeholder: 'Choose skill' },
  languages: { title: 'Language Proficiency', placeholder: 'Choose language' },
  tools: { title: 'Tool Proficiency', placeholder: 'Choose tool' },
}

export function CreatorChoices({
  scope,
  groups,
  laterOriginDraft,
  editFeatsHere = true,
  hideSpellTagRemoval = false,
  focusedChoiceId,
  focusedRacialAbilityId,
  exactChoiceId,
  captureLanguageHistory = true,
  initialFeatChoiceId,
  exactRacialSpell,
  onDirectPickerClose,
}: {
  scope: CreatorChoiceScope
  groups?: ReturnType<typeof getCreatorChoiceGroups>
  laterOriginDraft?: Character
  editFeatsHere?: boolean
  hideSpellTagRemoval?: boolean
  focusedChoiceId?: string
  focusedRacialAbilityId?: string
  exactChoiceId?: string
  captureLanguageHistory?: boolean
  initialFeatChoiceId?: string
  exactRacialSpell?: { profileId: string; choiceId?: string; control?: 'suite' | 'ability' }
  onDirectPickerClose?: () => void
}) {
  const store = useCharacterEditingStore()
  const showDetails = useChoiceDetails()
  const [slotSelections, setSlotSelections] = useState<Record<string, (string | undefined)[]>>({})
  const character = useStore(store, (state) => state.activeCharacter)
  const context = useCharacterCalculationContext(character)
  const gameData = useGameDataStore((state) => state.gameData)
  const pickerOpening = useRef({ character, gameData })
  const rules = useFilteredGameData()
  const retainedToolPools = useRetainedToolProficiencyPools()
  const readAdditionalSkills = useCallback(
    (draft: Character, feats: readonly Feat5e[]) =>
      laterOriginDraft
        ? getCreatorRaceProficiencyReader(
            draft,
            laterOriginDraft,
            feats,
            useGameDataStore.getState().gameData,
          )('skills')
        : [],
    [laterOriginDraft],
  )
  const readAdditionalTools = useCallback(
    (draft: Character, feats: readonly Feat5e[]) =>
      laterOriginDraft
        ? getCreatorRaceProficiencyReader(
            draft,
            laterOriginDraft,
            feats,
            useGameDataStore.getState().gameData,
          )('tools')
        : [],
    [laterOriginDraft],
  )
  const featActions = useFeatProvenanceMutations(readAdditionalSkills, readAdditionalTools)
  const confirmLanguage = useLanguageChoiceMutations()
  const profiles = context?.character.spells.spellProfiles ?? []
  const spellActions = useSpellProfileMutations(profiles)
  const [featChoiceId, setFeatChoiceId] = useState(initialFeatChoiceId)
  const clearedOriginFeat = useRef<string | null>(null)
  const [featOptions, setFeatOptions] = useState<{
    feat: Feat5e
    target: FeatOptionTarget
    options?: FeatOptionSelections
  }>()
  const [spellChoice, setSpellChoice] = useState<
    { profileId: string; choiceId: string } | undefined
  >(() =>
    exactRacialSpell?.choiceId
      ? { profileId: exactRacialSpell.profileId, choiceId: exactRacialSpell.choiceId }
      : undefined,
  )
  const focus = useRouteFocusTarget<HTMLElement>(!!focusedChoiceId)
  if (!character || !context) return null
  const canConfirmBuildPicker = () => {
    if (!exactChoiceId && !exactRacialSpell) return true
    const opening = pickerOpening.current
    if (
      store.getState().activeCharacter === opening.character &&
      useGameDataStore.getState().gameData === opening.gameData
    )
      return true
    toast.info(
      'The selection or its sources changed. Reopen the picker to see the current choices.',
    )
    return false
  }

  const {
    choices: scopedChoices,
    racialProfiles: scopedProfiles,
    fixedFeatOwners: scopedFixedFeats,
    proficiencyOptions,
    toolOptionsForReplacement,
    conflictingProficiencies,
    toolPools,
    pendingChoices,
    pendingFixedFeats,
  } = groups ??
  getCreatorChoiceGroups(character, rules, scope, {
    lookups: context.lookups.primary,
    effectiveAbilityScores: context.abilityScores.total,
    effective: context.effectiveCharacter,
    authority: gameData ?? undefined,
    exactChoiceId,
    retainedToolPools,
  })
  const choices = exactRacialSpell ? [] : scopedChoices
  const fixedFeatOwners = exactRacialSpell ? [] : scopedFixedFeats
  const racialProfiles = exactRacialSpell
    ? profiles.filter(({ id }) => id === exactRacialSpell.profileId)
    : scopedProfiles
  const racialOwners = racialProfiles.length
    ? getNativeRacialSpellOwners(character, context.raceResolution)
    : null
  const activeSpell =
    spellChoice &&
    racialProfiles
      .find((row) => row.id === spellChoice.profileId)
      ?.choices?.find((row) => row.id === spellChoice.choiceId)
  const allowedSpellReferences = activeSpell
    ? new Set(getCreatorRacialSpellOptions(activeSpell, rules.spells))
    : undefined
  const openingFeat = choices.find(
    (choice) => choice.id === featChoiceId && choice.domain === 'feats',
  )
  const featPool =
    openingFeat &&
    resolveCurrentOriginFeatChoicePool(
      rules.feats,
      openingFeat,
      character,
      rules.backgrounds,
      rules.races,
    )
  const activeFeat =
    openingFeat &&
    (isExactOriginFeatChoice(openingFeat) || isRevisedHumanFeatAddress(openingFeat)) &&
    !featPool?.eligibleFeats.length
      ? undefined
      : openingFeat
  const snapshot = buildPrerequisiteSnapshot({
    character,
    effectiveAbilityScores: context.abilityScores.total,
    classChoiceFeatureCatalogs: context.classChoices.catalogs,
    classChoicePrerequisites: context.classChoices.prerequisites,
    effectiveSpellProfiles: profiles,
    featCatalog: rules.feats,
    featOriginLookups: context.lookups.primary,
    classLookup: context.lookups.raw.classesByKey,
  })
  const spellDetails = (reference: string) =>
    resolveSpellReference(reference, context.lookups.primary.spellsByKey ?? {})
  const replaceFeatSpells = (
    target: FeatOptionTarget,
    options: FeatOptionSelections,
    spells: string[],
  ) => {
    if (store.getState().activeCharacter !== character) return
    featActions.editFeatWithOptions(target, options, { ...options, spells }, rules.spells)
  }
  const saveFeatOptions = (values: FeatOptionSelections) => {
    if (
      featOptions &&
      featActions.editFeatWithOptions(
        featOptions.target,
        featOptions.options ?? {},
        values,
        rules.spells,
      )
    )
      setFeatOptions(undefined)
  }

  return (
    <div className="min-w-0">
      {choices.map((choice) => {
        const { domain, selected, chooseCount, sourceTag } = choice
        const isFocused = choice.id === focusedChoiceId
        const owner = `${sourceTag.sourceName}${sourceTag.sourceRef ? ` (${sourceTag.sourceRef})` : ''}`
        if (domain === 'feats') {
          const existing = getFeatChoiceSelectedRefs(choice)[0]
          const exactPool =
            isExactOriginFeatChoice(choice) || isRevisedHumanFeatAddress(choice)
              ? resolveCurrentOriginFeatChoicePool(
                  rules.feats,
                  choice,
                  character,
                  rules.backgrounds,
                  rules.races,
                ).eligibleFeats
              : undefined
          const selectedRules =
            existing &&
            (exactPool ?? rules.feats).find(
              (feat) => getFeatSelectionKey(feat) === getFeatSelectionKey(existing),
            )
          const target = existing && { ...existing, provenanceChoiceId: choice.id }
          const options = existing?.options
          const pending = pendingChoices.has(choice.id) && (editFeatsHere || !existing)
          const unavailable = exactPool?.length === 0
          const canChoose = !unavailable
          const controls = (
            <>
              {existing && (
                <CreatorChoicePill
                  description={existing.source}
                  action={
                    showDetails && selectedRules
                      ? {
                          label: 'View ' + existing.name + ' details',
                          onClick: () =>
                            showDetails({ ...selectedRules, entries: selectedRules.entries ?? [] }),
                        }
                      : undefined
                  }
                  remove={
                    scope === 'background'
                      ? {
                          label: `Remove ${existing.name} from Origin Feat`,
                          onClick: () => {
                            clearedOriginFeat.current = choice.id
                            featActions.removeFeatChoiceSelection(
                              choice.id,
                              existing.name,
                              existing.source,
                            )
                          },
                        }
                      : undefined
                  }
                >
                  {existing.name}
                </CreatorChoicePill>
              )}
              {canChoose && (
                <Button
                  ref={(button) => {
                    if (button && clearedOriginFeat.current === choice.id) {
                      clearedOriginFeat.current = null
                      button.focus()
                    }
                  }}
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    pickerOpening.current = { character, gameData }
                    setFeatChoiceId(choice.id)
                  }}
                >
                  {existing ? 'Change feat' : 'Choose feat'}
                </Button>
              )}
              {unavailable && (
                <p className="text-xs text-warning-foreground">
                  Restore the required sources to see eligible feats.
                </p>
              )}
              {editFeatsHere && selectedRules && hasFeatOptions(selectedRules) && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setFeatOptions({
                      feat: selectedRules,
                      target: { ...selectedRules, provenanceChoiceId: choice.id },
                      options: existing?.options,
                    })
                  }
                >
                  Edit feat options
                </Button>
              )}
            </>
          )
          return (
            <RaceChoiceRow
              key={choice.id}
              ref={isFocused ? focus.ref : undefined}
              highlighted={isFocused && focus.highlighted}
              title={scope === 'background' ? 'Origin Feat' : (existing?.name ?? 'Feat')}
              pending={pending}
              complete={
                !!selectedRules &&
                (!editFeatsHere ||
                  !hasFeatOptions(selectedRules) ||
                  (!!target &&
                    getCreatorFeatSetupStatus(
                      character,
                      context.character,
                      target,
                      selectedRules,
                      rules.feats,
                      context.classChoices.catalogs,
                      context.lookups.primary,
                      context.abilityScores.total,
                    ).complete))
              }
            >
              {editFeatsHere && (
                <CreatorSpellPills
                  spells={options?.spells}
                  resolveDetails={spellDetails}
                  onChange={
                    !hideSpellTagRemoval &&
                    target &&
                    options &&
                    !isArcanaCastingFeat(target.name, target.source)
                      ? (spells) => replaceFeatSpells(target, options, spells)
                      : undefined
                  }
                />
              )}
              {controls}
            </RaceChoiceRow>
          )
        }
        if (
          domain !== 'skills' &&
          domain !== 'languages' &&
          domain !== 'tools' &&
          domain !== 'armor' &&
          domain !== 'weapons'
        )
          return null
        const options = proficiencyOptions.get(choice.id) ?? []
        const conflicts = conflictingProficiencies.get(choice.id)?.grants
        const remainder = [...selected]
        const slots = Array.from({ length: Math.max(chooseCount, selected.length) }, (_, index) => {
          const remembered = slotSelections[choice.id]?.[index]
          const match = remainder.findIndex((name) => name === remembered)
          return match >= 0 ? remainder.splice(match, 1)[0] : undefined
        })
        for (let index = 0; index < slots.length && remainder.length > 0; index++) {
          if (!slots[index]) slots[index] = remainder.shift()
        }
        const remember = (index: number, value: string) => {
          const next = [...slots]
          next[index] = value || undefined
          setSlotSelections((current) => ({ ...current, [choice.id]: next }))
        }
        const update = (index: number, name: string, available: readonly string[]) => {
          if (
            store.getState().activeCharacter !== character ||
            useGameDataStore.getState().gameData !== gameData
          )
            return
          const previous = slots[index]
          const previousIndex = previous ? selected.indexOf(previous) : -1
          const key = normalizeKey(name)
          if (
            name &&
            (selected.some((item) => normalizeKey(item) === key) ||
              !available.some((item) => normalizeKey(item) === key))
          )
            return
          if (domain === 'languages') {
            const next = [...selected]
            if (previousIndex >= 0) next.splice(previousIndex, 1, ...(name ? [name] : []))
            else if (name) next.push(name)
            const accepted = confirmLanguage(choice, selected, next, {
              capture: captureLanguageHistory,
              additionalLanguages: laterOriginDraft
                ? getCreatorRaceProficiencyReader(
                    character,
                    laterOriginDraft,
                    rules.feats,
                  )('languages')
                : [],
            })
            if (accepted) remember(index, name)
            else toast.info('That language choice has changed. Review the available options.')
          } else {
            const result = updateOriginProficiencyChoice(
              character,
              { ...choice, domain },
              previous,
              name,
              toolPools,
              context.classChoices.catalogs,
              retainedToolPools,
            )
            if (result) {
              remember(index, name)
              void store
                .getState()
                .updateCharacter(
                  character.id,
                  { ...result.characterPatch, provenance: result.provenanceUpdate },
                  undefined,
                  result.proficiencyEdit,
                )
            }
          }
        }
        const copy =
          domain === 'skills' || domain === 'languages' || domain === 'tools'
            ? workbenchProficiencyCopy[domain]
            : undefined
        const title = copy?.title ?? formatProficiencyLabel(domain)
        const label = `${title} · ${owner}`
        const repeatedDomain = choices.some(
          (other) =>
            other.id !== choice.id &&
            other.domain === domain &&
            other.sourceTag.sourceName !== sourceTag.sourceName,
        )
        const controls = slots.map((name, index) => {
          const available =
            domain === 'tools' && name ? toolOptionsForReplacement(choice, name) : options
          return (
            <ChoiceDropdown
              // biome-ignore lint/suspicious/noArrayIndexKey: The index is the identity of a fixed choice slot.
              key={choice.id + ':' + index}
              label={chooseCount > 1 ? label + ' · Choice ' + (index + 1) : label}
              placeholder={copy?.placeholder ?? 'Choose ' + title.toLowerCase()}
              selected={name ? { value: name, label: formatProficiencyLabel(name) } : undefined}
              options={available.map((value) => ({ value, label: formatProficiencyLabel(value) }))}
              clearable
              onChange={(value) => update(index, value, available)}
            />
          )
        })
        return (
          <RaceChoiceRow
            key={choice.id}
            ref={isFocused ? focus.ref : undefined}
            highlighted={isFocused && focus.highlighted}
            title={repeatedDomain ? `${title} · ${sourceTag.sourceName}` : title}
            status={conflicts ? 'Replace a duplicate pick' : undefined}
            pending={pendingChoices.has(choice.id)}
            complete={selected.length >= chooseCount}
          >
            {controls}
          </RaceChoiceRow>
        )
      })}
      {fixedFeatOwners.map((owner) => {
        const feat = owner.data
        if (!feat) return null
        const { options } = owner
        const pending = pendingFixedFeats.has(owner.focusKey)
        const button = (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setFeatOptions({ feat, target: owner.target, options: owner.options })}
          >
            {Object.keys(options ?? {}).length ? 'Edit feat options' : 'Complete setup'}
          </Button>
        )
        return (
          <RaceChoiceRow
            key={owner.focusKey}
            title={feat.name}
            pending={pending}
            complete={
              getCreatorFeatSetupStatus(
                character,
                context.character,
                owner.target,
                feat,
                rules.feats,
                undefined,
                context.lookups.primary,
                context.abilityScores.total,
              ).complete
            }
          >
            <CreatorSpellPills
              spells={options?.spells}
              resolveDetails={spellDetails}
              onChange={
                !hideSpellTagRemoval && options && !isArcanaCastingFeat(feat.name, feat.source)
                  ? (spells) => replaceFeatSpells(owner.target, options, spells)
                  : undefined
              }
            />
            {button}
          </RaceChoiceRow>
        )
      })}
      {racialProfiles.length > 0 && (
        <NativeRacialSpellControls
          profiles={racialProfiles}
          owners={racialOwners}
          layout="workbench"
          hideSpellTagRemoval={hideSpellTagRemoval}
          focusedRacialAbilityId={focusedRacialAbilityId}
          exact={exactRacialSpell}
          onSetSuite={spellActions.setRacialSpellSuite}
          onSetAbility={spellActions.setRacialCastingAbility}
          onEditChoice={(profileId, choiceId) => {
            pickerOpening.current = { character, gameData }
            setSpellChoice({ profileId, choiceId })
          }}
          onClearChoice={spellActions.setRacialSpellChoice}
        />
      )}
      {!choices.length && !racialProfiles.length && !fixedFeatOwners.length && exactChoiceId && (
        <p className="text-sm text-muted-foreground">
          No choices are available from the current sources.
        </p>
      )}
      {activeFeat && featPool && (
        <FeatSelectionModal
          open
          onOpenChange={(open) => {
            if (!open) {
              setFeatChoiceId(undefined)
              onDirectPickerClose?.()
            }
          }}
          feats={featPool.eligibleFeats}
          maxSelections={1}
          initialFilters={featPool.initialFilters}
          initialSelectedIds={getFeatChoiceSelectedRefs(activeFeat).map(getFeatSelectionKey)}
          characterSnapshot={snapshot}
          onConfirm={([feat]) => {
            if (!feat && !exactChoiceId) return
            setFeatChoiceId(undefined)
            if (
              !feat ||
              !canConfirmBuildPicker() ||
              getFeatChoiceSelectedRefs(activeFeat).some(
                (existing) => getFeatSelectionKey(existing) === getFeatSelectionKey(feat),
              )
            ) {
              onDirectPickerClose?.()
              return
            }
            if (!featActions.resolveFeatChoiceSelection(activeFeat.id, feat)) return
            if (editFeatsHere && hasFeatOptions(feat))
              setFeatOptions({ feat, target: { ...feat, provenanceChoiceId: activeFeat.id } })
            onDirectPickerClose?.()
          }}
        />
      )}
      {featOptions && (
        <FeatOptionsModal
          open
          onOpenChange={(open) => {
            if (!open) setFeatOptions(undefined)
          }}
          feat={featOptions.feat}
          optionTarget={featOptions.target}
          initialSelections={featOptions.options}
          fixedSpellcastingClass={getFixedSpellcastingClass(
            featOptions.feat,
            featOptions.target.grantVariant,
          )}
          proficientSkillNames={context.character.proficiencies.skills}
          additionalProficientToolNames={
            laterOriginDraft ? readAdditionalTools(character, rules.feats) : undefined
          }
          additionalProficientSkillNames={
            laterOriginDraft ? readAdditionalSkills(character, rules.feats) : undefined
          }
          onDismiss={() => setFeatOptions(undefined)}
          onClear={featOptions.options ? () => saveFeatOptions({}) : undefined}
          onFinish={saveFeatOptions}
        />
      )}
      {activeSpell && spellChoice && (
        <SpellSelectionModal
          open
          onOpenChange={(open) => {
            if (!open) {
              setSpellChoice(undefined)
              onDirectPickerClose?.()
            }
          }}
          title={activeSpell.isCantrip ? 'Choose racial cantrips' : 'Choose racial spells'}
          spells={rules.spells}
          initialSelectedNames={activeSpell.selected}
          replaceSelectedSpell={
            !hideSpellTagRemoval && activeSpell.count === 1 && activeSpell.selected.length > 0
          }
          swapSingleRacialChoice={hideSpellTagRemoval && activeSpell.count === 1}
          allowedSpellReferences={allowedSpellReferences}
          classListOverrides={allowedSpellReferences}
          selectionMode="racial-choice"
          categories={[
            {
              key: 'selection',
              label: activeSpell.isCantrip ? 'cantrips' : 'spells',
              max: activeSpell.count,
              test: () => true,
            },
          ]}
          onConfirm={(selected) => {
            if (canConfirmBuildPicker())
              spellActions.setRacialSpellChoice(
                spellChoice.profileId,
                spellChoice.choiceId,
                selected,
              )
            setSpellChoice(undefined)
            onDirectPickerClose?.()
          }}
        />
      )}
    </div>
  )
}
