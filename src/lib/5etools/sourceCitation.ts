import type { SourcePage } from '@/types/5etools'

/** Native util.page, bounded like rules prose; empty/control text stays reference-only. */
export function isSourcePage(value: unknown): value is SourcePage {
  return typeof value === 'number'
    ? Number.isSafeInteger(value) && value >= 0
    : typeof value === 'string' &&
        value.length <= 8192 &&
        value.trim().length > 0 &&
        !/^\d+$/.test(value) &&
        !/\p{Cc}/u.test(value)
}

/** Text citations are sections, dates or ranges, not necessarily page numbers. */
export function formatSourcePage(value: unknown): string {
  return isSourcePage(value) ? (typeof value === 'number' ? `p. ${value}` : value) : ''
}
