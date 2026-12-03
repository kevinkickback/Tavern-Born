import { useEffect, useMemo, useRef, useState } from 'react'
import { CreatorChoicePill } from '@/components/character/RaceChoiceRow'
import { FeatOptionsModal } from '@/components/modals/FeatOptionsModal'
import { FeatSelectionModal } from '@/components/modals/FeatSelectionModal'
import { SubclassSelectionModal } from '@/components/modals/SubclassSelectionModal'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useClassChoiceFeatureCatalogs } from '@/hooks/character/useClassChoiceFeatureCatalogs'
import { useFilteredGameData } from '@/hooks/data/useFilteredGameData'
import { useClassLookup } from '@/hooks/data/useGameData'
import { getSelectedSubclassData } from '@/lib/5etools/classData'
import { decodeClassProficiencyChoiceId } from '@/lib/5etools/classProficiencyIdentity'
import { findClassReference } from '@/lib/5etools/classReference'
import { optionalClassProficiencyRule } from '@/lib/5etools/ownedClassProficiencyRules'
import { getAbilityScoreCap } from '@/lib/calculations/gameRules'
import type { BuildChoiceEditor } from '@/lib/character/buildChoices'
import { hasCurrentCharacterSourceContext } from '@/lib/character/characterSourceContext'
import {
  applySkillProficiencyActionCommand,
  removeSavedSkillProficiencyCommand,
} from '@/lib/character/commands/skillProficiencyCommands'
import { EPIC_BOON_LEVEL } from '@/lib/character/epicBoonSlots'
import { createOptionalClassFeatureActivity } from '@/lib/character/optionalClassFeatureActivity'
import { getOptionalClassAdoptionKey } from '@/lib/character/optionalClassFeatureIdentity'
import {
  getSkillProficiencyChoices,
  type SkillProficiencyAction,
} from '@/lib/character/skillProficiencyChoices'
import { formatProficiencyLabel } from '@/lib/displayLabels'
import type { FeatOptionsTarget } from '@/pages/feats/hooks/useFeatsPageController'
import { useCharacterEditingStore } from '@/store/characterEditingContext'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Feat5e, OptionalFeatureLike } from '@/types/5etools'
import { AsiPickerDialog } from '../class/components/AsiPickerDialog'
import { BuildClassAsiSection } from '../class/components/AsiSection'
import { CurrentClassChoiceModal } from '../class/components/CurrentClassChoiceModal'
import { OptionalClassFeatures } from '../class/components/OptionalClassFeatures'
import { useClassAsiFeatController } from '../class/hooks/useClassAsiFeatController'
import { useClassChoiceController } from '../class/hooks/useClassChoiceController'
import { useSubclassSelectionController } from '../class/hooks/useSubclassSelectionController'
import {
  ChoiceDialog,
  ChoiceEditorFallback,
  DraftChoiceEditor,
  type DraftEditorProps,
  type EditorProps,
} from './ChoiceDialog'

type ClassEditor = Extract<
  BuildChoiceEditor,
  { kind: 'class-choice' | 'subclass' | 'advancement' | 'optional-class' }
>
type Props = EditorProps & { editor: ClassEditor }
type DraftProps = DraftEditorProps & { editor: ClassEditor }

export function ClassBuildChoiceEditor(props: Props) {
  const { editor } = props
  if (editor.kind === 'class-choice') {
    const skill = decodeClassProficiencyChoiceId(editor.id)
    if (skill?.domain === 'skills' && optionalClassProficiencyRule(skill.target))
      return (
        <DraftChoiceEditor {...props}>
          {(draft) => <SkillChoiceEditor {...draft} id={editor.id} />}
        </DraftChoiceEditor>
      )
  }
  if (editor.kind === 'advancement')
    return (
      <DraftChoiceEditor {...props}>
        {(draft) => <AdvancementEditor {...draft} editor={editor} level={editor.level} />}
      </DraftChoiceEditor>
    )
  if (editor.kind === 'optional-class')
    return (
      <DraftChoiceEditor {...props}>
        {(draft) => <OptionalFeatureEditor {...draft} editor={editor} id={editor.id} />}
      </DraftChoiceEditor>
    )
  return (
    <DraftChoiceEditor {...props}>
      {(draft) => <ClassFeatureEditor {...draft} editor={editor} />}
    </DraftChoiceEditor>
  )
}

