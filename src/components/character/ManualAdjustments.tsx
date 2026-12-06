import { Heart, PersonSimpleRun, Scroll, Shield } from '@phosphor-icons/react'
import { useState } from 'react'
import { ArmorClassModal } from '@/components/modals/ArmorClassModal'
import { HitPointsModal } from '@/components/modals/HitPointsModal'
import { MovementModal } from '@/components/modals/MovementModal'
import { Button } from '@/components/ui/button'

export function ManualAdjustments() {
  const [openStat, setOpenStat] = useState<'hp' | 'ac' | 'movement' | null>(null)

  return (
    <aside aria-label="Manual Adjustments" className="overview-adjustments flex min-w-0 flex-col">
      <div className="flex min-h-11 shrink-0 items-center gap-2 pb-1">
        <Scroll className="size-5 shrink-0 text-primary" weight="duotone" aria-hidden />
        <h2 className="text-base font-semibold">Manual Adjustments</h2>
      </div>
      <div className="overview-stat-controls grid gap-2">
        <HitPointsModal
          open={openStat === 'hp'}
          onOpenChange={(open) => setOpenStat(open ? 'hp' : null)}
          trigger={
            <Button variant="outline" size="sm" className="w-full">
              <Heart className="text-primary" weight="regular" aria-hidden />
              <span>Manage hit points</span>
            </Button>
          }
        />
        <ArmorClassModal
          open={openStat === 'ac'}
          onOpenChange={(open) => setOpenStat(open ? 'ac' : null)}
          trigger={
            <Button variant="outline" size="sm" className="w-full">
              <Shield className="text-primary" weight="regular" aria-hidden />
              <span>Manage armor class</span>
            </Button>
          }
        />
        <MovementModal
          open={openStat === 'movement'}
          onOpenChange={(open) => setOpenStat(open ? 'movement' : null)}
          trigger={
            <Button variant="outline" size="sm" className="w-full">
              <PersonSimpleRun className="text-primary" weight="regular" aria-hidden />
              <span>Manage movement</span>
            </Button>
          }
        />
      </div>
    </aside>
  )
}
