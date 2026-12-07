import { MagicWand } from '@phosphor-icons/react'
import { Badge } from '@/components/ui/badge'
import { formatModifier, normalizeAbilityName } from '@/lib/calculations/abilityScores'
import { getSpellProfileDisplayLabel } from '@/lib/calculations/raceDisplay'
import type { RacialSpellcastingDetail } from '@/lib/calculations/spellProfiles.casting'
import { getClassIconUrl } from '@/lib/classIcons'
import { capitalizeLabel } from '@/lib/displayLabels'
import { cn } from '@/lib/utils'
import type { SpellProfile } from '@/types/character'

interface SpellcastingDetailLike {
  profileId: string
  className: string
  classLevel: number
  casterProgression: string
  spellcastingAbility?: string | null
  spellSaveDC: number | null
  spellAttackBonus: number | null
}

interface RacialProfileLike {
  id: string
  label: string
  racial?: SpellProfile['racial']
  castingAbility?: string
}

interface SharedSlotLike {
  level: number
  max: number
}

type PactSlotLike = SharedSlotLike

interface SpellcastingDetailsCardProps {
  isSpellcaster: boolean
  spellcastingDetails: SpellcastingDetailLike[]
  racialProfiles?: RacialProfileLike[]
  racialSpellcastingDetails?: RacialSpellcastingDetail[]
  featSpellcastingDetails?: readonly RacialSpellcastingDetail[]
  hasMultipleSpellcastingClasses: boolean
  sharedSlots: SharedSlotLike[]
  pactSlots: PactSlotLike[]
}

interface SpellSlotCapacityCardProps {
  pool: 'shared' | 'pact'
  slot: SharedSlotLike
}

function SpellSlotCapacityCard({ pool, slot }: SpellSlotCapacityCardProps) {
  return (
    <div
      className={cn(
        'flex min-w-[76px] flex-col items-center rounded-lg border px-2 py-2 text-center',
        pool === 'pact' ? 'border-warning/50 bg-warning/10' : 'border-accent/40 bg-accent/10',
      )}
    >
      <span className="font-bold text-lg leading-none tabular-nums">{slot.max}</span>
      <span className="mt-1 text-[10px] text-muted-foreground">Level {slot.level} slots</span>
    </div>
  )
}

