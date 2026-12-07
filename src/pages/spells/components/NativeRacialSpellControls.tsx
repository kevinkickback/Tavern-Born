import { useChoiceDetails } from '@/components/character/ChoiceDetails'
import { CreatorChoicePill, RaceChoiceRow } from '@/components/character/RaceChoiceRow'
import { ChoiceDropdown } from '@/components/character/WorkbenchChoiceSelect'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useFilteredGameData } from '@/hooks/data/useFilteredGameData'
import { useRouteFocusTarget } from '@/hooks/ui/useRouteFocusTarget'
import { getEntityLookupKey } from '@/lib/5etools/lookups'
import { resolveSpellReference } from '@/lib/5etools/spellResolvers'
import { normalizeAbilityName } from '@/lib/calculations/abilityScores'
import type { NativeRacialSpellOwner } from '@/lib/calculations/nativeRacialSpells'
import { getSpellProfileDisplayLabel } from '@/lib/calculations/raceDisplay'
import { parseSpellReference } from '@/lib/calculations/spellIdentity'
import { capitalizeLabel } from '@/lib/displayLabels'
import type { SpellProfile } from '@/types/character'

interface Props {
  profiles: SpellProfile[]
  owners: NativeRacialSpellOwner[] | null
  layout?: 'workbench'
  hideSpellTagRemoval?: boolean
  focusedRacialAbilityId?: string
  exact?: { choiceId?: string; control?: 'suite' | 'ability' }
  onSetSuite: (profileId: string, suiteId: string | undefined) => void
  onEditChoice: (profileId: string, choiceId: string) => void
  onClearChoice: (profileId: string, choiceId: string, selected: string[]) => void
  onSetAbility?: (profileId: string, ability: string) => void
}

