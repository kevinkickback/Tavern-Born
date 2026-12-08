import { getBundledFileUrl } from '@/lib/assetUrls'
import type { getCharacterCompanionRoster } from '@/lib/character/companionDetails'
import { getCompanionPreset } from '@/lib/character/companionPresets'
import {
  COMPANION_COVER_IMAGE_PREFIX,
  type CompanionCover,
  type CompanionCoverId,
} from '@/lib/schema/companionCoverIds'
import type { CompanionPresetId } from '@/lib/schema/companionPresetIds'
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
  if (companion.kind === 'manual') {
    return getManualCompanionCover(
      companion.custom.companionType ?? 'custom',
      companion.custom.preset,
    )
  }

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

export function getManualCompanionCover(type: ManualCompanionType, preset?: CompanionPresetId) {
  return preset ? getCompanionPreset(preset).cover : manualCovers[type]
}

export function getCompanionCoverUrl(cover: CompanionCover) {
  if (cover.startsWith(COMPANION_COVER_IMAGE_PREFIX)) return cover
  return getBundledFileUrl(`assets/images/companions/${cover}.webp`)
}

export function getCompanionCoverLabel(cover: CompanionCover) {
  return cover.startsWith(COMPANION_COVER_IMAGE_PREFIX)
    ? 'Uploaded image'
    : COMPANION_COVER_LABELS[cover as CompanionCoverId]
}

export function showAutomaticCoverOnError(image: HTMLImageElement, automatic: CompanionCoverId) {
  if (image.getAttribute('src')?.startsWith(COMPANION_COVER_IMAGE_PREFIX)) {
    image.src = getCompanionCoverUrl(automatic)
  }
}
