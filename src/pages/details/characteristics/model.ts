import type { Character } from '@/types/character'

export type CharacteristicsSection = 'identity' | 'personality' | 'story' | 'connections'

export const CUSTOM_GRADIENT_PRESETS = [
  { key: 'indigo', className: 'from-indigo-500/80 to-indigo-700/80' },
  { key: 'emerald', className: 'from-emerald-500/80 to-emerald-700/80' },
  { key: 'rose', className: 'from-rose-500/80 to-rose-700/80' },
  { key: 'amber', className: 'from-amber-500/80 to-amber-700/80' },
  { key: 'sky', className: 'from-sky-500/80 to-sky-700/80' },
  { key: 'violet', className: 'from-violet-500/80 to-violet-700/80' },
] as const

export const DEFAULT_CUSTOM_GRADIENT = CUSTOM_GRADIENT_PRESETS[0].key

export function getCharacteristicsFields(character?: Character | null) {
  const details = character?.details

  return {
    playerName: details?.playerName || '',
    gender: details?.gender || '',
    faith: details?.faith || '',
    alignment: details?.alignment || '',
    lifestyle: details?.lifestyle || '',
    age: details?.age?.toString() || '',
    height: details?.height || '',
    weight: details?.weight || '',
    eyes: details?.eyes || '',
    hair: details?.hair || '',
    skin: details?.skin || '',
    personalityTraits: details?.personalityTraits || '',
    ideals: details?.ideals || '',
    bonds: details?.bonds || '',
    flaws: details?.flaws || '',
    goals: details?.goals || '',
    fears: details?.fears || '',
    backstory: details?.backstory || '',
    appearance: details?.appearance || '',
    organizationSelectionKey: details?.organizationSelectionKey || '',
    organizationCustomName: details?.organizationCustomName || '',
    organizationCustomDescription: details?.organizationCustomDescription || '',
    organizationCustomImage: details?.organizationCustomImage || '',
    organizationCustomGradient: details?.organizationCustomGradient || DEFAULT_CUSTOM_GRADIENT,
  }
}

export function getInitials(label: string): string {
  const parts = label.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'ORG'
  if (parts.length === 1) return parts[0].slice(0, 3).toUpperCase()
  return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase()
}
