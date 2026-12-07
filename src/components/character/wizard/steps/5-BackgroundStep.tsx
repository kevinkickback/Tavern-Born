import { MagnifyingGlass, X } from '@phosphor-icons/react'
import { useEffect, useMemo, useState } from 'react'
import { AbilityBonusAlternatives } from '@/components/character/AbilityBonusAlternatives'
import { BackgroundAbilityBonusPanel } from '@/components/character/AbilityBonusPanels'
import { GameContent } from '@/components/editor/GameContent'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { formatBackgroundAbilityPatterns } from '@/lib/calculations/abilityScoreDisplay'
import {
  type BackgroundAbilityData,
  getBackgroundAbilityData,
} from '@/lib/calculations/abilityScores'
import { isFixedBackgroundAbilityBlock } from '@/lib/calculations/originAbilityChoices'
import { normalizeBackgroundForOriginSystem } from '@/lib/calculations/originSystem'
import { formatProficiencyLabel } from '@/lib/displayLabels'
import { applyBackgroundGrants } from '@/lib/provenance/applyBackgroundGrants'
import { parseFeatGrantBlocks } from '@/lib/provenance/applyFeatAndOptionalFeatureGrants'
import { emptyProvenance } from '@/lib/provenance/ledger'
import type { RecursiveLookup } from '@/lib/renderer/recursiveTooltip'
import { cn } from '@/lib/utils'
import { getBackgroundProficiencyDetails } from '@/pages/build/background/model/data'
import type { Background5e } from '@/types/5etools'
import { DetailFeatures, DetailRow, DetailSection } from '../../DetailCards'
import { TraitTooltip } from '../../TraitTooltip'
import {
  CreatorOriginChoiceDetails,
  type CreatorOriginChoiceProps,
} from '../CreatorOriginChoiceDetails'
import { sortCreatorOptions } from '../sortCreatorOptions'
import type { StepProps } from '../types'

interface BackgroundStepProps extends StepProps, CreatorOriginChoiceProps {
  backgroundAbilityData?: BackgroundAbilityData
  backgrounds: Background5e[]
  recursiveLookup: RecursiveLookup
}