/** Setup controls exist independently of granted rows, including empty native suites. */
export function NativeRacialSpellControls({
  profiles,
  owners,
  layout,
  hideSpellTagRemoval = false,
  focusedRacialAbilityId,
  exact,
  onSetSuite,
  onEditChoice,
  onClearChoice,
  onSetAbility,
}: Props) {
  const abilityFocus = useRouteFocusTarget<HTMLElement>(Boolean(focusedRacialAbilityId))
  const showDetails = useChoiceDetails()
  const { spells } = useFilteredGameData()
  const spellIndex = showDetails
    ? Object.fromEntries(
        spells.map((spell) => [getEntityLookupKey(spell.name, spell.source), spell]),
      )
    : undefined
  const isWorkbench = layout === 'workbench'
  return (
    <div className={isWorkbench ? undefined : 'mb-4 space-y-3'}>
      {profiles.map((profile) => {
        const state = profile.racial
        if (!state) return null
        const label = getSpellProfileDisplayLabel(profile)
        const rowTitle = (title: string) =>
          isWorkbench && profiles.length > 1 ? `${title} · ${label}` : title
        const live = owners?.find((owner) => owner.id === profile.id)
        const hasAbilityChoice =
          !!onSetAbility && !!state.suite && !!profile.castingAbilityOptions?.length
        if (live && state.mode === 'mandatory' && !profile.choices?.length && !hasAbilityChoice)
          return null
        const suites = live?.suites.map((suite, index) => ({
          id: suite.id,
          name:
            suite.block.name ??
            (suite.block.grants.length
              ? suite.block.grants
                  .map((grant) => parseSpellReference(grant.spellName).name)
                  .join(', ')
              : `Spell suite ${index + 1}`),
        }))
        const abilityName = (ability: string) =>
          capitalizeLabel(normalizeAbilityName(ability) ?? ability)
        const suiteControls = (!exact || exact.control === 'suite') &&
          state.mode === 'alternative' && (
            <>
              <Select
                value={state.suite?.id ?? ''}
                disabled={!live}
                onValueChange={(value) => onSetSuite(profile.id, value)}
              >
                <SelectTrigger
                  aria-label={`${label} spell suite`}
                  className={isWorkbench ? 'min-w-40 max-w-full' : 'min-w-0 flex-1'}
                >
                  <SelectValue placeholder="Choose spell suite" />
                </SelectTrigger>
                <SelectContent>
                  {!live && state.suite ? (
                    <SelectItem value={state.suite.id}>
                      {state.suite.name ?? 'Selected spell suite'}
                    </SelectItem>
                  ) : null}
                  {suites?.map((suite) => (
                    <SelectItem key={suite.id} value={suite.id}>
                      {suite.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                variant="outline"
                size="sm"
                disabled={!state.suite}
                aria-label={`Clear ${label} spell suite`}
                onClick={() => onSetSuite(profile.id, undefined)}
              >
                Clear
              </Button>
            </>
          )
        const abilityControl = (!exact || exact.control === 'ability') && hasAbilityChoice && (
          <ChoiceDropdown
            label={label + ' spellcasting ability'}
            placeholder="Choose ability"
            selected={
              profile.castingAbility
                ? { value: profile.castingAbility, label: abilityName(profile.castingAbility) }
                : undefined
            }
            options={
              live
                ? (profile.castingAbilityOptions ?? []).map((value) => ({
                    value,
                    label: abilityName(value),
                  }))
                : []
            }
            clearable={isWorkbench}
            onChange={(value) => onSetAbility?.(profile.id, value)}
          />
        )
        const choiceRows = profile.choices?.map((choice, index) => {
          if (exact && exact.choiceId !== choice.id) return null
          const title = choice.isCantrip ? 'Cantrips' : 'Spells'
          const repeated = profile.choices?.some(
            (other) => other.id !== choice.id && !!other.isCantrip === !!choice.isCantrip,
          )
          const choiceTitle = repeated ? `${title} · Choice ${index + 1}` : title
          const action = choice.selected.length ? 'Change' : 'Choose'
          const controls = (
            <>
              <Button
                variant="outline"
                size="sm"
                disabled={!live}
                aria-label={`${action} ${label} spell choice ${index + 1}`}
                onClick={() => onEditChoice(profile.id, choice.id)}
              >
                {action}
              </Button>
              {!isWorkbench && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!choice.selected.length}
                  aria-label={`Clear ${label} spell choice ${index + 1}`}
                  onClick={() => onClearChoice(profile.id, choice.id, [])}
                >
                  Clear
                </Button>
              )}
            </>
          )
          const tags = choice.selected.map((reference) => {
            const { name, source } = parseSpellReference(reference)
            const spell = spellIndex && resolveSpellReference(reference, spellIndex)
            return (
              <CreatorChoicePill
                key={reference}
                action={
                  showDetails && spell
                    ? {
                        label: 'View ' + name + ' details',
                        onClick: () => showDetails({ ...spell, entries: spell.entries ?? [] }),
                      }
                    : undefined
                }
                description={source ? `Source ${source}` : undefined}
                remove={
                  hideSpellTagRemoval
                    ? undefined
                    : {
                        label: `Remove ${name} from ${label} ${choiceTitle.toLowerCase()}`,
                        onClick: () =>
                          onClearChoice(
                            profile.id,
                            choice.id,
                            choice.selected.filter((pick) => pick !== reference),
                          ),
                      }
                }
              >
                {name}
              </CreatorChoicePill>
            )
          })
          if (isWorkbench)
            return (
              <RaceChoiceRow
                key={choice.id}
                title={rowTitle(choiceTitle)}
                complete={choice.selected.length >= choice.count}
              >
                {tags}
                {controls}
              </RaceChoiceRow>
            )
          return (
            <div
              key={choice.id}
              className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3"
            >
              <div className="min-w-0 flex-1">
                <p className="text-sm">
                  Choice {index + 1} · {choice.selected.length}/{choice.count} {title.toLowerCase()}
                </p>
                <div className="mt-1 flex flex-wrap gap-1.5">{tags}</div>
              </div>
              {controls}
            </div>
          )
        })
        const unavailable = !live && (
          <p className="mt-2 text-xs text-muted-foreground">
            Restore the race and lineage sources to select new spells. Existing choices can still be
            cleared.
          </p>
        )
        if (isWorkbench)
          return (
            <section key={profile.id} aria-label={`${label} spell setup`}>
              {suiteControls && (
                <RaceChoiceRow title={rowTitle('Spell suite')} complete={!!state.suite}>
                  {suiteControls}
                </RaceChoiceRow>
              )}
              {abilityControl && (
                <RaceChoiceRow
                  title={rowTitle('Spellcasting Ability')}
                  ref={focusedRacialAbilityId === profile.id ? abilityFocus.ref : undefined}
                  highlighted={focusedRacialAbilityId === profile.id && abilityFocus.highlighted}
                  complete={profile.castingAbilityOptions?.includes(profile.castingAbility ?? '')}
                >
                  {abilityControl}
                </RaceChoiceRow>
              )}
              {unavailable}
              {choiceRows}
            </section>
          )
        return (
          <section
            key={profile.id}
            aria-label={`${label} spell setup`}
            className="rounded-lg border border-border p-3"
          >
            <h3 className="mb-2 font-semibold text-sm">{label} spells</h3>
            {suiteControls && <div className="flex items-center gap-2">{suiteControls}</div>}
            {abilityControl}
            {unavailable}
            {choiceRows}
          </section>
        )
      })}
    </div>
  )
}
