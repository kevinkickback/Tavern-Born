import { CaretRight } from '@phosphor-icons/react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { CreatorChoicePill, RaceChoiceRow } from '@/components/character/RaceChoiceRow'
import { WorkbenchChoiceSelect } from '@/components/character/WorkbenchChoiceSelect'
import { Button } from '@/components/ui/button'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { decodeClassProficiencyChoiceId } from '@/lib/5etools/classProficiencyIdentity'
import { decodeNaturalExplorerChoiceId } from '@/lib/5etools/naturalExplorerIdentity'
import { hasCurrentCharacterSourceContext } from '@/lib/character/characterSourceContext'
import {
  getClassChoiceDeclaration,
  getClassChoiceFeatureTarget,
} from '@/lib/character/classChoiceIdentity'
import type { ClassFeatureDetailOrigin } from '@/lib/character/classFeatureActivityView'
import {
  getOptionalClassFamilyKeys,
  setOptionalClassAdoptionCommand,
} from '@/lib/character/commands/optionalClassFeatureCommands'
import type { OptionalClassFeatureActivity } from '@/lib/character/optionalClassFeatureActivity'
import {
  getOptionalClassAdoptionKey,
  optionalClassOwner,
} from '@/lib/character/optionalClassFeatureIdentity'
import { useCharacterEditingStore } from '@/store/characterEditingContext'
import { useGameDataStore } from '@/store/gameDataStore'
import type {
  Character,
  OptionalClassFeatureAdoption,
  OptionalClassFeatureOwner,
} from '@/types/character'
import type { ClassChoiceDiagnostic, NormalizedCharacterChoice } from '@/types/classRules'
import type { ClassFeatureDisplay } from './DetailsPanel'

type OptionalRow = OptionalClassFeatureActivity['states'][number]
interface OptionalClassFeaturesProps {
  character: Character
  className: string
  classSource?: string
  level: number
  activity: OptionalClassFeatureActivity
  renderContent?: (rows: readonly OptionalRow[]) => ReactNode
  exactAdoption?: string
  onSelectFeature?: (feature: {
    name: string
    source?: string
    entries: unknown[]
    origin: ClassFeatureDetailOrigin
  }) => void
}

/** Presentation grouping only; the shared activity/commands still own all entitlement. */
export function getVisibleOptionalClassFeatures({
  character,
  className,
  classSource,
  level,
  activity,
}: Omit<
  Pick<
    OptionalClassFeaturesProps,
    'character' | 'className' | 'classSource' | 'level' | 'activity'
  >,
  'level'
> & { level?: number }) {
  if (!character.variantRules?.optionalClassFeatures || !classSource) return []
  const owner = optionalClassOwner({ name: className, source: classSource })
  const entry = character.classProgression.find(
    (row) =>
      row.name.trim().toLowerCase() === owner[1] && row.source?.trim().toLowerCase() === owner[2],
  )
  const subOwner =
    entry?.subclass && entry.subclassSource
      ? optionalClassOwner({
          name: className,
          source: classSource,
          subclassName: entry.subclass,
          subclassSource: entry.subclassSource,
        })
      : undefined
  return activity.states.filter(
    (row) =>
      (JSON.stringify(row.root.owner) === JSON.stringify(owner) ||
        (subOwner && JSON.stringify(row.root.owner) === JSON.stringify(subOwner))) &&
      (level === undefined || row.root.level === level) &&
      (row.offered || row.state !== 'unselected'),
  )
}

export function belongsToOptionalClassFeatures(
  feature: ClassFeatureDisplay,
  rows: readonly OptionalRow[],
) {
  const origin = feature.origin
  return origin?.kind === 'declared' && ownsTarget(origin.owner, origin.target, rows)
}

function ownsTarget(
  owner: OptionalClassFeatureOwner,
  target: string | undefined,
  rows: readonly OptionalRow[],
) {
  return (
    !!target &&
    rows.some(
      ({ root }) =>
        JSON.stringify(owner) === JSON.stringify(root.owner) &&
        [root.target, ...root.children, ...root.replaces.map((row) => row.target)].includes(target),
    )
  )
}

export function getClassChoicePresentationTarget(choice: NormalizedCharacterChoice) {
  return (
    decodeClassProficiencyChoiceId(choice.id)?.target ??
    decodeNaturalExplorerChoiceId(choice.id)?.grant ??
    getClassChoiceDeclaration(choice)?.target
  )
}

export function optionalClassFeaturesOwnChoice(
  choice: NormalizedCharacterChoice,
  rows: readonly OptionalRow[],
) {
  return ownsTarget(
    optionalClassOwner(choice.owner),
    getClassChoicePresentationTarget(choice),
    rows,
  )
}

export function optionalClassFeaturesOwnDiagnostic(
  diagnostic: ClassChoiceDiagnostic,
  rows: readonly OptionalRow[],
) {
  const target =
    diagnostic.requiredChoice && getClassChoiceFeatureTarget(diagnostic.requiredChoice.target)
  return ownsTarget(
    optionalClassOwner({
      name: diagnostic.className,
      source: diagnostic.classSource,
      subclassName: diagnostic.subclassName,
      subclassSource: diagnostic.subclassSource,
    }),
    target,
    rows,
  )
}