export function BackgroundStep({
  data,
  onChange,
  backgrounds,
  recursiveLookup,
  backgroundAbilityData,
  ...choiceProps
}: BackgroundStepProps) {
  const [search, setSearch] = useState('')
  const filteredBackgrounds = backgrounds
  const orderedBackgrounds = useMemo(() => sortCreatorOptions(backgrounds), [backgrounds])

  const searchFilteredBackgrounds = useMemo(() => {
    const query = search.trim().toLowerCase()
    if (!query) return orderedBackgrounds

    return orderedBackgrounds.filter(
      (bg) => bg.name.toLowerCase().includes(query) || bg.source.toLowerCase().includes(query),
    )
  }, [orderedBackgrounds, search])

  useEffect(() => {
    if (filteredBackgrounds.length === 0) return

    const hasValidSelection = filteredBackgrounds.some(
      (bg) => bg.name === data.background && (bg.source ?? '') === (data.backgroundSource ?? ''),
    )
    if (hasValidSelection) return

    const firstBackground = filteredBackgrounds[0]
    if (!firstBackground) return

    onChange({
      background: firstBackground.name,
      backgroundSource: firstBackground.source ?? '',
    })
  }, [data.background, data.backgroundSource, filteredBackgrounds, onChange])

  const selectedBackground = data.background
    ? data.backgroundSource
      ? filteredBackgrounds.find(
          (bg) => bg.name === data.background && (bg.source ?? '') === data.backgroundSource,
        )
      : filteredBackgrounds.find((bg) => bg.name === data.background)
    : undefined

  const backgroundFeature = selectedBackground
    ? getBackgroundFeatureBlock(selectedBackground.entries ?? [])
    : null
  const featureEntries = backgroundFeature?.entries ?? []
  const originBackground = normalizeBackgroundForOriginSystem(selectedBackground, data.originSystem)
  const abilityPatterns = formatBackgroundAbilityPatterns(
    getBackgroundAbilityData(originBackground),
  )
  const originFeats = parseFeatGrantBlocks(originBackground?.feats)
  const proficiencies = getBackgroundProficiencyDetails(
    originBackground,
    originBackground
      ? applyBackgroundGrants(originBackground, emptyProvenance())
      : emptyProvenance(),
  )

  const { blockIndex = 0, choices = [] } = data.backgroundAsi ?? {}
  const block = backgroundAbilityData?.blocks[blockIndex]
  const fixed = isFixedBackgroundAbilityBlock(block)
  const hasAbilityChoice =
    !!backgroundAbilityData && !!block && (!fixed || backgroundAbilityData.blocks.length > 1)
  const abilityChoices = hasAbilityChoice && (
    <BackgroundAbilityBonusPanel
      layout="inline"
      data={backgroundAbilityData}
      block={block}
      blockIndex={blockIndex}
      choices={choices}
      fixedAssignment={fixed}
      onChoicesChange={(index, picks) =>
        onChange({ backgroundAsi: { blockIndex: index, choices: picks } })
      }
    />
  )

  return (
    <div className="grid min-w-0 gap-5 md:min-h-0 md:flex-1 md:grid-cols-[minmax(13rem,1fr)_minmax(0,2.6fr)] md:gap-6">
      <div className="flex h-44 min-h-0 min-w-0 flex-col md:h-auto">
        <div className="shrink-0 pb-3">
          <div className="flex items-center gap-2 mb-2">
            <h3 className="font-semibold text-sm">
              Backgrounds
              <span className="text-muted-foreground font-normal ml-1">
                ({filteredBackgrounds.length})
              </span>
            </h3>
          </div>
          <div className="relative">
            <MagnifyingGlass className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search backgrounds..."
              className="h-8 pl-8 pr-8 text-sm"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-2">
          {searchFilteredBackgrounds.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground text-sm">
              No backgrounds found.
            </div>
          ) : (
            searchFilteredBackgrounds.map((bg) => {
              const isSelected =
                bg.name === data.background && (bg.source ?? '') === (data.backgroundSource ?? '')

              return (
                <button
                  type="button"
                  key={`${bg.name}|${bg.source ?? ''}`}
                  onClick={() =>
                    onChange({
                      background: bg.name,
                      backgroundSource: bg.source ?? '',
                    })
                  }
                  aria-pressed={isSelected}
                  className={cn(
                    'w-full text-left px-3 py-2.5 rounded-md transition-colors text-sm border',
                    isSelected
                      ? 'border-primary/50 bg-primary/10 text-foreground'
                      : 'bg-workspace-pane hover:bg-surface-hover border-transparent',
                  )}
                >
                  <div className="font-semibold truncate">{bg.name}</div>
                  <div className="text-xs text-muted-foreground mt-0.5 font-mono">{bg.source}</div>
                </button>
              )
            })
          )}
        </div>
      </div>

      <CreatorOriginChoiceDetails
        key={JSON.stringify([selectedBackground?.name, selectedBackground?.source])}
        kind="Background"
        entity={selectedBackground}
        {...choiceProps}
        abilityChoices={abilityChoices}
        description={
          selectedBackground && (
            <div>
              {Object.values(proficiencies).some(
                ({ badges, choices }) => badges.length || choices.length,
              ) && (
                <div className="grid auto-cols-fr divide-y divide-border border-y border-border bg-workspace-pane @min-[23rem]:grid-flow-col @min-[23rem]:divide-x @min-[23rem]:divide-y-0">
                  {(['skills', 'languages', 'tools'] as const).map((domain) => {
                    const proficiency = proficiencies[domain]
                    if (!proficiency.badges.length && !proficiency.choices.length) return null
                    const label = {
                      skills: 'Skill Proficiencies',
                      languages: 'Languages',
                      tools: 'Tool Proficiencies',
                    }[domain]
                    return (
                      <DetailSection key={domain} label={label}>
                        <div className="flex flex-wrap justify-center gap-1">
                          {proficiency.badges.map(({ id, label }) => (
                            <Badge key={id} variant="outline">
                              {formatProficiencyLabel(label)}
                            </Badge>
                          ))}
                          {proficiency.choices.map(({ id, instruction, options }) => (
                            <p key={id} className="basis-full text-xs text-muted-foreground">
                              {instruction} from {options.map(formatProficiencyLabel).join(', ')}
                            </p>
                          ))}
                        </div>
                      </DetailSection>
                    )
                  })}
                </div>
              )}
              {abilityPatterns.length > 0 && (
                <DetailRow label="Ability Score Bonuses">
                  <p className="text-sm text-muted-foreground">
                    {data.originSystem === '2024' ? (
                      <AbilityBonusAlternatives options={abilityPatterns} />
                    ) : (
                      abilityPatterns.join(' or ')
                    )}
                  </p>
                </DetailRow>
              )}
              {originFeats.length > 0 && (
                <DetailRow label="Origin Feat">
                  <ul className="space-y-1 text-sm">
                    {originFeats.map((feat, index) => (
                      <li key={JSON.stringify([feat, index])}>
                        {feat.type === 'fixed' ? (
                          <GameContent
                            entry={`{@feat ${feat.name}|${feat.source}${feat.variant ? `|${feat.name} (${feat.variant})` : ''}}`}
                            recursiveLookup={recursiveLookup}
                          />
                        ) : (
                          'Choose an origin feat'
                        )}
                      </li>
                    ))}
                  </ul>
                </DetailRow>
              )}
              {featureEntries.length > 0 && backgroundFeature && (
                <DetailFeatures label="Background Feature">
                  <TraitTooltip
                    name={backgroundFeature.name}
                    source={selectedBackground.source}
                    entries={featureEntries}
                    previewKey={JSON.stringify([
                      'background-feature',
                      selectedBackground.name,
                      selectedBackground.source,
                      backgroundFeature.name,
                    ])}
                    recursiveLookup={recursiveLookup}
                  />
                </DetailFeatures>
              )}
            </div>
          )
        }
      />
    </div>
  )
}

function getBackgroundFeatureBlock(
  entries: unknown[],
): { name: string; entries: unknown[] } | null {
  const featureBlock = entries.find((entry) => {
    if (!entry || typeof entry !== 'object') return false
    const record = entry as { name?: unknown; entries?: unknown[] }
    return (
      typeof record.name === 'string' &&
      /^feature\b/i.test(record.name) &&
      Array.isArray(record.entries)
    )
  })

  if (!featureBlock || typeof featureBlock !== 'object') {
    return null
  }

  const featureName = (featureBlock as { name?: unknown }).name
  const featureEntries = (featureBlock as { entries?: unknown[] }).entries

  return {
    name:
      typeof featureName === 'string' && featureName.trim().length > 0
        ? featureName.replace(/^feature\s*:?\s*/i, '').trim()
        : 'Unnamed Feature',
    entries: Array.isArray(featureEntries) ? featureEntries : [],
  }
}
