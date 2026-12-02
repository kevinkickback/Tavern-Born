import { useMemo, useState } from 'react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { SourceBook } from '@/types/5etools'

const ALL_SOURCES = 'all'

export function getWorkspaceSourceCode(source: string) {
  return source.trim().toUpperCase()
}

export function useWorkspaceSourceFilter(
  availableCodes: ReadonlySet<string>,
  sources: readonly SourceBook[],
) {
  const [source, setSource] = useState<string>(ALL_SOURCES)
  const options = useMemo(() => {
    const names = new Map(
      sources.map(({ abbreviation, name }) => [getWorkspaceSourceCode(abbreviation), name]),
    )
    return [...availableCodes]
      .filter(Boolean)
      .map((code) => ({ code, name: names.get(code) ?? code }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code))
  }, [availableCodes, sources])
  const value = availableCodes.has(source) ? source : ALL_SOURCES
  if (source !== value) setSource(value)
  return { value, setSource, options, activeSource: value === ALL_SOURCES ? undefined : value }
}

export function WorkspaceSourceFilter({
  label,
  value,
  setSource,
  options,
}: Pick<ReturnType<typeof useWorkspaceSourceFilter>, 'value' | 'setSource' | 'options'> & {
  label: string
}) {
  return (
    <Select value={value} onValueChange={setSource}>
      <SelectTrigger aria-label={label} size="sm" className="w-32 shrink-0 px-2 text-xs">
        <SelectValue>
          <span className="truncate">{value === ALL_SOURCES ? 'All sources' : value}</span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent align="end" className="max-w-xs">
        <SelectItem value={ALL_SOURCES}>All sources</SelectItem>
        {options.map(({ code, name }) => (
          <SelectItem key={code} value={code}>
            <span className="whitespace-normal">{name === code ? code : `${name} (${code})`}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
