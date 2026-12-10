import { getBundledFileUrl } from '@/lib/assetUrls'
import type { RosterCompanion } from '@/lib/character/companionDetails'
import { companionSpellBondKind } from '@/lib/character/companionSpellSheets'
import {
  COMPANION_COVER_IDS,
  COMPANION_COVER_IMAGE_PREFIX,
  COMPANION_PLACEHOLDER_COVER,
  type CompanionCover,
  type CompanionCoverAssignment,
  type CompanionCoverId,
} from '@/lib/schema/companionCoverIds'
import type { CompanionCreatureReference } from '@/lib/schema/customCompanionSchema'
import type { PortraitTransform } from '@/types/character'

export const COMPANION_COVER_LABELS: Record<CompanionCoverId, string> = {
  placeholder: 'Mystery companion',
  cat: 'Cat',
  'sphinx-of-wonder': 'Sphinx of wonder',
  dog: 'Dog',
  land: 'Primal wolf',
  'hound-of-ill-omen': 'Hound of ill omen',
  drake: 'Drake',
  pseudodragon: 'Pseudodragon',
  air: 'Primal hawk',
  familiar: 'Magical owl',
  raven: 'Raven',
  bat: 'Bat',
  horse: 'Horse',
  bear: 'Bear',
  boar: 'Boar',
  rat: 'Rat',
  weasel: 'Weasel',
  crab: 'Crab',
  frog: 'Frog',
  lizard: 'Lizard',
  snake: 'Venomous snake',
  spider: 'Spider',
  'slaad-tadpole': 'Slaad tadpole',
  sea: 'Primal otter',
  octopus: 'Octopus',
  piranha: 'Piranha',
  seahorse: 'Seahorse',
  human: 'Traveler',
  guard: 'Armored guard',
  defender: 'Steel defender',
  homunculus: 'Homunculus servant',
  'reanimated-companion': 'Reanimated companion',
  'dancing-item': 'Dancing item',
  sprite: 'Sprite',
  'wildfire-spirit': 'Wildfire spirit',
  imp: 'Imp',
  quasit: 'Quasit',
  'vestige-celestial': 'Celestial vestige',
  'vestige-fiend': 'Fiend vestige',
  'vestige-undead': 'Undead vestige',
  skeleton: 'Skeleton',
  zombie: 'Zombie',
  specter: 'Specter',
  trail: 'Travel camp',
}

export const DEFAULT_COMPANION_COVER_TRANSFORM: PortraitTransform = {
  zoom: 100,
  panX: 0,
  panY: 0,
  rotation: 0,
}

export function createCompanionCoverAssignment(
  cover: CompanionCover | undefined,
  transform: PortraitTransform,
): CompanionCoverAssignment | undefined {
  if (transform.zoom === 100 && transform.panX === 0 && transform.panY === 0) return cover
  return { ...(cover && { cover }), transform }
}

export function readCompanionCoverAssignment(assignment?: CompanionCoverAssignment) {
  return typeof assignment === 'object' ? assignment : { cover: assignment, transform: undefined }
}

const creatureCovers: Partial<Record<string, CompanionCoverId>> = {
  'beast-of-the-land': 'land',
  'beast-of-the-sea': 'sea',
  'beast-of-the-sky': 'air',
  'awakened-rat': 'rat',
  'bird-of-prey': 'air',
  'blood-hawk': 'air',
  'chimeric-cat': 'cat',
  'chimeric-rat': 'rat',
  'chimeric-weasel': 'weasel',
  courser: 'horse',
  crow: 'raven',
  frenzy: 'piranha',
  hawk: 'air',
  mastiff: 'dog',
  onyx: 'cat',
  otter: 'sea',
  owl: 'familiar',
  'poisonous-snake': 'snake',
  pony: 'horse',
  quipper: 'piranha',
  'riding-horse': 'horse',
  'sea-horse': 'seahorse',
  'sea-otter': 'sea',
  toad: 'frog',
  'venomous-snake': 'snake',
  'wild-dog': 'dog',
  wolf: 'land',
}

const grantedCovers: Partial<Record<string, CompanionCoverId>> = {
  'Dancing Item|TCE': 'dancing-item',
  'Drake Companion|FTD': 'drake',
  'Homunculus Servant|TCE': 'homunculus',
  'Hound of Ill Omen|XGE': 'hound-of-ill-omen',
  'Reanimated Companion|RHW': 'reanimated-companion',
  'Specter|MM': 'specter',
  'Steel Defender|EFA': 'defender',
  'Steel Defender|TCE': 'defender',
  'Wildfire Spirit|TCE': 'wildfire-spirit',
}

const vestigeCovers = new Map<string, CompanionCoverId>([
  ['celestial', 'vestige-celestial'],
  ['fiend', 'vestige-fiend'],
  ['undead', 'vestige-undead'],
])

const knownCovers = new Set<string>(COMPANION_COVER_IDS)

function getCreatureCover(name?: string): CompanionCoverId | undefined {
  if (!name) return undefined
  const key = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
  const cover = creatureCovers[key]
  if (typeof cover === 'string') return cover
  return knownCovers.has(key) ? (key as CompanionCoverId) : undefined
}

export function getDefaultSpellCover(
  spell?: CompanionCreatureReference,
  form?: CompanionCreatureReference,
) {
  const kind = spell && companionSpellBondKind(spell)
  if (kind === 'servant' || kind === 'homunculus') return 'homunculus'
  if (kind === 'familiar') {
    return getCreatureCover(form?.name) ?? COMPANION_PLACEHOLDER_COVER
  }
  return COMPANION_PLACEHOLDER_COVER
}

export function getDefaultCompanionCover(companion?: RosterCompanion): CompanionCoverId {
  if (!companion) return COMPANION_PLACEHOLDER_COVER
  if (companion.kind === 'manual') {
    return getDefaultSpellCover(companion.custom.spellSetup?.spell, companion.custom.bestiary)
  }

  const { baseName, source, creature } = companion
  const granted = grantedCovers[`${baseName}|${source}`]
  if (granted) return granted
  if (companion.featureName === 'Retainers' && source === 'PHB') return 'human'
  if (baseName === 'Vestige Companion' && source === 'AU') {
    const type = typeof creature?.type === 'string' ? creature.type : creature?.type?.type
    const vestige = type && vestigeCovers.get(type)
    if (vestige) return vestige
  }

  const form = companion.kind === 'reference' ? companion.wildForm : undefined
  const formName = form?.reference?.name ?? form?.defaultCreature.name
  return (
    getCreatureCover(formName ?? baseName) ??
    getCreatureCover(creature?.name) ??
    COMPANION_PLACEHOLDER_COVER
  )
}

export function getCompanionCoverUrl(cover: CompanionCover) {
  if (cover.startsWith(COMPANION_COVER_IMAGE_PREFIX)) return cover
  return getBundledFileUrl(`assets/images/companions/${cover}.webp`)
}

export function showAutomaticCoverOnError(image: HTMLImageElement, automatic?: CompanionCoverId) {
  if (image.getAttribute('src')?.startsWith(COMPANION_COVER_IMAGE_PREFIX)) {
    if (automatic) image.src = getCompanionCoverUrl(automatic)
    else image.removeAttribute('src')
  }
}
