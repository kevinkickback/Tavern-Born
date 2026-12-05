import { useCallback, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useStore } from 'zustand'
import { FeatOptionsModal } from '@/components/modals/FeatOptionsModal'
import { FeatSelectionModal } from '@/components/modals/FeatSelectionModal'
import { SpellSelectionModal } from '@/components/modals/SpellSelectionModal'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useFeatProvenanceMutations } from '@/hooks/character/useFeatProvenanceMutations'
import { useLanguageChoiceMutations } from '@/hooks/character/useLanguageChoiceMutations'
import { useSpellProfileMutations } from '@/hooks/character/useSpellProfileMutations'
import { useFilteredGameData } from '@/hooks/data/useFilteredGameData'
import { useRouteFocusTarget } from '@/hooks/ui/useRouteFocusTarget'
import { hasFeatOptions } from '@/lib/5etools/parsers/featOptions'
import { resolveCurrentOriginFeatChoicePool } from '@/lib/calculations/featChoices'
import { getNativeRacialSpellOwners } from '@/lib/calculations/nativeRacialSpells'
import { buildPrerequisiteSnapshot } from '@/lib/calculations/prerequisites'
import type { FeatOptionTarget } from '@/lib/character/commands/featCommandIdentity'
import { getFeatChoiceSelectedRefs } from '@/lib/character/commands/featCommandSupport'
import { resolveConcreteToolChoiceCommand } from '@/lib/character/commands/featCommands'
import { formatProficiencyLabel } from '@/lib/displayLabels'
import { getFixedSpellcastingClass } from '@/lib/featGrants'
import {
  getFeatSelectionKey,
  isExactOriginFeatChoice,
} from '@/lib/provenance/featSelectionIdentity'
import { normalizeKey } from '@/lib/provenance/normalization'
import { savedSelectionsFirst } from '@/lib/selectionOrder'
import { NativeRacialSpellControls } from '@/pages/spells/components/NativeRacialSpellControls'
import { useCharacterEditingStore } from '@/store/characterEditingContext'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Feat5e } from '@/types/5etools'
import type { Character, FeatOptionSelections } from '@/types/character'
import { CreatorChoicePill, CreatorSpellPills, RaceChoiceRow } from '../RaceChoiceRow'
import {
  type CreatorChoiceScope,
  getCreatorChoiceGroups,
  getCreatorFeatSetupStatus,
  getCreatorRaceProficiencyReader,
  getCreatorRacialSpellOptions,
} from './creatorChoiceGroups'

const workbenchProficiencyCopy = {
  skills: { title: 'Skill Proficiency', placeholder: 'Choose skills' },
  languages: { title: 'Language Proficiency', placeholder: 'Choose language' },
  tools: { title: 'Tool Proficiency', placeholder: 'Choose tool' },
}

