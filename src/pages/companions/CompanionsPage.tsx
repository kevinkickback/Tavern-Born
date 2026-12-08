import { ArrowLeft, PawPrint } from '@phosphor-icons/react'
import { type FormEvent, type Ref, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { GameContent } from '@/components/editor/GameContent'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { WorkspaceBody, WorkspacePage } from '@/components/workspace'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useRecursiveLookup } from '@/hooks/data/useRecursiveLookup'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { getProficiencyBonus } from '@/lib/calculations/gameRules'
import { hasCurrentCharacterSourceContext } from '@/lib/character/characterSourceContext'
import { getCompanionRows, updateCompanionDetails } from '@/lib/character/companionDetails'
import { getCompanionStats } from '@/lib/character/companionStats'
import { getTotalCharacterLevel } from '@/lib/characterUtils'
import { COMPANIONS_PATH, companionDetailsPath } from '@/lib/navigation/companionNavigation'
import { withStableContentKeys } from '@/lib/renderer/stableContentKeys'
import {
  COMPANION_NAME_MAX_LENGTH,
  COMPANION_NOTES_MAX_LENGTH,
} from '@/lib/schema/companionTextLimits'
import { cn } from '@/lib/utils'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { GameData } from '@/types/5etools'
import type { Character } from '@/types/character'

type CompanionRow = ReturnType<typeof getCompanionRows>[number]

const attackLabels: Record<string, string> = {
  mw: 'Melee Weapon Attack',
  rw: 'Ranged Weapon Attack',
  ms: 'Melee Spell Attack',
  rs: 'Ranged Spell Attack',
  m: 'Melee Attack Roll',
  r: 'Ranged Attack Roll',
}

function companionRuleEntry(entry: unknown, spellAttackBonus: number | null | undefined): unknown {
  if (typeof entry === 'string') {
    const spellAttack =
      spellAttackBonus == null
        ? 'your spell attack modifier'
        : `${spellAttackBonus >= 0 ? '+' : ''}${spellAttackBonus}`
    return entry
      .replace(
        /\{@(?:atk|atkr) (mw|rw|ms|rs|m|r)\}/gu,
        (_, mode: string) => `{@atk ${attackLabels[mode]}:}`,
      )
      .replace(/\{@hitYourSpellAttack(?: [^}]+)?\}/gu, spellAttack)
  }
  if (Array.isArray(entry)) return entry.map((row) => companionRuleEntry(row, spellAttackBonus))
  if (!entry || typeof entry !== 'object') return entry
  return Object.fromEntries(
    Object.entries(entry).map(([key, value]) => [key, companionRuleEntry(value, spellAttackBonus)]),
  )
}

