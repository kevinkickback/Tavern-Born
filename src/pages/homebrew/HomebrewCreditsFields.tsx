import type { HomebrewSourceCredits } from '@/lib/homebrew/sourceCredits'
import { FieldGroup, LinesField, str, TextField } from './EditorFields'

export function HomebrewCreditsFields({
  source,
  credits,
  disabled,
  onChange,
}: {
  source: Record<string, unknown> | undefined
  credits: HomebrewSourceCredits
  disabled: boolean
  onChange: (credits: HomebrewSourceCredits) => void
}) {
  if (!source) return null
  const names = (value: unknown) =>
    Array.isArray(value) ? value.filter((name): name is string => typeof name === 'string') : []
  return (
    <FieldGroup label="Authors and credits" defaultOpen={false}>
      <p className="text-sm text-muted-foreground">
        Shared by every entry from {String(source.full ?? source.json)}. Saving changes updates this
        source’s credits.
      </p>
      <fieldset disabled={disabled} className="space-y-3">
        <LinesField
          label="Authors"
          values={names(credits.authors)}
          hint="One author per line."
          onChange={(authors) =>
            onChange({ ...credits, authors: authors.length ? authors : undefined })
          }
        />
        <LinesField
          label="Converted by"
          values={names(credits.convertedBy)}
          hint="One conversion contributor per line."
          onChange={(convertedBy) =>
            onChange({ ...credits, convertedBy: convertedBy.length ? convertedBy : undefined })
          }
        />
        <div className="grid gap-3 @min-[24rem]:grid-cols-2">
          <TextField
            label="Release date"
            value={str(credits.dateReleased)}
            placeholder="YYYY-MM-DD"
            onChange={(dateReleased) =>
              onChange({ ...credits, dateReleased: dateReleased || undefined })
            }
          />
          <TextField
            label="Source URL"
            value={str(credits.url)}
            onChange={(url) => onChange({ ...credits, url: url || undefined })}
          />
        </div>
      </fieldset>
    </FieldGroup>
  )
}
