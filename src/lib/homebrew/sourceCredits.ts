import { z } from 'zod'
import { asObject } from '@/lib/5etools/parsers/shared'

const creditName = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[^|\s](?:[^|\r\n]*[^|\s])?$/)
export const homebrewSourceCreditSchema = z.strictObject({
  authors: z.array(creditName).max(32).optional(),
  convertedBy: z.array(creditName).max(32).optional(),
  dateReleased: z.iso.date().optional(),
  url: z.string().min(3).max(2048).optional(),
})
export type HomebrewSourceCredits = z.infer<typeof homebrewSourceCreditSchema>
const fields = Object.keys(homebrewSourceCreditSchema.shape) as (keyof HomebrewSourceCredits)[]
type Row = Record<string, unknown>
const sourceId = (row: Row) => row.source ?? asObject(row.inherits).source
export function getHomebrewEntrySource(document: Row, row: Row): Row | undefined {
  const sources = asObject(document._meta).sources
  if (!Array.isArray(sources)) return undefined
  const matches = sources.map(asObject).filter((source) => source.json === sourceId(row))
  return matches.length === 1 ? matches[0] : undefined
}
export function getHomebrewSourceCredits(document: Row, row: Row): HomebrewSourceCredits {
  const source = getHomebrewEntrySource(document, row) ?? {}
  return Object.fromEntries(
    fields.filter((key) => source[key] !== undefined).map((key) => [key, source[key]]),
  ) as HomebrewSourceCredits
}
export function withHomebrewSourceCredits(
  document: Row,
  row: Row,
  credits: HomebrewSourceCredits,
): Row {
  const source = getHomebrewEntrySource(document, row)
  if (!source)
    throw new Error('This entry needs one exact source before its credits can be edited.')
  const parsed = credits
  const next = { ...source }
  for (const key of fields) {
    if (parsed[key] === undefined) delete next[key]
    else next[key] = parsed[key]
  }
  const meta = asObject(document._meta)
  return {
    ...document,
    _meta: {
      ...meta,
      sources: (meta.sources as unknown[]).map((value) =>
        asObject(value).json === source.json ? next : value,
      ),
    },
  }
}
export function homebrewSourceCreditsChanged(before: Row, after: Row, row: Row) {
  return (
    JSON.stringify(getHomebrewSourceCredits(before, row)) !==
    JSON.stringify(getHomebrewSourceCredits(after, row))
  )
}
/** Used to keep all identity, edition and unrelated source metadata immutable in scoped JSON. */
export function withoutHomebrewSourceCredits(document: Row, row: Row) {
  const source = getHomebrewEntrySource(document, row)
  if (!source) return document._meta
  const next = { ...source }
  for (const key of fields) delete next[key]
  const meta = asObject(document._meta)
  return {
    ...meta,
    sources: (meta.sources as unknown[]).map((value) =>
      asObject(value).json === source.json ? next : value,
    ),
  }
}

export function isHomebrewCreditsOnlyChange(before: Row, after: Row, row: Row) {
  return (
    homebrewSourceCreditsChanged(before, after, row) &&
    JSON.stringify({ ...before, _meta: withoutHomebrewSourceCredits(before, row) }) ===
      JSON.stringify({ ...after, _meta: withoutHomebrewSourceCredits(after, row) })
  )
}