export function OptionalClassFeatures(props: OptionalClassFeaturesProps) {
  const editingStore = useCharacterEditingStore()
  const { character, activity, renderContent, onSelectFeature, exactAdoption } = props
  const calculation = useCharacterCalculationContext(character)
  const sourceData = useGameDataStore((state) => state.gameData)
  const catalogs = activity.catalogs
  const rows = getVisibleOptionalClassFeatures(props)
  if (!rows.length) return null
  const groups = new Map<string, OptionalRow[]>()
  for (const row of rows) {
    const key = JSON.stringify([row.root.owner, row.root.family ?? row.root.target, row.root.level])
    const group = groups.get(key) ?? []
    group.push(row)
    groups.set(key, group)
  }
  const change = (request: OptionalClassFeatureAdoption, adopt: boolean) => {
    const latest = editingStore.getState().activeCharacter
    if (!latest || latest.id !== character.id) return
    try {
      if (
        adopt &&
        !hasCurrentCharacterSourceContext(
          latest,
          character,
          useGameDataStore.getState().gameData,
          sourceData,
        )
      )
        throw new RangeError('The sources changed. Review the optional features before choosing.')
      const result = setOptionalClassAdoptionCommand(
        latest,
        latest.provenance,
        catalogs,
        request,
        adopt,
        getOptionalClassFamilyKeys(character, request),
        calculation?.classChoices.spellContext,
      )
      if (Object.keys(result.characterPatch).length)
        editingStore.getState().updateCharacter(latest.id, {
          ...result.characterPatch,
          provenance: result.provenanceUpdate,
        })
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'The optional feature could not be changed.',
      )
    }
  }
  const selectedContent = (group: readonly OptionalRow[]) => (
    <>
      {group.map(({ root, state, adoption }) => (
        <div key={getOptionalClassAdoptionKey(adoption)}>
          {state === 'unavailable' && (
            <p className="text-xs text-warning">
              Source unavailable. Restore the source or{' '}
              {root.original ? 'use the standard feature' : 'clear this feature'}.
            </p>
          )}
        </div>
      ))}
      {renderContent?.(group)}
    </>
  )
  const rules = (row: OptionalRow, title: string) =>
    row.current && onSelectFeature ? (
      <button
        type="button"
        className="group inline-flex items-center gap-1 text-left hover:text-primary"
        onClick={() => {
          const feature = row.current
          if (!feature) return
          onSelectFeature({
            name: feature.name,
            source: feature.source,
            entries: feature.entries ?? [],
            origin: {
              kind: 'declared',
              owner: row.root.owner,
              target: row.root.target,
              earnedLevel: row.root.level,
            },
          })
        }}
      >
        {title}
        <CaretRight
          className="size-3 shrink-0 text-muted-foreground group-hover:text-primary"
          aria-hidden
        />
      </button>
    ) : (
      title
    )

  return (
    <section aria-label="Optional class features">
      {[...groups]
        .filter(
          ([, group]) =>
            !exactAdoption ||
            group.some(({ adoption }) => getOptionalClassAdoptionKey(adoption) === exactAdoption),
        )
        .map(([key, group]) => {
          const first = group[0]
          const original = first.root.original
          const selected = group.find((row) => row.state !== 'unselected')
          if (!original) {
            return (
              <div key={key}>
                <RaceChoiceRow
                  title={rules(first, first.root.name)}
                  complete={!!selected && selected.state !== 'unavailable'}
                >
                  {selected ? (
                    <CreatorChoicePill
                      remove={{
                        label: `Remove ${first.root.name}`,
                        onClick: () => change(first.adoption, false),
                      }}
                    >
                      {first.root.name}
                    </CreatorChoicePill>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={`Add ${first.root.name}`}
                      disabled={!first.offered}
                      onClick={() => change(first.adoption, true)}
                    >
                      Add feature
                    </Button>
                  )}
                </RaceChoiceRow>
                {selected && selectedContent(group)}
              </div>
            )
          }
          return (
            <section key={key} aria-label={selected?.root.name ?? original.name}>
              <WorkbenchChoiceSelect
                title={selected ? rules(selected, selected.root.name) : original.name}
                label={`${original.name} replacement`}
                placeholder="Choose replacement"
                selected={
                  selected && {
                    value: getOptionalClassAdoptionKey(selected.adoption),
                    label: selected.root.name,
                  }
                }
                status={
                  selected?.state === 'unavailable' ? 'Saved replacement unavailable' : undefined
                }
                options={[
                  { value: 'standard', label: original.name },
                  ...group.map((row) => ({
                    value: getOptionalClassAdoptionKey(row.adoption),
                    label: row.root.name,
                    disabled: row !== selected && !row.offered,
                  })),
                ]}
                onChange={(next) => {
                  if (next === 'standard') {
                    if (selected) change(selected.adoption, false)
                    return
                  }
                  const row = group.find(
                    (row) => getOptionalClassAdoptionKey(row.adoption) === next,
                  )
                  if (row && row !== selected) change(row.adoption, true)
                }}
              />
              {selected ? selectedContent(group) : renderContent?.(group)}
            </section>
          )
        })}
    </section>
  )
}
