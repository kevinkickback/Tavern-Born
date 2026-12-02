import { Brain, Translate, Wrench } from '@phosphor-icons/react'
import type { ReactNode, Ref } from 'react'
import { toast } from 'sonner'
import { GameContent } from '@/components/editor/GameContent'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { WorkspaceDetailContent } from '@/components/workspace'
import {
  formatEquipmentOptionEntries,
  type ResolvedEquipmentBlock,
} from '@/lib/5etools/startingEquipment'
import { formatProficiencyLabel } from '@/lib/displayLabels'
import { cn } from '@/lib/utils'
import {
  type BackgroundProficiencyDetails,
  getBackgroundEntries,
  getBackgroundNarrativeEntries,
} from '@/pages/build/background/model/data'
import type { Background5e } from '@/types/5etools'

interface BuildBackgroundDetailsPanelProps {
  selectedBackground?: Background5e
  proficiencies: Record<'skills' | 'languages' | 'tools', BackgroundProficiencyDetails>
  equipmentBlocks: ResolvedEquipmentBlock[]
  bgEquipmentChoices: string[]
  onApplyEquipment?: () => void
  equipmentUnavailable?: boolean
  equipmentFocusRef?: Ref<HTMLDivElement>
  equipmentHighlighted?: boolean
  missingBackground?: boolean
}

function EquipmentSection({
  equipmentBlocks,
  bgEquipmentChoices,
  onApplyEquipment,
  ref,
  highlighted,
  unavailable,
}: {
  equipmentBlocks: ResolvedEquipmentBlock[]
  bgEquipmentChoices: string[]
  onApplyEquipment?: () => void
  ref?: Ref<HTMLDivElement>
  highlighted?: boolean
  unavailable?: boolean
}) {
  const allItems: string[] = []
  const issues = new Set<string>()
  for (const block of equipmentBlocks) {
    const key = block.isFixed
      ? '_'
      : (bgEquipmentChoices[block.index] || block.choiceKeys[0]).toLowerCase()
    const pkg = block.options[key]
    if (!pkg) continue
    allItems.push(...formatEquipmentOptionEntries(pkg))
    for (const issue of pkg.fixedIssues ?? []) issues.add(issue)
  }
  if (allItems.length === 0 && issues.size === 0 && !onApplyEquipment && !unavailable) return null

  return (
    <div ref={ref} className={highlighted ? 'animate-route-focus' : undefined}>
      <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        Starting Equipment
      </h4>
      {allItems.length > 0 && (
        <div className="border-y border-border">
          {allItems.map((item, i) => (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: stable positional list
              key={i}
              className={cn(
                'flex items-center gap-3 px-4 py-2',
                i < allItems.length - 1 && 'border-b border-border/50',
              )}
            >
              <span className="text-xs text-muted-foreground shrink-0">•</span>
              <span className="text-xs">{item}</span>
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
      {onApplyEquipment && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-2"
          onClick={() => {
            try {
              onApplyEquipment()
            } catch (error) {
              toast.error(
                error instanceof Error ? error.message : 'The package could not be applied.',
              )
            }
          }}
        >
          Apply current package
        </Button>
      )}
    </div>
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
            {proficiencies.badges.map((name) => (
              <Badge
                key={name}
                variant="secondary"
                className="max-w-full whitespace-normal text-xs"
              >
                {formatProficiencyLabel(name)}
              </Badge>
            ))}
          </div>
        )}
        {proficiencies.choices.map(({ id, instruction, options }) => (
          <div key={id} className="space-y-1">
            <p className="text-xs font-medium text-muted-foreground">{instruction}</p>
            {options.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {options.map(({ name, status }) => (
                  <Badge
                    key={name}
                    variant="outline"
                    className={cn(
                      'max-w-full whitespace-normal text-xs',
                      status === 'Selected' && 'border-primary/30 bg-primary/10 text-primary',
                      status === 'Already proficient' && 'text-muted-foreground',
                    )}
                  >
                    {formatProficiencyLabel(name)}
                    {status && ` · ${status}`}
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
  bgEquipmentChoices,
  onApplyEquipment,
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
        label={revised ? 'Tool Proficiency' : 'Tools'}
        proficiencies={proficiencies.tools}
      />
    </div>
  )
  const equipment = (
    <EquipmentSection
      ref={equipmentFocusRef}
      highlighted={equipmentHighlighted}
      equipmentBlocks={equipmentBlocks}
      bgEquipmentChoices={bgEquipmentChoices}
      onApplyEquipment={onApplyEquipment}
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
