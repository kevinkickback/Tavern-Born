import type { ComponentProps } from 'react'
import { AnchoredHint, WorkspaceBody, WorkspacePage } from '@/components/workspace'
import { useArmorClass } from '@/hooks/character/useArmorClass'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useHitPoints } from '@/hooks/character/useHitPoints'
import { useSkills } from '@/hooks/character/useSkills'
import { createProgressiveChunk } from '@/hooks/ui/createProgressiveChunk'
import { useOneTimeHint } from '@/hooks/ui/useOneTimeHint'
import { useCharacterStore } from '@/store/characterStore'
import { OverviewSectionsPlaceholder } from './OverviewSkeleton'
import { OverviewSummary } from './OverviewSummary'
import './overview.css'

type OverviewSectionsModule = typeof import('./OverviewSections')
const useOverviewSections = createProgressiveChunk(() => import('./OverviewSections'))

function OverviewDetails(props: ComponentProps<OverviewSectionsModule['OverviewSections']>) {
  const sections = useOverviewSections()
  if (!sections) return <OverviewSectionsPlaceholder />
  if ('error' in sections) {
    return (
      <p role="alert" className="border-l-2 border-border px-3 py-3 text-muted-foreground">
        Character details couldn’t load.
      </p>
    )
  }
  return <sections.module.OverviewSections {...props} />
}

export function BuildOverviewPage() {
  const character = useCharacterStore((state) => state.activeCharacter)
  const calculation = useCharacterCalculationContext(character)
  const { effectiveAC } = useArmorClass()
  const { effectiveMaxHP, hitDicePools } = useHitPoints()
  const skillChecks = useSkills()
  const levelUpHint = useOneTimeHint(
    'class-level-up-banner',
    '[data-level-up-button="true"]',
    Boolean(character && calculation),
  )

  if (!character || !calculation) return null

  return (
    <WorkspacePage>
      <AnchoredHint
        position={levelUpHint.position}
        width={320}
        onDismiss={levelUpHint.dismiss}
        dismissLabel="Dismiss level up hint"
        dismissOnReferenceAction
      >
        Level up is available on any of the editor pages. Use it for guided character advancement.
      </AnchoredHint>
      <WorkspaceBody className="overview-stable-scroll bg-workspace-pane p-4">
        <div className="@container mx-auto w-full max-w-7xl">
          <div key={character.id} className="overview-portrait-dashboard">
            <OverviewSummary
              calculation={calculation}
              effectiveAC={effectiveAC}
              effectiveMaxHP={effectiveMaxHP}
              passivePerception={skillChecks.passivePerception}
            />
            <OverviewDetails
              character={character}
              calculation={calculation}
              hitDicePools={hitDicePools}
              skillChecks={skillChecks}
            />
          </div>
        </div>
      </WorkspaceBody>
    </WorkspacePage>
  )
}
