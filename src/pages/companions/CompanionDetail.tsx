import type { Ref } from 'react'
import { GameContent } from '@/components/editor/GameContent'
import { Badge } from '@/components/ui/badge'
import { useRecursiveLookup } from '@/hooks/data/useRecursiveLookup'
import { asObject } from '@/lib/5etools/parsers/shared'
import type { RosterCompanion } from '@/lib/character/companionDetails'
import {
  type getCharacterCompanionStats,
  getCompanionStatFacts,
} from '@/lib/character/companionStats'
import { companionGearEntries } from '@/lib/character/manualCompanionStats'
import { withStableContentKeys } from '@/lib/renderer/stableContentKeys'
import { cn } from '@/lib/utils'
import { CompanionMountWarning } from './CompanionMountWarning'

type CompanionStats = ReturnType<typeof getCharacterCompanionStats>
type RuleSections = NonNullable<CompanionStats['stat']>['sections']

const previewFactLabels = [
  'Saving Throws',
  'Skills',
  'Senses',
  'Languages',
  'Challenge',
  'Proficiency Bonus',
]

const editableSections: RuleSections = [
  { id: 'traits', title: 'Traits', intro: [], entries: [] },
  { id: 'actions', title: 'Actions', intro: [], entries: [] },
]

function completePreviewSections(sections: RuleSections) {
  return [
    ...sections.filter(({ id }) => id === 'description'),
    ...editableSections.map((empty) => sections.find(({ id }) => id === empty.id) ?? empty),
    ...sections.filter(
      ({ id }) => id !== 'description' && !editableSections.some((empty) => empty.id === id),
    ),
  ]
}

function CompanionEquipment({ stats }: { stats: CompanionStats }) {
  const lookup = useRecursiveLookup()
  const gear = companionGearEntries(stats.creature)
  if (!gear.length) return null
  return (
    <section className="space-y-2 border-t border-border pt-3">
      <h3 className="text-lg font-semibold">Equipment</h3>
      <GameContent entry={{ type: 'list', items: gear }} recursiveLookup={lookup} />
    </section>
  )
}

function CompanionRuleSections({ sections }: { sections: RuleSections }) {
  const recursiveLookup = useRecursiveLookup()
  return sections.map((section) => (
    <section key={section.id} className="space-y-1.5 border-t border-border pt-3">
      <h3 className="text-lg font-semibold">{section.title}</h3>
      {!section.entries.length && <p className="text-muted-foreground">—</p>}
      {withStableContentKeys([...section.intro, ...section.entries], section.id).map(
        ({ entry, key }) => (
          <GameContent key={key} entry={entry} recursiveLookup={recursiveLookup} />
        ),
      )}
    </section>
  ))
}

function CompanionStatSummary({
  stats,
  showEmptyFields,
  showSheetHp,
}: {
  stats: CompanionStats
  showEmptyFields: boolean
  showSheetHp: boolean
}) {
  const recursiveLookup = useRecursiveLookup()
  const { stat } = stats
  if (!stat) return null
  const { core, details } = getCompanionStatFacts(stats)
  if (showSheetHp)
    details.push(
      { label: 'Current HP', value: String(stats.sheetHp.currentHp) },
      { label: 'Temporary HP', value: String(stats.sheetHp.temporaryHp) },
    )
  const armor = asObject(stats.creature?.ac?.[0])
  const armorSources = Array.isArray(armor.from)
    ? armor.from.filter((source): source is string => typeof source === 'string')
    : []
  const armorContext = [
    armorSources.join(', '),
    typeof armor.condition === 'string' ? armor.condition : '',
  ]
    .filter(Boolean)
    .join(' ')
  const visibleDetails = showEmptyFields
    ? [
        ...previewFactLabels.map(
          (label) => details.find((detail) => detail.label === label) ?? { label, value: '—' },
        ),
        ...details.filter(({ label }) => !previewFactLabels.includes(label)),
      ]
    : details
  return (
    <>
      <dl className="companion-core-stats grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border">
        {core.map(({ label, value }) => (
          <div key={label} className="space-y-1 bg-surface-raised px-2 py-2 text-center">
            <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {label}
            </dt>
            <dd
              className={cn(
                'wrap-anywhere whitespace-pre-line font-medium tabular-nums',
                label !== 'Movement' && 'text-2xl leading-tight font-semibold',
                label === 'Max HP' && 'text-red-800 dark:text-red-400',
              )}
            >
              {value || '—'}
              {label === 'Armor class' && armorContext && (
                <GameContent
                  entry={armorContext}
                  className="mt-1 text-xs leading-snug font-normal text-muted-foreground"
                  recursiveLookup={recursiveLookup}
                />
              )}
            </dd>
          </div>
        ))}
      </dl>
      {(showEmptyFields || stat.abilities.some((ability) => ability.score != null)) && (
        <dl
          aria-label="Ability scores"
          className="companion-ability-totals grid grid-cols-3 gap-px overflow-hidden rounded-md border border-border bg-border"
        >
          {stat.abilities.map((ability) => (
            <div key={ability.key} className="bg-surface-raised px-2 py-1.5 text-center">
              <dt className="text-xs font-semibold text-muted-foreground">{ability.label}</dt>
              <dd className="font-medium tabular-nums">{ability.score ?? '—'}</dd>
              <dd className="text-xs tabular-nums text-muted-foreground">{ability.modifier}</dd>
            </div>
          ))}
        </dl>
      )}
      {visibleDetails.length > 0 && (
        <dl aria-label="Additional creature statistics" className="space-y-2">
          {visibleDetails.map(({ label, value }) => (
            <div key={label} className="flex flex-wrap items-baseline gap-x-2">
              <dt className="font-semibold">{label}</dt>
              <dd className="min-w-0">
                <GameContent entry={value} recursiveLookup={recursiveLookup} />
              </dd>
            </div>
          ))}
        </dl>
      )}
    </>
  )
}

