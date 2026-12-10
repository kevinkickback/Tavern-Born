export const COMPANIONS_PATH = '/companions'
export const COMPANION_CONTENT_SETTINGS_PATH = '/settings?section=data#game-data-update'

export function companionDetailsPath(character: string, companion: string) {
  return `${COMPANIONS_PATH}?${new URLSearchParams({ character, companion })}`
}

export function companionSetupPath(character: string, companion: string) {
  return `${companionDetailsPath(character, companion)}&setup=1`
}
