import { useState } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { getPlaytestPrerequisites } from '@/lib/playtestSources'
import type { SourceBook } from '@/types/5etools'

interface SourceReview {
  source: SourceBook
  names: string[]
  mode: 'enable' | 'disable' | 'missing'
  apply?: () => void
  keep?: () => void
}

export function usePlaytestSourceReview() {
  const [review, setReview] = useState<SourceReview>()

  function request(
    source: SourceBook,
    available: readonly SourceBook[],
    enabled: readonly string[],
    explicit: readonly string[],
    apply: (next: string[], approvals: string[]) => void,
  ) {
    const id = source.abbreviation
    const bookName = (key: string) =>
      available.find(({ abbreviation }) => abbreviation === key)?.name ?? key
    if (enabled.includes(id)) {
      const approvals = explicit.filter((source) => source !== id)
      const stillNeeded = new Set(
        approvals.flatMap((source) => [source, ...getPlaytestPrerequisites(source)]),
      )
      const priorDependencies = new Set(
        explicit.flatMap((source) => [...getPlaytestPrerequisites(source)]),
      )
      const dependent = available.filter(
        ({ abbreviation }) =>
          enabled.includes(abbreviation) && getPlaytestPrerequisites(abbreviation).includes(id),
      )
      setReview({
        source,
        names: dependent.map(({ name }) => name),
        mode: 'disable',
        ...(!explicit.includes(id) && {
          keep: () => apply([...enabled], [...explicit, id]),
        }),
        apply: () =>
          apply(
            enabled.filter(
              (source) =>
                source !== id && (!priorDependencies.has(source) || stillNeeded.has(source)),
            ),
            approvals,
          ),
      })
      return
    }
    const prerequisites = getPlaytestPrerequisites(id)
    const missing = prerequisites.filter(
      (key) =>
        !available.some((book) => book.abbreviation === key && book.hasCharacterOptions !== false),
    )
    if (missing.length) {
      setReview({ source, names: missing.map(bookName), mode: 'missing' })
      return
    }
    const required = prerequisites.filter((key) => !enabled.includes(key))
    const approvals = [...new Set([...explicit, id])]
    if (!required.length) {
      apply([...enabled, id], approvals)
      return
    }
    setReview({
      source,
      names: required.map(bookName),
      mode: 'enable',
      apply: () => apply([...enabled, ...required, id], approvals),
    })
  }

  const dialog = (
    <AlertDialog
      open={!!review}
      onOpenChange={(open) => {
        if (!open) setReview(undefined)
      }}
    >
      {review && (
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {review.keep
                ? 'Playtest Source in Use'
                : review.mode === 'disable'
                  ? 'Disable Playtest Source'
                  : review.mode === 'missing'
                    ? 'Missing Playtest Prerequisites'
                    : 'Enable Playtest Prerequisites'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {review.mode === 'disable'
                ? review.keep
                  ? `${review.source.name} is enabled as a prerequisite. You can keep it enabled independently or disable it.`
                  : `Disabling ${review.source.name} may suspend character options. Saved choices are kept.`
                : `${review.source.name} requires these sources.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {review.names.length > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {review.names.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>{review.apply ? 'Cancel' : 'Close'}</AlertDialogCancel>
            {review.keep && (
              <AlertDialogAction onClick={review.keep}>Keep Enabled</AlertDialogAction>
            )}
            {review.apply && (
              <AlertDialogAction onClick={review.apply}>
                {review.mode === 'disable' ? 'Disable Source' : 'Enable Sources'}
              </AlertDialogAction>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      )}
    </AlertDialog>
  )
  return { request, dialog }
}