export function CompanionDetail({
  companion,
  stats,
  headingRef,
  mountWarning,
  linkSources,
}: {
  companion: RosterCompanion
  stats: CompanionStats
  headingRef?: Ref<HTMLHeadingElement>
  mountWarning?: string
  linkSources?: boolean
}) {
  const { stat } = stats
  const formName = companion.creature?.name
  const showEmptyFields = companion.kind === 'manual'
  const spellCompanion = companion.kind === 'manual' ? companion : undefined
  const spellSetup = spellCompanion?.custom.spellSetup
  const wildSpell = linkSources && companion.kind === 'reference' && companion.wildForm?.declaration
  const sourceLinks =
    linkSources && spellCompanion && spellSetup
      ? [
          `{@spell ${spellSetup.spell.name}|${spellSetup.spell.source}}`,
          spellSetup.spell.source,
          `Level ${spellSetup.level}`,
          ...(spellCompanion.sourceLinks ?? []),
          spellCompanion.representedCreatures &&
            `Creatures represented ${spellCompanion.representedCreatures}`,
        ]
          .filter(Boolean)
          .join(' · ')
      : undefined
  const badge =
    companion.kind === 'manual'
      ? companion.custom.companionType
        ? companion.manualCompanionType
        : undefined
      : companion.label
  return (
    <article aria-label="Companion sheet" className="@container min-w-0 space-y-5">
      <header className="space-y-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h3
            ref={headingRef}
            tabIndex={-1}
            className="min-w-0 wrap-anywhere font-display text-2xl font-semibold"
          >
            {companion.name}
          </h3>
          {badge && <Badge variant="outline">{badge}</Badge>}
        </div>
        {stat?.subtitle && <p>{stat.subtitle}</p>}
        {(companion.kind !== 'manual' ||
          companion.custom.preset ||
          companion.custom.bestiary ||
          companion.custom.spellSetup) && (
          <p className="wrap-anywhere text-muted-foreground">
            {[
              companion.baseName,
              formName === companion.baseName ? undefined : formName,
              companion.source,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        )}
        {sourceLinks ? (
          <GameContent entry={sourceLinks} className="text-sm text-muted-foreground" />
        ) : (
          spellSetup && (
            <p className="text-sm text-muted-foreground">
              {spellSetup.spell.name} · {spellSetup.spell.source} · Level {spellSetup.level}
            </p>
          )
        )}
        {wildSpell ? (
          <GameContent
            entry={`${companion.label} rules · ${companion.featureSource} · {@spell ${wildSpell.name}|${wildSpell.source}}`}
            className="text-sm text-muted-foreground"
          />
        ) : (
          companion.kind !== 'manual' &&
          companion.featureSource && (
            <p className="text-sm text-muted-foreground">
              {companion.label} rules · {companion.featureSource}
            </p>
          )
        )}
      </header>
      <CompanionMountWarning message={mountWarning} />
      {stat ? (
        <>
          <CompanionStatSummary
            stats={stats}
            showEmptyFields={showEmptyFields}
            showSheetHp={
              companion.kind === 'reference' ||
              (companion.kind === 'manual' && !!companion.referenceOnly)
            }
          />
          <CompanionRuleSections
            sections={showEmptyFields ? completePreviewSections(stat.sections) : stat.sections}
          />
          <CompanionEquipment stats={stats} />
        </>
      ) : (
        <p className="text-muted-foreground">
          The exact companion rules are unavailable. Restore their source to view stats.
        </p>
      )}
      {companion.notes && (
        <section className="space-y-1.5 border-t border-border pt-3">
          <h3 className="text-lg font-semibold">Notes</h3>
          <p className="wrap-anywhere whitespace-pre-wrap">{companion.notes}</p>
        </section>
      )}
    </article>
  )
}
