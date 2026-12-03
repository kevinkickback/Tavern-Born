import { type ReactNode, useEffect, useMemo, useRef } from 'react'
import {
  BackgroundAbilityBonusPanel,
  RacialAbilityBonusPanel,
} from '@/components/character/AbilityBonusPanels'
import { RaceSizeOption, SubraceOption } from '@/components/character/RaceIdentityOptions'
import { CreatorChoices } from '@/components/character/wizard/CreatorChoices'
import { FeatOptionsModal } from '@/components/modals/FeatOptionsModal'
import { useBackgroundProvenanceMutations } from '@/hooks/character/useBackgroundProvenanceMutations'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useFeatProvenanceMutations } from '@/hooks/character/useFeatProvenanceMutations'
import { useRaceProvenanceMutations } from '@/hooks/character/useRaceProvenanceMutations'
import { useSpellProvenanceMutations } from '@/hooks/character/useSpellProvenanceMutations'
import { useFilteredGameData } from '@/hooks/data/useFilteredGameData'
import { hasFlexibleRaceOriginAsi } from '@/lib/calculations/abilityScores'
import { isFixedBackgroundAbilityBlock } from '@/lib/calculations/originAbilityChoices'
import { normalizeBackgroundForOriginSystem } from '@/lib/calculations/originSystem'
import { getAvailableSubraces, mergeRaceWithSubrace } from '@/lib/calculations/raceUtils'
import type { BuildChoiceEditor as Editor } from '@/lib/character/buildChoices'
import { hasCurrentCharacterSourceContext } from '@/lib/character/characterSourceContext'
import { getFeatOptionOwnerKey } from '@/lib/character/commands/featCommandIdentity'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import { resolveProficiencyChoiceCommand } from '@/lib/character/commands/featCommands'
import { getFeatSetupOwners } from '@/lib/character/featSetupOwners'
import { managedClassSpellId } from '@/lib/character/managedClassSpellIdentity'
import { getFixedSpellcastingClass } from '@/lib/featGrants'
import { getFeatSelectionKey } from '@/lib/provenance/featSelectionIdentity'
import { normalizeKey } from '@/lib/provenance/normalization'
import { useCharacterEditingStore } from '@/store/characterEditingContext'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import { ManagedClassSpellsDialog } from '../class/components/ManagedClassSpellsDialog'
import {
  ChoiceDialog,
  ChoiceEditorFallback,
  DraftChoiceEditor,
  type DraftEditorProps,
  type EditorProps,
} from './ChoiceDialog'
import { ClassBuildChoiceEditor } from './ClassBuildChoiceEditor'

export function BuildChoiceEditor(props: EditorProps) {
  const { choice } = props
  const editor = choice.editor
  if (!editor) return null
  switch (editor.kind) {
    case 'class-choice':
    case 'optional-class':
    case 'advancement':
    case 'subclass':
      return <ClassBuildChoiceEditor {...props} editor={editor} />
    case 'managed-spell':
      return <ManagedSpellChoiceEditor {...props} editor={editor} />
    case 'feat-setup':
      return <FeatSetupChoiceEditor {...props} editor={editor} />
    case 'proficiency':
    case 'granted-feat':
    case 'racial-spell':
      return <ProvenanceChoiceEditor {...props} editor={editor} />
    case 'race-size':
    case 'race-ancestry':
    case 'race-ability':
    case 'background-ability':
      return (
        <DraftChoiceEditor {...props}>
          {(draft) => <OriginBuildChoiceEditor {...draft} editor={editor} />}
        </DraftChoiceEditor>
      )
  }
}