function OptionalFeatureEditor({
  choice,
  character,
  editor,
  id,
  onClose,
  onDone,
}: DraftProps & { id: string }) {
  const catalogs = useClassChoiceFeatureCatalogs()
  const { entry } = editor
  const activity = createOptionalClassFeatureActivity(character, catalogs)
  const state = activity.states.find(({ adoption }) => getOptionalClassAdoptionKey(adoption) === id)
  return (
    <ChoiceDialog choice={choice} onClose={onClose} onDone={onDone}>
      <OptionalClassFeatures
        character={character}
        activity={activity}
        className={entry.name}
        classSource={entry.source}
        level={state?.root.level ?? entry.levels}
        exactAdoption={id}
      />
    </ChoiceDialog>
  )
}

function SkillChoiceEditor({
  choice,
  character,
  id,
  onClose,
  onDone,
}: DraftEditorProps & { id: string }) {
  const editingStore = useCharacterEditingStore()
  const rules = useFilteredGameData()
  const sourceData = useGameDataStore((state) => state.gameData)
  const catalogs = useClassChoiceFeatureCatalogs()
  const authority = useMemo(
    () => ({ classes: rules.classes, feats: rules.feats, catalogs }),
    [rules.classes, rules.feats, catalogs],
  )
  const { actions } = useMemo(
    () => getSkillProficiencyChoices(character, authority),
    [character, authority],
  )
  const choices = Object.entries(actions).flatMap(([skill, records]) =>
    records
      .filter((action) => action.kind === 'class' && action.ownerId === id)
      .map((action) => ({ skill, action })),
  )
  const available = choices.filter(({ action }) => action.adding)
  const update = (skill: string, action: SkillProficiencyAction) => {
    const state = editingStore.getState()
    const latest = state.activeCharacter
    if (!latest || latest.id !== character.id) return
    const result = hasCurrentCharacterSourceContext(
      latest,
      character,
      useGameDataStore.getState().gameData,
      sourceData,
    )
      ? applySkillProficiencyActionCommand(latest, latest.provenance, skill, action.id, authority)
      : removeSavedSkillProficiencyCommand(latest, latest.provenance, skill, action.id)
    if (Object.keys(result.characterPatch).length || result.provenanceUpdate !== latest.provenance)
      state.updateCharacter(latest.id, {
        ...result.characterPatch,
        provenance: result.provenanceUpdate,
      })
  }
  return (
    <ChoiceDialog choice={choice} onClose={onClose} onDone={onDone}>
      <div className="flex flex-wrap gap-2">
        {choices
          .filter(({ action }) => !action.adding)
          .map(({ skill, action }) => (
            <CreatorChoicePill
              key={skill}
              remove={{
                label: `Remove ${formatProficiencyLabel(skill)}`,
                onClick: () => update(skill, action),
              }}
            >
              {formatProficiencyLabel(skill)}
            </CreatorChoicePill>
          ))}
        {available.length > 0 && (
          <Select
            value=""
            onValueChange={(name) => {
              const selected = available.find(({ skill }) => name === skill)
              if (selected) update(selected.skill, selected.action)
            }}
          >
            <SelectTrigger aria-label="Skill proficiency">
              <SelectValue placeholder="Choose skill" />
            </SelectTrigger>
            <SelectContent>
              {available.map(({ skill }) => (
                <SelectItem key={skill} value={skill}>
                  {formatProficiencyLabel(skill)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {!choices.length && (
          <p className="text-sm text-muted-foreground">
            No skills are available from the current sources.
          </p>
        )}
      </div>
    </ChoiceDialog>
  )
}

function ClassFeatureEditor({
  choice,
  character,
  editor,
  onClose,
  onDone,
}: DraftEditorProps & {
  editor: Extract<ClassEditor, { kind: 'class-choice' | 'subclass' }>
}) {
  const entry = findClassReference(editor.entry, character.classProgression) ?? editor.entry
  const data = useFilteredGameData()
  const featureCatalogs = useClassChoiceFeatureCatalogs()
  const classLookup = useClassLookup()
  const calculation = useCharacterCalculationContext(character)
  const classData = findClassReference(entry, data.classes)
  const subclassData = getSelectedSubclassData(classData, entry)
  const asi = useClassAsiFeatController({
    character,
    viewingClass: entry.name,
    viewingClassSource: entry.source,
    classLookup,
    feats: data.feats,
  })
  const { optionsPendingFeat, setOptionsPendingFeat } = asi
  const [showSubclass, setShowSubclass] = useState(editor.kind === 'subclass')
  const [requested, setRequested] = useState(editor.kind === 'subclass')
  const [attempted, setAttempted] = useState(false)
  const shown = useRef(false)
  const subclass = useSubclassSelectionController({
    character,
    viewingClassData: classData,
    viewingClass: entry.name,
    viewingClassSource: entry.source,
    viewingEntry: entry,
    classProgression: character.classProgression,
    onSelectionApplied: () => setShowSubclass(false),
  })
  const catalogs = useMemo(
    () => ({
      ...featureCatalogs,
      creatures: data.creatures,
      feats: data.feats,
      items: data.items,
      itemsBase: data.itemsBase,
      itemMasteries: data.itemMasteries,
      optionalFeatures: data.optionalfeatures as OptionalFeatureLike[],
    }),
    [featureCatalogs, data],
  )
  const controller = useClassChoiceController({
    character,
    viewingClassData: classData,
    viewingClassEntry: entry,
    viewingSubclassData: subclassData,
    viewingClassLevel: entry.levels,
    catalogs,
    races: data.races,
    knownWarlockCantrips: calculation?.classChoices.prerequisites.knownWarlockCantrips,
    includeClassFeatureVariants: character.variantRules?.optionalClassFeatures,
    configurationPaused: !!optionsPendingFeat,
    onFeatOptionsRequired: (feat, choiceId) =>
      setOptionsPendingFeat({ ...feat, classFeatChoiceId: choiceId }),
  })
  useEffect(() => {
    if (editor.kind !== 'class-choice' || attempted) return
    const available = controller.choices.find(({ id }) => id === editor.id)
    const recovery = controller.recoveries.find(({ selection }) => selection.choiceId === editor.id)
    if (choice.status === 'unavailable' && recovery) controller.openRecovery(recovery)
    else if (available) controller.open(available, editor.level)
    else if (recovery) controller.openRecovery(recovery)
    setRequested(!!available || !!recovery)
    setAttempted(true)
  }, [attempted, choice.status, controller, editor])
  const isShowing = showSubclass || !!controller.activeChoice || !!optionsPendingFeat
  useEffect(() => {
    if (isShowing) shown.current = true
    else if (shown.current) onDone()
  }, [isShowing, onDone])
  if (attempted && !requested) return <ChoiceEditorFallback choice={choice} onClose={onClose} />
  if (showSubclass && !subclass.subclasses.length)
    return <ChoiceEditorFallback choice={choice} onClose={onClose} />
  return (
    <>
      {showSubclass && (
        <SubclassSelectionModal
          open
          onOpenChange={(open) => {
            if (!open) {
              setShowSubclass(false)
              onClose()
            }
          }}
          title={`Choose ${subclass.subclassTitle}`}
          subclasses={subclass.subclasses}
          selectedSubclass={subclass.viewingSubclassData}
          onConfirm={(selected) => {
            subclass.select(selected)
            controller.configureSubclass(selected)
          }}
        />
      )}
      <CurrentClassChoiceModal
        controller={controller}
        characterSnapshot={asi.characterSnapshot}
        className={entry.name}
        classSource={entry.source}
        onCancel={onClose}
        startLanguageReplacement
      />
      {optionsPendingFeat && (
        <ClassFeatOptions
          feat={optionsPendingFeat}
          spells={data.spells}
          character={character}
          clear={() => setOptionsPendingFeat(null)}
          onCancel={onClose}
          commit={asi.commitFeatWithOptions}
        />
      )}
    </>
  )
}

function ClassFeatOptions({
  feat,
  character,
  spells,
  clear,
  onCancel,
  commit,
}: {
  feat: NonNullable<ReturnType<typeof useClassAsiFeatController>['optionsPendingFeat']>
  character: EditorProps['character']
  spells: ReturnType<typeof useFilteredGameData>['spells']
  clear: () => void
  onCancel: () => void
  commit: ReturnType<typeof useClassAsiFeatController>['commitFeatWithOptions']
}) {
  return (
    <FeatOptionsModal
      open
      feat={feat}
      initialSelections={feat.initialOptions}
      optionTarget={feat}
      proficientSkillNames={character.proficiencies.skills}
      onOpenChange={(open) => {
        if (!open) onCancel()
      }}
      onFinish={(selections) => {
        commit(feat, selections, spells)
        clear()
      }}
    />
  )
}

const emptyFeatures = new Map()

function AdvancementEditor({
  choice,
  character,
  editor,
  level,
  onClose,
  onDone,
}: DraftProps & { level: number }) {
  const { entry } = editor
  const { feats, spells } = useFilteredGameData()
  const classLookup = useClassLookup()
  const controller = useClassAsiFeatController({
    character,
    viewingClass: entry.name,
    viewingClassSource: entry.source,
    classLookup,
    feats,
  })
  const { optionsPendingFeat, asiBefore, asiPickerLevel, featPickerOpen, epicBoonAsiPicker } =
    controller
  const epicBoon = level === EPIC_BOON_LEVEL ? controller.epicBoonSlot : undefined
  const [detail, setDetail] = useState<FeatOptionsTarget | undefined>()
  return (
    <>
      {featPickerOpen ? (
        <FeatSelectionModal
          open
          feats={controller.featModalFeats}
          maxSelections={1}
          title={epicBoon ? 'Choose an Epic Boon or Feat' : 'Choose Feat'}
          initialSelectedIds={controller.featPickerInitialSelectedIds}
          characterSnapshot={controller.featPickerSnapshot}
          requirePrerequisites={controller.revisedFeatSlot}
          onConfirm={controller.confirmFeat}
          onOpenChange={(open) => {
            controller.setFeatPickerOpen(open)
            if (!open) controller.setFeatPickerLevel(null)
          }}
        />
      ) : asiPickerLevel !== null && asiBefore ? (
        <AsiPickerDialog
          open
          level={level}
          baseScores={asiBefore}
          scoreCap={getAbilityScoreCap(character.variantRules?.allowAbilityScoresAbove20)}
          requireFullIncrease={!!epicBoonAsiPicker}
          existingChanges={
            epicBoonAsiPicker?.existing ??
            controller.appliedAsiChoicesForClass.find((pick) => pick.level === level)
              ?.abilityChanges
          }
          onApply={(changes) => controller.applyAsi(level, changes)}
          onClose={() => controller.setAsiPickerLevel(null)}
        />
      ) : optionsPendingFeat ? (
        <ClassFeatOptions
          feat={optionsPendingFeat}
          character={character}
          spells={spells}
          commit={controller.commitFeatWithOptions}
          clear={() => controller.setOptionsPendingFeat(null)}
          onCancel={onClose}
        />
      ) : (
        <ChoiceDialog choice={choice} onClose={onClose} onDone={onDone}>
          <BuildClassAsiSection
            level={level}
            viewingClass={entry.name}
            viewingClassSource={entry.source}
            featuresByLevel={emptyFeatures}
            appliedAsiChoicesForClass={controller.appliedAsiChoicesForClass}
            featForLevel={controller.classAsiFeats.find((feat) => feat.classLevel === level)}
            epicBoon={epicBoon}
            onEditEpicBoonOptions={controller.editEpicBoonOptions}
            asiModeByLevel={controller.asiModeByLevel}
            usedASI={controller.usedAsi}
            totalASIAcrossClasses={controller.totalAsi}
            feats={feats as Feat5e[]}
            detailCollapsed={false}
            onExpandDetails={() => {}}
            onSelectFeature={(feature) =>
              setDetail(
                feats.find((feat) => feat.name === feature.name && feat.source === feature.source),
              )
            }
            onAsiReset={controller.resetAsi}
            onOpenAsiPicker={controller.setAsiPickerLevel}
            onOpenFeatPicker={(level) => {
              controller.setFeatPickerLevel(level)
              controller.setFeatPickerOpen(true)
            }}
            onSetAsiModeByLevel={controller.setAsiMode}
            onClearFeatSelectionsForAsi={controller.clearFeatSelection}
          />
          {detail && (
            <p className="text-sm text-muted-foreground">
              {detail.name} ({detail.source})
            </p>
          )}
        </ChoiceDialog>
      )}
    </>
  )
}
