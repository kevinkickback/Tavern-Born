import { CaretLeft, DiceFive, GitBranch, MagicWand, Sword } from '@phosphor-icons/react'
import type { ReactNode } from 'react'
import { GameContent } from '@/components/editor/GameContent'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { WorkspaceDetailContent, WorkspacePaneHeader } from '@/components/workspace'
import { getClassNarrativeEntries } from '@/lib/5etools/classData'
import { getSubclassFeatureIdentity } from '@/lib/5etools/classFeatureIdentity'
import {
  formatProficiencyList,
  getSavingThrowsDisplay,
  getSpellcastingStatDisplay,
} from '@/lib/calculations/classUtils'
import type { ClassFeatureDetailOrigin } from '@/lib/character/classFeatureActivityView'
import { getClassToolProficiencyLabels } from '@/lib/provenance/classTools'
import { cn } from '@/lib/utils'
import { BuildDetailHeader } from '@/pages/build/BuildDetailHeader'
import type { Class5e } from '@/types/5etools'

export interface ClassFeatureDisplay {
  origin?: ClassFeatureDetailOrigin
  name: string
  source?: string
  entries?: unknown[]
  redundantSubclassGain?: true
}

export interface SelectedFeatureState {
  origin?: ClassFeatureDetailOrigin
  name: string
  source?: string
  entries: unknown[]
  levelFeatures?: { level: number; features: ClassFeatureDisplay[] }[]
}

export interface BuildClassDetailsPanelProps {
  selectedFeature: SelectedFeatureState | null
  viewingClassData?: Class5e
  onClearSelection: () => void
  featureControl?: ReactNode
}

const featureEntryStyle =
  'text-sm leading-relaxed [&_ul]:list-disc [&_ul]:ml-4 [&_li]:my-1 [&_p]:my-2 [&_strong]:font-semibold [&_table]:w-full [&_table]:border-collapse [&_th]:border [&_th]:border-border [&_th]:p-2 [&_th]:bg-muted [&_td]:border [&_td]:border-border [&_td]:p-2'
const classEntryStyle =
  'text-sm leading-relaxed text-muted-foreground [&_ul]:list-disc [&_ul]:ml-4 [&_li]:my-1 [&_p]:my-1 [&_strong]:font-semibold'

function renderEntries(entries: readonly unknown[] | undefined, className: string) {
  return entries?.map((entry, index) => (
    <GameContent
      key={typeof entry === 'string' ? `${index}:${entry}` : index}
      entry={entry}
      className={className}
    />
  ))
}