function ProvenanceChoiceEditor({
  choice,
  onClose,
  character,
  editor,
}: EditorProps & {
  editor: Extract<Editor, { kind: 'proficiency' | 'granted-feat' | 'racial-spell' }>
}) {
  const calculation = useCharacterCalculationContext(character)
  const hasBackgroundFeat =
    editor.kind === 'granted-feat' &&
    editor.scope === 'background' &&
    character.provenance.choices.some(
      (record) => record.id === editor.id && record.selected.length > 0,
    )
  const openFeatPicker = editor.kind === 'granted-feat' && !hasBackgroundFeat
  if (editor.kind === 'racial-spell' && editor.choiceId)
    return (
      <ChoiceDialog choice={choice} onClose={onClose}>
        <CreatorChoices scope="race" exactRacialSpell={editor} onDirectPickerClose={onClose} />
      </ChoiceDialog>
    )
  if (openFeatPicker)
    return (
      <ChoiceDialog choice={choice} onClose={onClose}>
        <CreatorChoices
          scope={editor.scope}
          exactChoiceId={editor.id}
          initialFeatChoiceId={editor.id}
          onDirectPickerClose={onClose}
          editFeatsHere={false}
        />
      </ChoiceDialog>
    )

  const language =
    editor.kind === 'proficiency'
      ? character.provenance.choices.find(
          (record) => record.id === editor.id && record.domain === 'languages',
        )
      : undefined
  const initialCharacter = language?.selected.reduce(
    (draft, name) =>
      applyCharacterCommandResult(
        draft,
        resolveProficiencyChoiceCommand(
          draft,
          draft.provenance,
          'languages',
          name,
          false,
          language.id,
          calculation?.classChoices.catalogs,
        ),
      ),
    character,
  )

  return (
    <DraftChoiceEditor
      choice={choice}
      character={character}
      onClose={onClose}
      initialCharacter={initialCharacter}
    >
      {({ character: draft, onDone }) => (
        <ChoiceDialog
          choice={choice}
          onClose={onClose}
          onDone={() => {
            if (language?.status === 'resolved') {
              const picks = draft.provenance.choices.find(({ id }) => id === language.id)?.selected
              const original = new Set(language.selected.map(normalizeKey))
              if (
                picks?.length === original.size &&
                picks.every((name) => original.has(normalizeKey(name)))
              ) {
                onClose()
                return
              }
            }
            onDone()
          }}
        >
          {!!language?.selected.length && (
            <p className="text-sm text-muted-foreground">
              Choosing Done with no languages selected clears this choice.
            </p>
          )}
          {editor.kind === 'racial-spell' ? (
            <CreatorChoices scope="race" exactRacialSpell={editor} />
          ) : (
            <CreatorChoices
              scope={editor.scope ?? 'class'}
              exactChoiceId={editor.id}
              initialLanguagePicks={language?.selected}
              editFeatsHere={false}
            />
          )}
        </ChoiceDialog>
      )}
    </DraftChoiceEditor>
  )
}

function ManagedSpellChoiceEditor({
  choice,
  onClose,
  character,
  editor,
}: EditorProps & {
  editor: Extract<Editor, { kind: 'managed-spell' }>
}) {
  const calculation = useCharacterCalculationContext(character)
  const { finishClassSpellChoices } = useSpellProvenanceMutations()
  const [first, ...rest] = editor.slots
  const acquisition = useRef(
    first &&
      !character.managedClassSpellChoices?.some(({ slot }) =>
        editor.slots.some(
          (candidate) => managedClassSpellId(candidate) === managedClassSpellId(slot),
        ),
      ),
  )
  const context = calculation?.classChoices.spellContext
  if (!first || !context) return <ChoiceEditorFallback choice={choice} onClose={onClose} />
  return (
    <ManagedClassSpellsDialog
      character={character}
      entry={editor.entry}
      level={first[3]}
      context={context}
      statuses={calculation?.managedClassSpellStatuses ?? []}
      acquisitionSlots={acquisition.current ? [first, ...rest] : undefined}
      editSlots={editor.slots}
      onFinish={finishClassSpellChoices}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    />
  )
}

function FeatSetupChoiceEditor({
  choice,
  onClose,
  character,
  editor,
}: EditorProps & {
  editor: Extract<Editor, { kind: 'feat-setup' }>
}) {
  const rules = useFilteredGameData()
  const sourceData = useGameDataStore((state) => state.gameData)
  const opening = useRef({ character, sourceData })
  const calculation = useCharacterCalculationContext(character)
  const featActions = useFeatProvenanceMutations()
  const target = editor.target
  const ownerKey = getFeatOptionOwnerKey(target)
  const featKey = getFeatSelectionKey(target)
  const owner = useMemo(
    () =>
      getFeatSetupOwners(character, rules.feats).find(
        ({ target }) =>
          getFeatOptionOwnerKey(target) === ownerKey && getFeatSelectionKey(target) === featKey,
      ),
    [character, rules.feats, ownerKey, featKey],
  )
  const openingContext = opening.current
  useEffect(() => {
    if (character !== openingContext.character || sourceData !== openingContext.sourceData)
      onClose()
  }, [character, sourceData, openingContext, onClose])
  if (!owner?.data) return <ChoiceEditorFallback choice={choice} onClose={onClose} />
  return (
    <FeatOptionsModal
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      feat={owner.data}
      optionTarget={owner.target}
      initialSelections={owner.options}
      fixedSpellcastingClass={getFixedSpellcastingClass(owner.data, owner.target.grantVariant)}
      proficientSkillNames={(calculation?.character ?? character).proficiencies.skills}
      onClear={
        owner.options
          ? () => {
              if (owner.options && featActions.clearFeatWithOptions(owner.target, owner.options))
                onClose()
            }
          : undefined
      }
      onFinish={(selections) => {
        const latest = useCharacterStore.getState().activeCharacter
        if (
          latest &&
          latest === openingContext.character &&
          hasCurrentCharacterSourceContext(
            latest,
            openingContext.character,
            useGameDataStore.getState().gameData,
            openingContext.sourceData,
          )
        ) {
          if (
            featActions.editFeatWithOptions(
              owner.target,
              owner.options ?? {},
              selections,
              rules.spells,
            )
          )
            onClose()
        } else onClose()
      }}
    />
  )
}