function EditCompanion({
  character,
  companion,
  calculation,
}: {
  character: Character
  companion: CompanionRow
  calculation: CharacterCalculationContext
}) {
  const sourceData = useGameDataStore((state) => state.gameData)
  const editSession = useCharacterStore((state) => state.editSession)
  const title = useRef<HTMLHeadingElement>(null)
  const id = useId()
  const [draft, setDraft] = useState<{
    session: symbol
    sourceData: GameData | null
    character: Character
    name: string
    notes: string
  }>()

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft) return
    const state = useCharacterStore.getState()
    const current = state.activeCharacter
    const catalogs = calculation.lookups.primary.classChoiceFeatureCatalogs
    const previous = draft.character.companionDetails?.[companion.id]
    const latest = current?.companionDetails?.[companion.id]
    if (
      !current ||
      state.editSession !== draft.session ||
      !hasCurrentCharacterSourceContext(
        current,
        draft.character,
        useGameDataStore.getState().gameData,
        draft.sourceData,
      ) ||
      previous?.name !== latest?.name ||
      previous?.notes !== latest?.notes ||
      !getCompanionRows(
        current,
        catalogs?.classes ?? calculation.classChoices.classes,
        catalogs,
      ).some((row) => row.id === companion.id && row.beastMaster && row.creature)
    ) {
      toast.error('The companion changed. Open Edit again to use the current choice.')
      setDraft(undefined)
      return
    }

    const { name, notes } = draft
    if ((latest?.name ?? '') !== name.trim() || (latest?.notes ?? '') !== notes.trim()) {
      state.updateCharacter(current.id, {
        companionDetails: updateCompanionDetails(current.companionDetails, companion.id, {
          name,
          notes,
        }),
      })
    }
    setDraft(undefined)
  }

  return (
    <Dialog
      open={!!draft}
      onOpenChange={(open) =>
        setDraft(
          open
            ? {
                session: editSession,
                sourceData,
                character,
                name: companion.details?.name ?? '',
                notes: companion.notes ?? '',
              }
            : undefined,
        )
      }
    >
      <DialogTrigger asChild>
        <Button variant="outline">Edit</Button>
      </DialogTrigger>
      {draft && (
        <DialogContent
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            title.current?.focus()
          }}
        >
          <DialogHeader>
            <DialogTitle ref={title} tabIndex={-1}>
              Edit companion
            </DialogTitle>
            <DialogDescription>
              Leave the name blank to use {companion.baseName}. Apply your edits, then save the
              character.
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-4" onSubmit={apply}>
            <div className="space-y-2">
              <Label htmlFor={`${id}-name`}>Name</Label>
              <Input
                id={`${id}-name`}
                maxLength={COMPANION_NAME_MAX_LENGTH}
                placeholder={companion.baseName}
                value={draft.name}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${id}-notes`}>Notes</Label>
              <Textarea
                id={`${id}-notes`}
                className="min-h-28 resize-y"
                maxLength={COMPANION_NOTES_MAX_LENGTH}
                value={draft.notes}
                onChange={(event) => setDraft({ ...draft, notes: event.target.value })}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDraft(undefined)}>
                Cancel
              </Button>
              <Button type="submit">Apply changes</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      )}
    </Dialog>
  )
}

function CompanionDetail({
  character,
  companion,
  calculation,
  headingRef,
}: {
  character: Character
  companion: CompanionRow
  calculation: CharacterCalculationContext
  headingRef: Ref<HTMLHeadingElement>
}) {
  const recursiveLookup = useRecursiveLookup()
  const { armorClass, maxHp, hitDice, summary, stat, spellAttackBonus } = getCompanionStats(
    companion,
    {
      classProgression: character.classProgression,
      proficiencyBonus: getProficiencyBonus(getTotalCharacterLevel(character) || 1),
      abilityModifiers: calculation.abilityScores.modifiers,
      spellcastingDetails: calculation.classCasting.details,
    },
  )
  const facts = [
    ['Armor class', armorClass || summary?.armorClass],
    ['Max HP', maxHp || summary?.hitPoints],
    ['Movement', summary?.speed],
    ['Hit Dice', hitDice],
  ]
  const formName = companion.creature?.name
  return (
    <article className="min-w-0 space-y-5 rounded-xl border border-border bg-workspace-detail p-4 sm:p-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="wrap-anywhere font-display text-2xl font-semibold"
          >
            {companion.name}
          </h2>
          <p className="wrap-anywhere text-muted-foreground">
            {[
              companion.baseName,
              formName === companion.baseName ? undefined : formName,
              'Beast Master',
              companion.source,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        {companion.creature && (
          <EditCompanion character={character} companion={companion} calculation={calculation} />
        )}
      </header>
      {stat ? (
        <>
          <dl className="grid grid-cols-2 gap-4 border-y border-border py-3 @2xl:grid-cols-4">
            {facts.map(([label, value]) => (
              <div key={label} className="space-y-1">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="wrap-anywhere font-medium">{value || '—'}</dd>
              </div>
            ))}
          </dl>
          {stat.sections.map((section) => (
            <section key={section.id} className="space-y-1.5">
              <h3 className="font-display text-lg font-semibold">{section.title}</h3>
              {withStableContentKeys([...section.intro, ...section.entries], section.id).map(
                ({ entry, key }) => (
                  <GameContent
                    key={key}
                    entry={companionRuleEntry(entry, spellAttackBonus)}
                    recursiveLookup={recursiveLookup}
                  />
                ),
              )}
            </section>
          ))}
        </>
      ) : (
        <p className="text-muted-foreground">
          The exact companion rules are unavailable. Restore their source to view stats or edit this
          companion.
        </p>
      )}
      {companion.notes && (
        <section className="space-y-1.5 border-t border-border pt-3">
          <h3 className="font-display text-lg font-semibold">Notes</h3>
          <p className="wrap-anywhere whitespace-pre-wrap">{companion.notes}</p>
        </section>
      )}
    </article>
  )
}

export function CompanionsPage() {
  const character = useCharacterStore((state) => state.activeCharacter)
  const calculation = useCharacterCalculationContext(character)
  const [search] = useSearchParams()
  const heading = useRef<HTMLHeadingElement>(null)
  const roster = useRef<HTMLElement>(null)
  const previousRequest = useRef<string | undefined>(undefined)
  const rows = useMemo(() => {
    if (!character || !calculation) return []
    const catalogs = calculation.lookups.primary.classChoiceFeatureCatalogs
    return getCompanionRows(
      character,
      catalogs?.classes ?? calculation.classChoices.classes,
      catalogs,
      { includeUnavailableAdoptions: true },
    ).filter((row) => row.beastMaster)
  }, [character, calculation])
  const requested =
    search.get('character') === character?.id
      ? rows.find((row) => row.id === search.get('companion'))
      : undefined
  const requestId = requested?.id
  useLayoutEffect(() => {
    const previous = previousRequest.current
    previousRequest.current = requestId
    if (requestId) {
      heading.current?.focus()
    } else if (previous) {
      const links = [...(roster.current?.querySelectorAll('a') ?? [])]
      const returnTo = links.find((link) => link.dataset.companion === previous) ?? links[0]
      returnTo?.focus()
    }
  }, [requestId])
  if (!character || !calculation) return null

  const companion = requested ?? rows[0]
  return (
    <WorkspacePage>
      <WorkspaceBody className="bg-workspace-pane p-4">
        <div className="@container mx-auto w-full max-w-7xl">
          <h1 className="mb-4 font-display text-2xl font-semibold">Companions</h1>
          {companion ? (
            <div className="grid gap-4 @xl:grid-cols-[minmax(10rem,13rem)_minmax(0,1fr)]">
              <nav
                ref={roster}
                aria-label="Companion roster"
                className={cn(requested && 'hidden @xl:block')}
              >
                <ul className="space-y-2">
                  {rows.map((row) => (
                    <li key={row.id}>
                      <Link
                        to={companionDetailsPath(character.id, row.id)}
                        data-companion={row.id}
                        aria-current={row.id === companion.id ? 'true' : undefined}
                        className={cn(
                          'block space-y-1 rounded-lg border p-3 outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          row.id === companion.id
                            ? 'border-primary/40 bg-primary/10'
                            : 'border-border bg-workspace-detail hover:bg-muted',
                        )}
                      >
                        <span className="block wrap-anywhere font-medium">{row.name}</span>
                        <span className="block wrap-anywhere text-xs text-muted-foreground">
                          {row.creature
                            ? [...new Set([row.baseName, row.creature.name])].join(' · ')
                            : 'Source unavailable'}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
              <div className={cn('min-w-0', !requested && 'hidden @xl:block')}>
                <Button asChild variant="ghost" className="mb-3 @xl:hidden">
                  <Link to={COMPANIONS_PATH}>
                    <ArrowLeft aria-hidden />
                    Back to companions
                  </Link>
                </Button>
                <CompanionDetail
                  key={JSON.stringify([character.id, companion.id])}
                  character={character}
                  companion={companion}
                  calculation={calculation}
                  headingRef={heading}
                />
              </div>
            </div>
          ) : (
            <div className="space-y-3 border-t border-border py-5">
              <PawPrint className="size-6 text-muted-foreground" aria-hidden />
              <h2 className="font-display text-xl font-semibold">No companions yet</h2>
              <p className="text-muted-foreground">
                Your Beast Master companion appears here after you choose it in your class setup.
              </p>
              <Button asChild variant="outline">
                <Link to="/build/class">Open class setup</Link>
              </Button>
            </div>
          )}
        </div>
      </WorkspaceBody>
    </WorkspacePage>
  )
}
