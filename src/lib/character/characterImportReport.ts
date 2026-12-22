export interface CharacterImportReport {
  imported: Array<{
    name: string
    renamed: boolean
    idChanged: boolean
    homebrew?: string
  }>
  failures: Array<{
    label: string
    reason: string
    kind: 'parse' | 'validation' | 'format' | 'size' | 'storage'
  }>
}
