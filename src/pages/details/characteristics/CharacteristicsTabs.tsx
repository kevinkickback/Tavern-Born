import { Brain, IdentificationCard, Scroll, Users } from '@phosphor-icons/react'
import { handleTabListKeyDown } from '@/components/ui/tabKeyboardNavigation'
import { WorkspacePaneHeader } from '@/components/workspace'
import type { CharacteristicsSection } from './model'

const SECTIONS = [
  ['identity', 'Identity', IdentificationCard],
  ['personality', 'Personality', Brain],
  ['story', 'Backstory', Scroll],
  ['connections', 'Connections', Users],
] as const

interface CharacteristicsTabsProps {
  activeSection: CharacteristicsSection
  idPrefix: string
  onChange: (section: CharacteristicsSection) => void
}

export function CharacteristicsTabs({
  activeSection,
  idPrefix,
  onChange,
}: CharacteristicsTabsProps) {
  return (
    <WorkspacePaneHeader ariaLabel="Characteristic sections" className="overflow-x-auto">
      <div
        className="flex h-full min-w-max items-stretch gap-5"
        role="tablist"
        aria-label="Characteristic sections"
        onKeyDown={handleTabListKeyDown}
      >
        {SECTIONS.map(([value, label, Icon]) => {
          const selected = activeSection === value
          return (
            <button
              key={value}
              id={`${idPrefix}-tab-${value}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`${idPrefix}-panel-${value}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(value)}
              className="workspace-pane-tab"
            >
              <Icon className="size-4" weight={selected ? 'fill' : 'regular'} />
              {label}
            </button>
          )
        })}
      </div>
    </WorkspacePaneHeader>
  )
}
