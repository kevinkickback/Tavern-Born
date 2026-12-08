export const COMPANIONS_PATH = '/companions'

export function companionDetailsPath(character: string, companion: string) {
  return `${COMPANIONS_PATH}?${new URLSearchParams({ character, companion })}`
}
