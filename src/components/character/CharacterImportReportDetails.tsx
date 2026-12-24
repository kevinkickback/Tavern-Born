import { CheckCircle, UserCircle, WarningCircle } from '@phosphor-icons/react'
import type { CharacterImportReport } from '@/lib/character/characterImportReport'

export function CharacterImportReportDetails({ report }: { report: CharacterImportReport }) {
  return (
    <div className="space-y-4 text-sm break-words">
      {report.imported.length > 0 && (
        <section>
          <h3 className="mb-1 flex items-center gap-1.5 font-semibold">
            <CheckCircle className="size-4 text-success" weight="fill" aria-hidden="true" />
            Imported
          </h3>
          <ul className="space-y-1">
            {report.imported.map((entry, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: Finalized report rows are static and may have identical text.
              <li key={index} className="flex items-start gap-2">
                <UserCircle className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
                <span className="min-w-0">
                  <bdi>{entry.name}</bdi>
                  {entry.renamed && ' (renamed to avoid a name collision)'}
                  {entry.idChanged && ' · assigned a new ID'}
                  {entry.homebrew && (
                    <span className="block text-muted-foreground">{entry.homebrew}</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {report.failures.length > 0 && (
        <section>
          <h3 className="mb-1 flex items-center gap-1.5 font-semibold">
            <WarningCircle className="size-4 text-warning" weight="fill" aria-hidden="true" />
            Could not import
          </h3>
          <ul className="space-y-1">
            {report.failures.map((entry, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: Finalized report rows are static and may have identical text.
              <li key={index}>
                <bdi>{entry.label}</bdi>: <bdi>{entry.reason}</bdi>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
