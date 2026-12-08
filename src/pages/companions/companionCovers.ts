import { getBundledFileUrl } from '@/lib/assetUrls'
import type { getCharacterCompanionRoster } from '@/lib/character/companionDetails'
import type { CompanionCoverId } from '@/lib/schema/companionCoverIds'
import type { ManualCompanionType } from '@/lib/schema/customCompanionSchema'

export type RosterCompanion = ReturnType<typeof getCharacterCompanionRoster>['managed'][number]

export const COMPANION_COVER_LABELS: Record<CompanionCoverId, string> = {
  horse: 'Horse',
  familiar: 'Magical owl',
  dog: 'Dog',
  human: 'Traveler',
  land: 'Primal wolf',
  air: 'Primal hawk',
  sea: 'Primal otter',
  drake: 'Drake',
  defender: 'Steel defender',
  trail: 'Forest trail',
}

const manualCovers: Record<ManualCompanionType, CompanionCoverId> = {
  mount: 'horse',
  familiar: 'familiar',
  pet: 'dog',
  sidekick: 'human',
  hireling: 'human',
  follower: 'human',
  custom: 'trail',
}

const primalCovers = new Map<string, CompanionCoverId>([
  ['Beast of the Land', 'land'],
  ['Beast of the Sky', 'air'],
  ['Beast of the Sea', 'sea'],
])

export function getDefaultCompanionCover(companion: RosterCompanion): CompanionCoverId {
  if (companion.kind === 'manual') return manualCovers[companion.custom.companionType ?? 'custom']

  const { baseName, source } = companion
  if (companion.kind === 'feature') {
    if (baseName === 'Drake Companion' && source === 'FTD') return 'drake'
    if (baseName === 'Steel Defender' && source === 'TCE') return 'defender'
  }
  if (
    companion.kind === 'choice' &&
    companion.beastMaster &&
    (source === 'TCE' || source === 'XPHB')
  ) {
    const primalCover = primalCovers.get(baseName)
    if (primalCover) return primalCover
  }

  // Classic Beast Masters can choose many species. Reuse recognizably related art when available.
  if (/\b(?:horse|pony)\b/i.test(baseName)) return 'horse'
  if (/\b(?:dog|mastiff)\b/i.test(baseName)) return 'dog'
  if (/\bwolf\b/i.test(baseName)) return 'land'
  if (/\b(?:hawk|eagle|falcon)\b/i.test(baseName)) return 'air'
  if (/\bowl\b/i.test(baseName)) return 'familiar'
  if (/\botter\b/i.test(baseName)) return 'sea'
  return 'trail'
}

export function getCompanionCoverUrl(cover: CompanionCoverId) {
  return getBundledFileUrl(`assets/images/companions/${cover}.webp`)
}
