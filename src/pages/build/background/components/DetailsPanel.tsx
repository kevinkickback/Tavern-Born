import { Brain, Translate, Wrench } from '@phosphor-icons/react'
import type { ReactNode, Ref } from 'react'
import { StartingEquipmentOffers } from '@/components/character/StartingEquipmentOffers'
import { GameContent } from '@/components/editor/GameContent'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { WorkspaceDetailContent } from '@/components/workspace'
import type { ResolvedEquipmentBlock } from '@/lib/5etools/startingEquipment'
import { formatProficiencyLabel } from '@/lib/displayLabels'
import { cn } from '@/lib/utils'
import {
  type BackgroundProficiencyDetails,
  getBackgroundFeatureSections,
  getBackgroundNarrativeEntries,
} from '@/pages/build/background/model/data'
import type { Background5e } from '@/types/5etools'

interface BuildBackgroundDetailsPanelProps {
  selectedBackground?: Background5e
  proficiencies: Record<'skills' | 'languages' | 'tools', BackgroundProficiencyDetails>
  equipmentBlocks: ResolvedEquipmentBlock[]
  equipmentUnavailable?: boolean
  equipmentFocusRef?: Ref<HTMLElement>
  equipmentHighlighted?: boolean
  missingBackground?: boolean
}

function ProficiencyTile({
  icon,
  label,
  proficiencies,
  className,
}: {
  icon: ReactNode
  label: string
  proficiencies: BackgroundProficiencyDetails
  className?: string
}) {
  return (
    <section aria-label={label} className={cn('min-h-16 min-w-0 px-3 py-2.5', className)}>
      <div className="mb-2 flex items-center gap-2">
        <span className="shrink-0 text-primary" aria-hidden="true">
          {icon}
        </span>
        <h4 className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          {label}
        </h4>
      </div>
      <div className="space-y-2">
        {proficiencies.badges.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {proficiencies.badges.map(({ id, label }) => (
              <Badge key={id} variant="secondary" className="max-w-full whitespace-normal">
                {formatProficiencyLabel(label)}
              </Badge>
            ))}
          </div>
        )}
        {proficiencies.choices.map(({ id, instruction, options }) => (
          <div key={id} className="space-y-1">
            <p className="text-xs font-medium text-muted-foreground">{instruction}</p>
            {options.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {options.map((name) => (
                  <Badge key={name} variant="outline" className="max-w-full whitespace-normal">
                    {formatProficiencyLabel(name)}
                  </Badge>
                ))}
              </div>
            )}
          </div>
        ))}
        {proficiencies.badges.length === 0 && proficiencies.choices.length === 0 && (
          <span className="text-xs text-muted-foreground">—</span>
        )}
      </div>
    </section>
  )
}

function RevisedBackgroundNarrative({ background }: { background: Background5e }) {
  const narrativeEntries = getBackgroundNarrativeEntries(background)
  if (!narrativeEntries.length) return null

  return (
    <div className="mx-auto w-full max-w-[72ch]">
      <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        Background
      </h4>
      <div className="border-t border-border">
        {narrativeEntries.map((entry, index) => (
          <div
            key={typeof entry === 'string' ? `${index}:${entry}` : index}
            className="border-b border-border py-3"
          >
            <GameContent
              entry={entry}
              className="text-sm leading-relaxed text-muted-foreground [&_ul]:list-disc [&_ul]:ml-4 [&_li]:my-1 [&_p]:my-1 [&_strong]:font-semibold [&_em]:italic"
            />
          </div>
        ))}
      </div>
    </div>
  )
}

function ClassicBackgroundFeatures({ background }: { background: Background5e }) {
  const namedSections = getBackgroundFeatureSections(background)
  if (!namedSections.length) return null

  return (
    <div className="mx-auto w-full max-w-[72ch]">
      <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        Features
      </h4>
      <div className="border-t border-border">
        {namedSections.map(({ name, entries }) => (
          <div key={name} className="border-b border-border py-3">
            <div className="font-semibold text-sm mb-1.5">{name}</div>
            {entries.map((entry, index) => (
              <GameContent
                key={typeof entry === 'string' ? `${index}:${entry}` : index}
                entry={entry}
                className="text-sm leading-relaxed text-muted-foreground [&_ul]:list-disc [&_ul]:ml-4 [&_li]:my-1 [&_p]:my-1 [&_strong]:font-semibold [&_em]:italic [&_table]:text-xs [&_table]:w-full [&_th]:font-semibold [&_th]:text-left [&_td]:py-0.5"
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

export function BuildBackgroundDetailsPanel({
  selectedBackground,
  proficiencies,
  equipmentBlocks,
  equipmentFocusRef,
  equipmentHighlighted,
  equipmentUnavailable,
  missingBackground,
}: BuildBackgroundDetailsPanelProps) {
  const revised = selectedBackground?.edition === 'one'
  const proficiencyTiles = (
    <div className="grid grid-cols-2 border-y border-border">
      <ProficiencyTile
        icon={<Brain className="size-4" weight="fill" />}
        label={revised ? 'Skills' : 'Skill Proficiencies'}
        proficiencies={proficiencies.skills}
        className={revised ? 'border-r border-border' : 'col-span-2 border-b border-border'}
      />
      {!revised && (
        <ProficiencyTile
          icon={<Translate className="size-4" weight="fill" />}
          label="Languages"
          proficiencies={proficiencies.languages}
          className="border-r border-border"
        />
      )}
      <ProficiencyTile
        icon={<Wrench className="size-4" weight="fill" />}
        label="Tool Proficiency"
        proficiencies={proficiencies.tools}
      />
    </div>
  )
  const equipment = (
    <StartingEquipmentOffers
      ref={equipmentFocusRef}
      highlighted={equipmentHighlighted}
      equipmentBlocks={equipmentBlocks}
      unavailable={
        equipmentUnavailable
          ? 'Restore the background’s sources to change its starting equipment.'
          : undefined
      }
    />
  )
  return (
    <ScrollArea className="flex-1 overflow-hidden">
      <WorkspaceDetailContent>
        {selectedBackground ? (
          <div className="space-y-5">
            {proficiencyTiles}
            {equipment}
            {revised ? (
              <RevisedBackgroundNarrative background={selectedBackground} />
            ) : (
              <ClassicBackgroundFeatures background={selectedBackground} />
            )}
          </div>
        ) : (
          <div className="flex h-32 items-center justify-center text-sm text-muted-foreground">
            {missingBackground
              ? 'Background rules unavailable. Restore the selected sources to view details.'
              : 'Select a background to view details'}
          </div>
        )}
      </WorkspaceDetailContent>
    </ScrollArea>
  )
}