export function CreatorChoices({
  scope,
  groups,
  laterOriginDraft,
  editFeatsHere = true,
  focusedChoiceId,
  exactChoiceId,
  initialLanguagePicks,
  initialFeatChoiceId,
  exactRacialSpell,
  onDirectPickerClose,
}: {
  scope: CreatorChoiceScope
  groups?: ReturnType<typeof getCreatorChoiceGroups>
  laterOriginDraft?: Character
  editFeatsHere?: boolean
  focusedChoiceId?: string
  exactChoiceId?: string
  initialLanguagePicks?: readonly string[]
  initialFeatChoiceId?: string
  exactRacialSpell?: { profileId: string; choiceId?: string; control?: 'suite' | 'ability' }
  onDirectPickerClose?: () => void
}) {
  const store = useCharacterEditingStore()
  const character = useStore(store, (state) => state.activeCharacter)
  const context = useCharacterCalculationContext(character)
  const gameData = useGameDataStore((state) => state.gameData)
  const pickerOpening = useRef({ character, gameData })
  const rules = useFilteredGameData()
  const readAdditionalSkills = useCallback(
    (draft: Character, feats: readonly Feat5e[]) =>
      laterOriginDraft
        ? getCreatorRaceProficiencyReader(draft, laterOriginDraft, feats)('skills')
        : [],
    [laterOriginDraft],
  )
  const featActions = useFeatProvenanceMutations(readAdditionalSkills)
  const confirmLanguage = useLanguageChoiceMutations()
  const profiles = context?.character.spells.spellProfiles ?? []
  const spellActions = useSpellProfileMutations(profiles)
  const [featChoiceId, setFeatChoiceId] = useState(initialFeatChoiceId)
  const [openingLanguages] = useState(() => new Set(initialLanguagePicks?.map(normalizeKey)))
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
    conflictingProficiencies,
    toolPools,
    pendingChoices,
    pendingFixedFeats,
  } = groups ?? getCreatorChoiceGroups(character, rules, scope, context.character, exactChoiceId)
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
    resolveCurrentOriginFeatChoicePool(rules.feats, openingFeat, character, rules.backgrounds)
  const activeFeat =
    openingFeat && isExactOriginFeatChoice(openingFeat) && !featPool?.eligibleFeats.length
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
  const replaceFeatSpells = (
    target: FeatOptionTarget,
    options: FeatOptionSelections,
    spells: string[],
  ) => {
    if (store.getState().activeCharacter !== character) return
    featActions.editFeatWithOptions(target, options, { ...options, spells }, rules.spells)
  }

  return (
    <div className="min-w-0">
      {choices.map((choice) => {
        const { domain, selected, chooseCount, sourceTag } = choice
        const isFocused = choice.id === focusedChoiceId
        const owner = `${sourceTag.sourceName}${sourceTag.sourceRef ? ` (${sourceTag.sourceRef})` : ''}`
        if (domain === 'feats') {
          const existing = getFeatChoiceSelectedRefs(choice)[0]
          const exactPool = isExactOriginFeatChoice(choice)
            ? resolveCurrentOriginFeatChoicePool(rules.feats, choice, character, rules.backgrounds)
                .eligibleFeats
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
          const canChoose = !unavailable && (scope !== 'background' || !existing || exactChoiceId)
          const controls = (
            <>
              {scope === 'background' && existing && (
                <CreatorChoicePill
                  description={existing.source}
                  remove={{
                    label: `Remove ${existing.name} from Origin Feat`,
                    onClick: () => {
                      clearedOriginFeat.current = choice.id
                      featActions.removeFeatChoiceSelection(
                        choice.id,
                        existing.name,
                        existing.source,
                      )
                    },
                  }}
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
                    ).complete))
              }
            >
              {editFeatsHere && (
                <CreatorSpellPills
                  spells={options?.spells}
                  onChange={
                    target && options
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
        const proficiencyPool = proficiencyOptions.get(choice.id) ?? []
        const options =
          domain === 'languages' &&
          choice.id === exactChoiceId &&
          chooseCount > 1 &&
          openingLanguages.size
            ? savedSelectionsFirst(proficiencyPool, (name) =>
                openingLanguages.has(normalizeKey(name)),
              )
            : proficiencyPool
        const conflicts = conflictingProficiencies.get(choice.id)?.grants
        const update = (name: string, adding: boolean) => {
          if (store.getState().activeCharacter !== character) return
          if (domain === 'languages') {
            const next = adding
              ? [...selected, name]
              : selected.filter((item) => normalizeKey(item) !== normalizeKey(name))
            const accepted = confirmLanguage(choice, selected, next, {
              capture: initialLanguagePicks === undefined,
              additionalLanguages: laterOriginDraft
                ? getCreatorRaceProficiencyReader(
                    character,
                    laterOriginDraft,
                    rules.feats,
                  )('languages')
                : [],
            })
            if (!accepted)
              toast.info('That language choice has changed. Review the available options.')
          } else if (domain !== 'tools') {
            featActions.resolveChoiceSelection(domain, name, adding, choice.id)
          } else {
            const result = resolveConcreteToolChoiceCommand(
              character,
              choice,
              name,
              adding,
              toolPools,
              context.classChoices.catalogs,
            )
            store
              .getState()
              .updateCharacter(
                character.id,
                { ...result.characterPatch, provenance: result.provenanceUpdate },
                undefined,
                result.proficiencyEdit,
              )
          }
        }
        const copy =
          domain === 'skills' || domain === 'languages' || domain === 'tools'
            ? workbenchProficiencyCopy[domain]
            : undefined
        const title = copy?.title ?? formatProficiencyLabel(domain)
        const label = `${title} · ${owner}`
        const progress = `${selected.length} / ${chooseCount} chosen`
        const repeatedDomain = choices.some(
          (other) =>
            other.id !== choice.id &&
            other.domain === domain &&
            other.sourceTag.sourceName !== sourceTag.sourceName,
        )
        const status = conflicts
          ? 'Replace a duplicate pick'
          : chooseCount > 1 && selected.length < chooseCount
            ? progress
            : undefined
        const controls = (
          <>
            {selected.map((name) => (
              <CreatorChoicePill
                key={name}
                remove={{
                  label: `Remove ${formatProficiencyLabel(name)} from ${label}`,
                  onClick: () => update(name, false),
                }}
              >
                {formatProficiencyLabel(name)}
              </CreatorChoicePill>
            ))}
            {selected.length < chooseCount && options.length > 0 && (
              <Select value="" onValueChange={(name) => update(name, true)}>
                <SelectTrigger aria-label={label} className="min-w-40">
                  <SelectValue placeholder={copy?.placeholder ?? `Choose ${title.toLowerCase()}`} />
                </SelectTrigger>
                <SelectContent>
                  {options.map((name) => (
                    <SelectItem key={name} value={name}>
                      {formatProficiencyLabel(name)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </>
        )
        return (
          <RaceChoiceRow
            key={choice.id}
            ref={isFocused ? focus.ref : undefined}
            highlighted={isFocused && focus.highlighted}
            title={repeatedDomain ? `${title} · ${sourceTag.sourceName}` : title}
            status={status}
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
            {owner.options ? 'Edit feat options' : 'Configure feat'}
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
              ).complete
            }
          >
            <CreatorSpellPills
              spells={options?.spells}
              onChange={
                options ? (spells) => replaceFeatSpells(owner.target, options, spells) : undefined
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
          additionalProficientSkillNames={
            laterOriginDraft ? readAdditionalSkills(character, rules.feats) : undefined
          }
          onDismiss={() => setFeatOptions(undefined)}
          onFinish={(values) => {
            if (
              featActions.editFeatWithOptions(
                featOptions.target,
                featOptions.options ?? {},
                values,
                rules.spells,
              )
            )
              setFeatOptions(undefined)
          }}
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
          replaceSelectedSpell={activeSpell.count === 1 && activeSpell.selected.length > 0}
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
