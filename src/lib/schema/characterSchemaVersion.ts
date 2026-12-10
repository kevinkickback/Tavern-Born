export const V1_0_CHARACTER_SCHEMA_VERSION = 17

export const CURRENT_CHARACTER_SCHEMA_VERSION = 18
export const UNSUPPORTED_CHARACTER_SCHEMA_VERSION_MESSAGE =
  'This character was created with an older version of Tavern Born and is not compatible with this version. Please create a new character.'
export const NEWER_CHARACTER_SCHEMA_VERSION_MESSAGE =
  'This character requires a newer version of Tavern Born.'

export function isPreV1CharacterSave(value: unknown): boolean {
  if (
    value === null ||
    typeof value !== 'object' ||
    !('id' in value) ||
    typeof value.id !== 'string' ||
    !('name' in value) ||
    typeof value.name !== 'string'
  )
    return false

  if (!('schemaVersion' in value)) {
    // Releases before v0.4.0 wrote the save format to the version field.
    return (
      'version' in value && typeof value.version === 'string' && /^[1-6]\.0\.0$/.test(value.version)
    )
  }

  const { schemaVersion } = value
  return (
    typeof schemaVersion === 'number' &&
    Number.isInteger(schemaVersion) &&
    schemaVersion >= 0 &&
    schemaVersion < V1_0_CHARACTER_SCHEMA_VERSION
  )
}
