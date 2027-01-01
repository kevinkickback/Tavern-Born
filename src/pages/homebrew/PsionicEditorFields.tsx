import { GameContent } from '@/components/editor/GameContent'
import {
  GenericRulesPreviewContent,
  rulesPreviewProseClass,
} from '@/components/editor/GenericRulesPreviewContent'
import { rulesPreviewCardClass } from '@/components/editor/RulesPreviewShell'
import { useRecursiveLookup } from '@/hooks/data/useRecursiveLookup'
import { hasHomebrewPreviewShape } from '@/lib/5etools/homebrewPack'
import { parsePsionics } from '@/lib/5etools/parsers/psionics'
import { getPsionicEntries } from '@/lib/5etools/psionicEntries'
import { formatSourcePage } from '@/lib/5etools/sourceCitation'
import { FieldGroup, RulesText, str, TextField } from './EditorFields'

type Row = Record<string, unknown>

export function PsionicEditorFields({
  row,
  edition,
  locked,
  patch,
}: {
  row: Row
  edition: '2014' | '2024'
  locked: boolean
  patch: (patch: Row) => void
}) {
  return (
    <div className="space-y-4">
      <TextField
        label="Name"
        value={str(row.name)}
        disabled={locked}
        required
        onChange={(name) => patch({ name })}
      />
      <p className="text-sm text-muted-foreground">
        Ordinary talents are available in Mystic talent choices when their content pack is enabled.
        Their written effects and use remain manual.
      </p>
      {(row.type !== 'T' ||
        row.order !== undefined ||
        row.focus !== undefined ||
        row.modes !== undefined) && (
        <p className="rounded-md border border-warning/35 bg-warning/10 p-2 text-sm">
          This power uses rules beyond ordinary talent support. Its full declaration is preserved in
          JSON.
        </p>
      )}
      <FieldGroup label="Talent rules">
        <RulesText row={row} patch={patch} edition={edition} />
      </FieldGroup>
    </div>
  )
}

export function DraftPsionicPreview({ row }: { row: Row }) {
  const lookup = useRecursiveLookup()
  const name = str(row.name) || 'Untitled psionic entry'
  const candidate = { ...row, name }
  const entries = hasHomebrewPreviewShape('psionic', candidate)
    ? getPsionicEntries(parsePsionics({ psionic: [candidate] })[0])
    : Array.isArray(row.entries)
      ? row.entries
      : []
  return (
    <article className={rulesPreviewCardClass}>
      <GenericRulesPreviewContent
        title={name}
        subtitle={[
          row.type === 'T' ? 'Psionic talent' : 'Psionic entry',
          str(row.source),
          formatSourcePage(row.page),
        ]
          .filter(Boolean)
          .join(' • ')}
        scrollable={false}
      >
        <GameContent entry={entries} recursiveLookup={lookup} className={rulesPreviewProseClass} />
      </GenericRulesPreviewContent>
    </article>
  )
}
