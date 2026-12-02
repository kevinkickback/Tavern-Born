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
  getBackgroundEntries,
  getBackgroundNarrativeEntries,
} from '@/pages/build/background/model/data'
import type { Background5e } from '@/types/5etools'

interface BuildBackgroundDetailsPanelProps {
  selectedBackground?: Background5e
  skillNames: string[]
  languageNames: string[]
  toolNames: string[]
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

function StatTile({
  icon,
  label,
  value,
  className,
}: {
  icon: ReactNode
  label: string
  value: string
  className?: string
}) {
  return (
    <div className={cn('flex min-h-16 items-center gap-3 px-3 py-2.5', className)}>
      <div className="shrink-0 text-primary">{icon}</div>
      <div className="min-w-0">
        <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
          {label}
        </p>
        <p className="mt-0.5 truncate text-sm font-semibold" title={value}>
          {value}
        </p>
      </div>
    </div>
  )
}

function BackgroundDetails2024({
  background,
  skillNames,
  toolNames,
  equipment,
}: {
  background: Background5e
  skillNames: string[]
  toolNames: string[]
  equipment: ReactNode
}) {
  const narrativeEntries = getBackgroundNarrativeEntries(background)

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 border-y border-border">
        <StatTile
          icon={<Brain className="size-4" weight="fill" />}
          label="Skills"
          value={skillNames.length > 0 ? skillNames.join(' · ') : '—'}
          className="border-r border-border"
        />
        <StatTile
          icon={<Wrench className="size-4" weight="fill" />}
          label="Tool Proficiency"
          value={toolNames.length > 0 ? toolNames.join(', ') : '—'}
        />
      </div>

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
  skillNames,
  languageNames,
  toolNames,
  equipment,
}: {
  background: Background5e
  skillNames: string[]
  languageNames: string[]
  toolNames: string[]
  equipment: ReactNode
}) {
  const namedSections = getBackgroundEntries(background).filter((s) => !!s.name)

  return (
    <div className="space-y-5">
      <div className="border-y border-border">
        <div className="flex min-h-16 items-center gap-3 px-3 py-2.5">
          <Brain className="size-4 shrink-0 text-primary" weight="fill" />
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide mb-1.5">
              Skill Proficiencies
            </p>
            {skillNames.length > 0 ? (
              <div className="flex flex-wrap gap-1">
                {skillNames.map((name) => (
                  <Badge key={name} variant="secondary" className="text-xs">
                    {formatProficiencyLabel(name)}
                  </Badge>
                ))}
              </div>
            ) : (
              <span className="text-xs text-muted-foreground">—</span>
            )}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 border-y border-border">
        <div className="min-h-16 border-r border-border p-3">
          <div className="mb-2 flex items-center gap-2">
            <Translate className="size-4 shrink-0 text-primary" weight="fill" />
            <p className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">
              Languages
            </p>
          </div>
          {languageNames.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {languageNames.map((name) => (
                <Badge key={name} variant="secondary" className="text-xs">
                  {formatProficiencyLabel(name)}
                </Badge>
              ))}
            </div>
          ) : (
            <span className="text-xs text-muted-foreground">—</span>
          )}
        </div>

        <div className="min-h-16 p-3">
          <div className="mb-2 flex items-center gap-2">
            <Wrench className="size-4 shrink-0 text-primary" weight="fill" />
            <p className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">
              Tools
            </p>
          </div>
          {toolNames.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {toolNames.map((name) => (
                <Badge key={name} variant="secondary" className="text-xs">
                  {formatProficiencyLabel(name)}
                </Badge>
              ))}
            </div>
          ) : (
            <span className="text-xs text-muted-foreground">—</span>
          )}
        </div>
      </div>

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
  skillNames,
  languageNames,
  toolNames,
  equipmentBlocks,
  bgEquipmentChoices,
  onApplyEquipment,
  equipmentFocusRef,
  equipmentHighlighted,
  equipmentUnavailable,
  missingBackground,
}: BuildBackgroundDetailsPanelProps) {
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
          selectedBackground.edition === 'one' ? (
            <BackgroundDetails2024
              background={selectedBackground}
              skillNames={skillNames}
              toolNames={toolNames}
              equipment={equipment}
            />
          ) : (
            <BackgroundDetails2014
              background={selectedBackground}
              skillNames={skillNames}
              languageNames={languageNames}
              toolNames={toolNames}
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