function OriginBuildChoiceEditor({
  choice,
  onClose,
  onDone,
  character,
  editor,
}: DraftEditorProps & {
  editor: Extract<
    Editor,
    { kind: 'race-ability' | 'race-ancestry' | 'race-size' | 'background-ability' }
  >
}) {
  const calculation = useCharacterCalculationContext(character)
  const editingStore = useCharacterEditingStore()
  const race = useRaceProvenanceMutations()
  const { applyBackgroundAbilityChoices } = useBackgroundProvenanceMutations()
  if (!calculation) return <ChoiceEditorFallback choice={choice} onClose={onClose} />
  const { parentRace, subraceData } = calculation.raceResolution
  const { normalizedRaceSelection, raceAsiData, backgroundAbilityData } = calculation.abilityScores
  const normalized = normalizedRaceSelection
  const displayRace =
    normalized.race && normalized.subrace
      ? mergeRaceWithSubrace(normalized.race, normalized.subrace)
      : (normalized.subrace ?? normalized.race)
  let controls: ReactNode
  if (editor.kind === 'background-ability') {
    const background = normalizeBackgroundForOriginSystem(
      calculation.background,
      character.originSystem,
    )
    if (!background) return <ChoiceEditorFallback choice={choice} onClose={onClose} />
    const data = backgroundAbilityData
    const saved = character.backgroundAsiBlockIndex ?? 0
    const blockIndex = data.blocks[saved] ? saved : 0
    const block = data.blocks[blockIndex]
    controls = (
      <BackgroundAbilityBonusPanel
        layout="inline"
        data={data}
        block={block}
        blockIndex={blockIndex}
        choices={blockIndex === saved ? (character.backgroundAsiChoices ?? []) : []}
        fixedAssignment={isFixedBackgroundAbilityBlock(block)}
        onChoicesChange={(index, picks) => {
          const selected = data.blocks[index]
          applyBackgroundAbilityChoices(
            background,
            index,
            selected && isFixedBackgroundAbilityBlock(selected) ? [...selected.from] : picks,
          )
        }}
      />
    )
  } else {
    if (!parentRace) return <ChoiceEditorFallback choice={choice} onClose={onClose} />
    switch (editor.kind) {
      case 'race-size':
        controls = (
          <RaceSizeOption
            race={displayRace}
            selected={character.raceSize}
            onChange={(raceSize) => {
              const store = editingStore.getState()
              if (store.activeCharacter === character)
                store.updateCharacter(character.id, { raceSize })
            }}
          />
        )
        break
      case 'race-ancestry':
        controls = (
          <SubraceOption
            parentName={parentRace.name}
            options={getAvailableSubraces(parentRace)}
            selected={
              subraceData ??
              (character.subrace
                ? { name: character.subrace, source: character.subraceSource }
                : undefined)
            }
            ancestry
            onChange={(subrace) => race.applySubraceChange(parentRace, subrace)}
          />
        )
        break
      default:
        controls = (
          <RacialAbilityBonusPanel
            layout="inline"
            data={raceAsiData}
            onlyIndex={editor.index}
            distribution={character.raceAsiBlockIndex === 1 ? 1 : 0}
            selections={calculation.character.raceAsiChoices ?? []}
            onChoicesChange={race.applyRaceAsiChoices}
            onDistributionChange={
              hasFlexibleRaceOriginAsi(normalized.race, normalized.subrace)
                ? (value) => race.applyRaceAsiDistribution(parentRace, subraceData, value)
                : undefined
            }
          />
        )
    }
  }
  return (
    <ChoiceDialog choice={choice} onClose={onClose} onDone={onDone}>
      {controls}
    </ChoiceDialog>
  )
}
