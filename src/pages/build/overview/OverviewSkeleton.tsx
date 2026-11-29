import './overview-skeleton.css'

function OverviewSummaryPlaceholder({ hasPortrait }: { hasPortrait: boolean }) {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-workspace-detail">
      <div className="overview-skeleton-banner relative space-y-3 border-b border-border p-4">
        <div className="flex items-center gap-3">
          {hasPortrait && (
            <div className="overview-skeleton-portrait aspect-[5/4] w-20 shrink-0 rounded-lg bg-muted" />
          )}
          <div className="min-w-0 flex-1 space-y-2.5">
            <div className="h-6 w-48 max-w-full rounded bg-muted" />
            <div className="h-2.5 w-32 max-w-full rounded-full bg-muted" />
            <div className="h-2.5 w-40 max-w-full rounded-full bg-muted" />
          </div>
        </div>
        <div className="overview-combat flex flex-wrap items-end gap-2 border-t border-border pt-3">
          {['armor', 'health', 'proficiency', 'initiative', 'perception'].map((stat) => (
            <div key={stat} className="grid justify-items-center gap-1">
              <div className="h-2 w-12 rounded-full bg-muted" />
              <div className="h-6 w-8 rounded bg-muted" />
            </div>
          ))}
        </div>
      </div>
      <div className="px-4 py-3">
        <div className="overview-ability-values grid grid-cols-3 gap-y-2 divide-x divide-border">
          {['str', 'dex', 'con', 'int', 'wis', 'cha'].map((ability) => (
            <div key={ability} className="grid justify-center gap-2 py-1">
              <div className="h-2 w-8 rounded-full bg-muted" />
              <div className="mx-auto h-5 w-6 rounded bg-muted" />
              <div className="mx-auto h-2 w-5 rounded-full bg-muted" />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

export function OverviewSectionsPlaceholder({
  fullPage = false,
  hasPortrait = false,
}: {
  fullPage?: boolean
  hasPortrait?: boolean
}) {
  return (
    <>
      <div aria-hidden="true" data-testid="overview-sections-placeholder" className="contents">
        {fullPage && <OverviewSummaryPlaceholder hasPortrait={hasPortrait} />}
        <div className="overview-panels overview-section-surface rounded-xl border border-border">
          <div>
            <div className="overview-attention-header px-3 py-2.5 text-base font-semibold">
              Needs attention
            </div>
            <div className="grid divide-y divide-border border-b border-border pt-1">
              {['w-2/3', 'w-1/2', 'w-3/5'].map((width) => (
                <div key={width} className="flex h-9 items-center gap-2.5 px-2">
                  <div className="size-3.5 shrink-0 rounded bg-muted" />
                  <div className={`h-2.5 max-w-64 rounded-full bg-muted ${width}`} />
                </div>
              ))}
            </div>
          </div>
          <div className="overview-adjustments">
            <div className="flex min-h-11 items-center pb-1 text-base font-semibold">
              Manual Adjustments
            </div>
            <div className="grid h-8 grid-cols-3 place-items-center border-b border-border">
              <div className="h-2.5 w-10 max-w-full rounded-full bg-muted" />
              <div className="h-2.5 w-16 max-w-full rounded-full bg-muted" />
              <div className="h-2.5 w-9 max-w-full rounded-full bg-muted" />
            </div>
            <div className="flex min-h-11 items-center gap-2.5 pt-2.5">
              <div className="size-8 shrink-0 rounded-md bg-muted" />
              <div className="h-2.5 w-24 max-w-full rounded-full bg-muted" />
            </div>
          </div>
        </div>
        <div className="overview-section-surface min-w-0 rounded-xl border border-border">
          <div className="text-base font-semibold">Character details</div>
          <div className="flex flex-wrap gap-x-6 gap-y-3 border-b border-border py-3.5">
            {['w-10', 'w-12', 'w-16', 'w-14', 'w-24', 'w-20', 'w-9', 'w-15'].map((width) => (
              <div key={width} className={`h-2.5 rounded-full bg-muted ${width}`} />
            ))}
          </div>
          <div className="overview-detail-content overview-skeleton-details grid content-start gap-5 py-4">
            <div className="space-y-3">
              <div className="h-2.5 w-28 rounded-full bg-muted" />
              <div className="h-2.5 w-32 rounded-full bg-muted" />
            </div>
            <div className="space-y-3">
              <div className="h-2.5 w-32 rounded-full bg-muted" />
              <div className="h-2.5 w-24 rounded-full bg-muted" />
            </div>
          </div>
        </div>
      </div>
      <span role="status" className="sr-only">
        {fullPage ? 'Loading character overview…' : 'Loading character details…'}
      </span>
    </>
  )
}