export function SpellcastingDetailsCard({
  isSpellcaster,
  spellcastingDetails,
  racialProfiles = [],
  racialSpellcastingDetails = [],
  featSpellcastingDetails = [],
  hasMultipleSpellcastingClasses,
  sharedSlots,
  pactSlots,
}: SpellcastingDetailsCardProps) {
  const hasAnySpellcasting =
    isSpellcaster || racialProfiles.length > 0 || featSpellcastingDetails.length > 0
  const featProfiles = featSpellcastingDetails.map((detail) => ({
    id: detail.profileId,
    label: detail.sourceName,
    castingAbility: detail.spellcastingAbility,
    racial: undefined,
  }))
  return (
    <div className="space-y-4">
      {!hasAnySpellcasting ? (
        <p className="text-sm text-muted-foreground">
          This character has no spellcasting classes yet.
        </p>
      ) : (
        <>
          <div className="grid gap-3">
            {spellcastingDetails.map((detail) => {
              const classIconUrl = getClassIconUrl(detail.className)
              return (
                <div
                  key={detail.profileId}
                  className="overflow-hidden rounded-lg border border-border bg-surface-raised/55"
                >
                  <div className="flex items-center gap-3 border-b border-border bg-surface-raised px-3 py-2.5">
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-md border border-primary/30 bg-primary/10">
                      {classIconUrl ? (
                        <img
                          src={classIconUrl}
                          alt={detail.className}
                          className="h-5 w-5 opacity-80"
                        />
                      ) : (
                        <MagicWand className="h-5 w-5 text-primary" weight="duotone" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-sm leading-tight truncate">
                        {detail.className}
                      </p>
                      <p className="text-[11px] text-muted-foreground mt-0.5">
                        Level {detail.classLevel} · {detail.casterProgression}
                      </p>
                    </div>
                    {detail.spellcastingAbility ? (
                      <Badge variant="secondary" className="text-[10px] shrink-0">
                        {capitalizeLabel(detail.spellcastingAbility)}
                      </Badge>
                    ) : null}
                  </div>
                  <div className="flex divide-x divide-border/40">
                    <div className="flex-1 px-3 py-2.5">
                      <p className="text-[10px] text-muted-foreground uppercase tracking-wide">
                        Save DC
                      </p>
                      <p className="font-bold text-2xl leading-tight tabular-nums mt-0.5">
                        {detail.spellSaveDC ?? '—'}
                      </p>
                    </div>
                    <div className="flex-1 px-3 py-2.5">
                      <p className="text-[10px] text-muted-foreground uppercase tracking-wide">
                        Spell Attack
                      </p>
                      <p className="font-bold text-2xl leading-tight tabular-nums mt-0.5">
                        {detail.spellAttackBonus !== null
                          ? formatModifier(detail.spellAttackBonus)
                          : '—'}
                      </p>
                    </div>
                  </div>
                </div>
              )
            })}

            {[...racialProfiles, ...featProfiles].map((profile) => {
              const ability = profile.castingAbility
              const normalizedAbility = ability ? normalizeAbilityName(ability) : null
              const featDetail = featSpellcastingDetails.find(
                (candidate) => candidate.profileId === profile.id,
              )
              const isFeat = !!featDetail
              const detail =
                featDetail ??
                racialSpellcastingDetails.find((candidate) => candidate.profileId === profile.id)
              const spellSaveDC = detail?.spellSaveDC ?? null
              const spellAttackBonus = detail?.spellAttackBonus ?? null

              return (
                <div
                  key={profile.id}
                  className="overflow-hidden rounded-lg border border-border bg-surface-raised/55"
                >
                  <div className="flex items-center gap-3 border-b border-border bg-surface-raised px-3 py-2.5">
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-md border border-primary/30 bg-primary/10">
                      <MagicWand className="h-5 w-5 text-primary" weight="duotone" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-sm leading-tight truncate">
                        {getSpellProfileDisplayLabel(profile)}
                      </p>
                      <p className="text-[11px] text-muted-foreground mt-0.5">
                        {isFeat ? 'Feat Spellcasting' : 'Racial Spellcasting'}
                      </p>
                    </div>
                    {ability ? (
                      <Badge variant="secondary" className="text-[10px] shrink-0">
                        {capitalizeLabel(normalizedAbility ?? ability)}
                      </Badge>
                    ) : null}
                  </div>
                  <div className="flex divide-x divide-border/40">
                    <div className="flex-1 px-3 py-2.5">
                      <p className="text-[10px] text-muted-foreground uppercase tracking-wide">
                        Save DC
                      </p>
                      <p className="font-bold text-2xl leading-tight tabular-nums mt-0.5">
                        {spellSaveDC ?? '—'}
                      </p>
                    </div>
                    <div className="flex-1 px-3 py-2.5">
                      <p className="text-[10px] text-muted-foreground uppercase tracking-wide">
                        Spell Attack
                      </p>
                      <p className="font-bold text-2xl leading-tight tabular-nums mt-0.5">
                        {spellAttackBonus !== null ? formatModifier(spellAttackBonus) : '—'}
                      </p>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>

          {isSpellcaster ? (
            <div className="flex flex-wrap gap-x-8 gap-y-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-2">
                  {hasMultipleSpellcastingClasses ? 'Shared Spell Slots' : 'Spell Slots'}
                </p>
                <div className="flex flex-wrap gap-2">
                  {sharedSlots.length === 0 ? (
                    <span className="text-sm text-muted-foreground">No shared slots</span>
                  ) : (
                    sharedSlots.map((slot) => (
                      <SpellSlotCapacityCard
                        key={`shared-${slot.level}`}
                        pool="shared"
                        slot={slot}
                      />
                    ))
                  )}
                </div>
              </div>

              {pactSlots.length > 0 ? (
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-2">
                    Pact Magic Slots
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {pactSlots.map((slot) => (
                      <SpellSlotCapacityCard key={`pact-${slot.level}`} pool="pact" slot={slot} />
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}
