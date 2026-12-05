import type { Character } from '@/types/character'

export type CharacteristicsSection = 'identity' | 'personality' | 'story' | 'connections'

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
  }
}

export function getInitials(label: string): string {
  const parts = label.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'ORG'
  if (parts.length === 1) return parts[0].slice(0, 3).toUpperCase()
  return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase()
}
