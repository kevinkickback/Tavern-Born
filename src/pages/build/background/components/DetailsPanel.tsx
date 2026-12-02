import { Brain, Translate, Wrench } from '@phosphor-icons/react'
import type { ReactNode, Ref } from 'react'
import { GameContent } from '@/components/editor/GameContent'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { WorkspaceDetailContent } from '@/components/workspace'
import type { ResolvedEquipmentBlock } from '@/lib/5etools/startingEquipment'
import { formatProficiencyLabel } from '@/lib/displayLabels'
import { cn } from '@/lib/utils'
import {
  type BackgroundProficiencyDetails,
  getBackgroundEntries,
  getBackgroundEquipmentLabels,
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

function EquipmentSection({
  equipmentBlocks,
  ref,
  highlighted,
  unavailable,
}: {
  equipmentBlocks: ResolvedEquipmentBlock[]
  ref?: Ref<HTMLElement>
  highlighted?: boolean
  unavailable?: boolean
}) {
  const issues = new Set<string>()
  const offers = equipmentBlocks.flatMap((block) => {
    const branches = block.isFixed ? ['_'] : block.choiceKeys
    const entries = branches.flatMap((key) => {
      const pkg = block.options[key]
      if (!pkg) return []
      for (const issue of pkg.fixedIssues ?? []) issues.add(issue)
      const labels = getBackgroundEquipmentLabels(pkg)
      return block.isFixed
        ? labels.map((label, index) => ({ key: `${key}:${index}`, label }))
        : [{ key, label: labels.join(', ') || 'No additional items or coin' }]
    })
    return entries.length
      ? [{ index: block.index, hasAlternatives: branches.length > 1, entries }]
      : []
  })
  if (!offers.length && !issues.size && !unavailable) return null

  return (
    <section
      ref={ref}
      aria-label="Starting Equipment"
      className={highlighted ? 'animate-route-focus' : undefined}
    >
      <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        Starting Equipment
      </h4>
      {offers.length > 0 && (
        <div className="border-y border-border">
          {offers.map(({ index, hasAlternatives, entries }) => (
            <div key={index} className="border-b border-border/50 px-4 py-2 last:border-b-0">
              {hasAlternatives && (
                <p className="mb-1 text-xs font-medium text-muted-foreground">Choose one</p>
              )}
              <ul className="space-y-1">
                {entries.map(({ key, label }) => (
                  <li key={key} className="flex items-baseline gap-3 text-xs">
                    <span className="shrink-0 text-muted-foreground" aria-hidden="true">
                      •
                    </span>
                    <span>{label}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
      {[...issues].map((issue) => (
        <p key={issue} className="mt-2 text-xs text-warning-foreground">
          {issue}
        </p>
      ))}
      {unavailable && (
        <p className="mt-2 text-xs text-warning-foreground">
          Restore the background’s sources to change its starting equipment.
        </p>
      )}
    </section>
  )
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
              <Badge key={id} variant="secondary" className="max-w-full whitespace-normal text-xs">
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
                  <Badge
                    key={name}
                    variant="outline"
                    className="max-w-full whitespace-normal text-xs"
                  >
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

function BackgroundDetails2024({
  background,
  proficiencies,
  equipment,
}: {
  background: Background5e
  proficiencies: ReactNode
  equipment: ReactNode
}) {
  const narrativeEntries = getBackgroundNarrativeEntries(background)

  return (
    <div className="space-y-5">
      {proficiencies}
      {equipment}

      {narrativeEntries.length > 0 && (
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
      )}
    </div>
  )
}

function BackgroundDetails2014({
  background,
  proficiencies,
  equipment,
}: {
  background: Background5e
  proficiencies: ReactNode
  equipment: ReactNode
}) {
  const namedSections = getBackgroundEntries(background).filter((s) => !!s.name)

  return (
    <div className="space-y-5">
      {proficiencies}
      {equipment}

      {namedSections.length > 0 && (
        <div className="mx-auto w-full max-w-[72ch]">
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Features
          </h4>
          <div className="border-t border-border">
            {namedSections.map((section, i) => (
              <div key={section.name ?? i} className="border-b border-border py-3">
                {section.name && <div className="font-semibold text-sm mb-1.5">{section.name}</div>}
                {section.entries.map((entry, idx) => (
                  <GameContent
                    key={typeof entry === 'string' ? `${idx}:${entry}` : idx}
                    entry={entry}
                    className="text-sm leading-relaxed text-muted-foreground [&_ul]:list-disc [&_ul]:ml-4 [&_li]:my-1 [&_p]:my-1 [&_strong]:font-semibold [&_em]:italic [&_table]:text-xs [&_table]:w-full [&_th]:font-semibold [&_th]:text-left [&_td]:py-0.5"
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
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
    <EquipmentSection
      ref={equipmentFocusRef}
      highlighted={equipmentHighlighted}
      equipmentBlocks={equipmentBlocks}
      unavailable={equipmentUnavailable}
    />
  )
  return (
    <ScrollArea className="flex-1 overflow-hidden">
      <WorkspaceDetailContent>
        {selectedBackground ? (
          revised ? (
            <BackgroundDetails2024
              background={selectedBackground}
              proficiencies={proficiencyTiles}
              equipment={equipment}
            />
          ) : (
            <BackgroundDetails2014
              background={selectedBackground}
              proficiencies={proficiencyTiles}
              equipment={equipment}
            />
          )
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
