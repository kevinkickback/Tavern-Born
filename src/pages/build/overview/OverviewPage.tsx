import { type ComponentProps, startTransition, useEffect, useState } from 'react'
import { AnchoredHint, WorkspaceBody, WorkspacePage } from '@/components/workspace'
import { useArmorClass } from '@/hooks/character/useArmorClass'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useHitPoints } from '@/hooks/character/useHitPoints'
import { useSkills } from '@/hooks/character/useSkills'
import { useOneTimeHint } from '@/hooks/ui/useOneTimeHint'
import { useCharacterStore } from '@/store/characterStore'
import { OverviewSectionsPlaceholder } from './OverviewSkeleton'
import { OverviewSummary } from './OverviewSummary'
import './overview.css'

type OverviewSectionsModule = typeof import('./OverviewSections')
let loadedSections: OverviewSectionsModule | undefined

function DeferredOverviewSections(
  props: ComponentProps<OverviewSectionsModule['OverviewSections']>,
) {
  const [sections, setSections] = useState<OverviewSectionsModule | 'unavailable' | undefined>(
    loadedSections,
  )

  useEffect(() => {
    if (sections) return
    let detached = false
    // Keep the summary visible while the lower sections load, without a route-level fallback.
    void import('./OverviewSections').then(
      (module) => {
        loadedSections = module
        if (!detached) startTransition(() => setSections(module))
      },
      () => {
        if (!detached) setSections('unavailable')
      },
    )
    return () => {
      detached = true
    }
  }, [sections])

  if (sections === 'unavailable') {
    return (
      <p role="alert" className="border-l-2 border-border px-3 py-3 text-muted-foreground">
        Character details couldn’t load.
      </p>
    )
  }
  if (!sections) return <OverviewSectionsPlaceholder />
  const { OverviewSections } = sections
  return <OverviewSections {...props} />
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
        dismissLabel="Dismiss Level Up hint"
        dismissOnReferenceAction
      >
        Use Level Up for guided advancement. To change levels directly, use Manual Adjustments
        below.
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
            <DeferredOverviewSections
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