export function BuildClassDetailsPanel({
  selectedFeature,
  viewingClassData,
  onClearSelection,
  featureControl,
}: BuildClassDetailsPanelProps) {
  const classEntries = viewingClassData ? getClassNarrativeEntries(viewingClassData) : []
  return (
    <>
      <WorkspacePaneHeader
        title={selectedFeature ? 'Feature details' : 'Class details'}
        className="pr-20"
      >
        {selectedFeature && (
          <button
            type="button"
            onClick={onClearSelection}
            className="ml-auto flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            aria-label="Show class overview"
            title="Show class overview"
          >
            <CaretLeft className="size-4" />
          </button>
        )}
      </WorkspacePaneHeader>

      {(selectedFeature || viewingClassData) && (
        <BuildDetailHeader kind="class">
          <div className="mx-auto w-full max-w-4xl">
            <h3 className="truncate font-display text-xl font-semibold leading-tight text-foreground">
              {selectedFeature?.name ?? viewingClassData?.name}
            </h3>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              {(selectedFeature?.source ?? viewingClassData?.source) && (
                <Badge variant="outline" className="text-xs">
                  {selectedFeature?.source ?? viewingClassData?.source}
                </Badge>
              )}
            </div>
          </div>
        </BuildDetailHeader>
      )}

      {selectedFeature ? (
        <ScrollArea key="feature" className="flex-1 overflow-hidden">
          <WorkspaceDetailContent className="space-y-4">
            {featureControl}
            {selectedFeature.levelFeatures ? (
              selectedFeature.levelFeatures
                .slice()
                .sort((a, b) => a.level - b.level)
                .map(({ level, features }) => (
                  <div key={level}>
                    <div className="flex items-center gap-2 mb-3">
                      <Badge variant="outline" className="text-xs font-mono flex-shrink-0">
                        Level {level}
                      </Badge>
                      <div className="flex-1 h-px bg-border" />
                    </div>

                    <div className="space-y-4">
                      {features.map((feature) => (
                        <div
                          key={
                            getSubclassFeatureIdentity(feature) ??
                            `${feature.name}|${feature.source ?? ''}`
                          }
                        >
                          <div className="text-sm font-semibold mb-1">{feature.name}</div>
                          {renderEntries(feature.entries, featureEntryStyle)}
                        </div>
                      ))}
                    </div>
                  </div>
                ))
            ) : selectedFeature.entries.length > 0 ? (
              renderEntries(selectedFeature.entries, featureEntryStyle)
            ) : (
              <p className="text-sm text-muted-foreground italic">No description available.</p>
            )}
          </WorkspaceDetailContent>
        </ScrollArea>
      ) : viewingClassData ? (
        <ScrollArea key="class" className="flex-1 overflow-hidden">
          <WorkspaceDetailContent className="space-y-5">
            <div className="grid grid-cols-3 border-y border-border">
              {[
                { icon: DiceFive, label: 'Hit Die', value: `d${viewingClassData.hd?.faces ?? 8}` },
                {
                  icon: GitBranch,
                  label: 'Subclasses',
                  value: `${viewingClassData.subclasses?.length ?? 0} available`,
                },
                {
                  icon: MagicWand,
                  label: 'Spellcasting',
                  value: getSpellcastingStatDisplay(viewingClassData),
                },
              ].map(({ icon: Icon, label, value }, index) => (
                <div
                  key={label}
                  className={cn(
                    'flex min-h-16 items-center gap-2.5 px-3 py-2.5',
                    index < 2 && 'border-r border-border',
                  )}
                >
                  <Icon className="size-4 shrink-0 text-primary" weight="fill" aria-hidden />
                  <div className="min-w-0">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      {label}
                    </p>
                    <p className="mt-0.5 text-sm font-semibold tabular-nums">{value}</p>
                  </div>
                </div>
              ))}
            </div>

            <div className="border-y border-border">
              {[
                {
                  label: 'Armor',
                  value: formatProficiencyList(
                    viewingClassData.startingProficiencies?.armor,
                    'armor',
                  ),
                },
                {
                  label: 'Weapons',
                  value: formatProficiencyList(
                    viewingClassData.startingProficiencies?.weapons,
                    'weapon',
                  ),
                },
                {
                  label: 'Tools',
                  value: formatProficiencyList(
                    getClassToolProficiencyLabels(viewingClassData.startingProficiencies),
                  ),
                },
                {
                  label: 'Saving throws',
                  value:
                    (viewingClassData.proficiency?.length ?? 0) > 0
                      ? getSavingThrowsDisplay(viewingClassData)
                      : '',
                },
              ]
                .filter(({ value }) => value)
                .map(({ label, value }, index, rows) => (
                  <div
                    key={label}
                    className={cn(
                      'grid grid-cols-[7.5rem_minmax(0,1fr)] gap-3 px-4 py-2.5 text-sm',
                      index < rows.length - 1 && 'border-b border-border/70',
                    )}
                  >
                    <span className="font-semibold">{label}</span>
                    <GameContent
                      entry={value}
                      className="text-muted-foreground [&_a]:text-primary [&_a]:no-underline"
                    />
                  </div>
                ))}
            </div>

            {classEntries.length > 0 && (
              <div>
                <h4 className="text-xs font-bold text-accent uppercase tracking-wider mb-3">
                  Description
                </h4>
                <div className="space-y-2">{renderEntries(classEntries, classEntryStyle)}</div>
              </div>
            )}

            {(viewingClassData.classFluffSections?.length ?? 0) > 0 && (
              <div>
                <h4 className="text-xs font-bold text-accent uppercase tracking-wider mb-3">
                  Lore
                </h4>
                <div className="space-y-4">
                  {(viewingClassData.classFluffSections ?? []).map((section, sectionIdx) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: section.name is not unique; index needed to disambiguate
                    <div key={`${section.name ?? ''}|${sectionIdx}`}>
                      <h5 className="text-sm font-semibold mb-2">{section.name}</h5>
                      <div className="space-y-2">
                        {renderEntries(section.entries, classEntryStyle)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </WorkspaceDetailContent>
        </ScrollArea>
      ) : (
        <div className="flex items-center justify-center flex-1 text-muted-foreground text-sm p-8 text-center">
          <div>
            <Sword className="h-8 w-8 mx-auto mb-2 opacity-30" weight="duotone" />
            <p>No class selected</p>
          </div>
        </div>
      )}
    </>
  )
}
