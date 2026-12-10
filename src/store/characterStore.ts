import { create } from 'zustand'
import { type PersistStorage, persist } from 'zustand/middleware'
import { resolveRaceReference } from '@/lib/5etools/entityResolvers'
import { filterCharacterGameData } from '@/lib/5etools/filterGameData'
import { settleOnAbort } from '@/lib/abortable'
import { MAX_CHARACTER_SIZE, MAX_PORTRAIT_SIZE } from '@/lib/calculations/gameRules'
import { refreshNativeRacialSpellState } from '@/lib/calculations/nativeRacialSpells'
import {
  captureAbilityAssignment,
  readAbilityAssignment,
} from '@/lib/character/abilityAssignmentHistory'
import { withFeatChoiceHistory } from '@/lib/character/characterFeatHistory'
import {
  type ConfirmedProficiencyEdit,
  confirmProficiencyChanges,
  withProficiencyChoiceHistory,
} from '@/lib/character/characterProficiencyHistory'
import { appendCharacterHistory } from '@/lib/character/characterSpellHistory'
import {
  duplicateCharacter,
  getDuplicateCharacterName,
  getImportedCharacterName,
} from '@/lib/character/characterTransfer'
import { createEmptyCharacter } from '@/lib/character/createCharacter'
import { withOriginChoiceHistory } from '@/lib/character/originChoiceHistory'
import { refreshRaceAbilityState } from '@/lib/character/raceAbilityState'
import { refreshRacialDefenseState } from '@/lib/character/racialDefenseState'
import { refreshRevisedHumanFeatState } from '@/lib/character/revisedHumanFeatState'
import { refreshSpecialSpellKinds } from '@/lib/character/specialSpellState'
import { applyAsiChoices } from '@/lib/provenance/applyAsiChoices'
import { isRevisedHumanPrinting } from '@/lib/provenance/revisedHumanFeatIdentity'
import {
  CURRENT_CHARACTER_SCHEMA_VERSION,
  NEWER_CHARACTER_SCHEMA_VERSION_MESSAGE,
  UNSUPPORTED_CHARACTER_SCHEMA_VERSION_MESSAGE,
  V1_0_CHARACTER_SCHEMA_VERSION,
} from '@/lib/schema/characterSchemaVersion'
import {
  CHARACTER_LIBRARY_KEY,
  type CharacterLibrary,
  type CharacterLibraryRevision,
} from '@/lib/storage/characterLibrarySnapshot'
import { characterLibraryStorage } from '@/lib/storage/idb-storage'
import type { Character } from '@/types/character'
import type { PendingPlayerHistoryEntry } from '@/types/characterHistory'
import { readSavedCharacter } from '@/types/characterSchema'
import { registerCatalogCharacterActivation } from './catalogCharacterActivation'
import { useGameDataStore } from './gameDataStore'

export { emptyProvenance } from '@/lib/character/createCharacter'

export class CharacterSaveConflictError extends Error {
  constructor() {
    super('The saved character changed. Your draft is still open.')
    this.name = 'CharacterSaveConflictError'
  }
}

export class CharacterSaveValidationError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function resolveActiveCharacter(
  characters: Character[],
  activeCharacterId: string | null,
): Character | null {
  if (!activeCharacterId) return null
  const found = characters.find((character) => character.id === activeCharacterId)
  return found ?? null
}

function ensureUniqueCharacterId(character: Character, existingIds: Set<string>): Character {
  let id = character.id
  while (existingIds.has(id)) {
    id = crypto.randomUUID()
  }
  existingIds.add(id)
  return id === character.id ? character : { ...character, id }
}

function ensureUniqueCharacterIds(characters: Character[]): Character[] {
  const existingIds = new Set<string>()
  return characters.map((character) => ensureUniqueCharacterId(character, existingIds))
}

/**
 * Two-source-of-truth design (intentional):
 *
 * `characters[]`           — the library published after acknowledged storage transactions.
 * `activeCharacter`        — the in-memory draft for the currently open character.
 * `isActiveCharacterDirty` — transient edit state; it is never persisted.
 *
 * All edits go to `activeCharacter` only. `characters` stays at the last saved
 * state. User edits mark the draft dirty explicitly, so multiple updates in the
 * same millisecond cannot be mistaken for a saved character. The timestamp
 * comparison also catches imported or directly injected state.
 *
 * Any code that needs the "current truth" for the active character should read
 * `activeCharacter`, not `characters.find(...)`. The latter gives stale data
 * during an unsaved editing session.
 */
interface CharacterState {
  characters: Character[]
  activeCharacterId: string | null
  activeCharacter: Character | null
  editSession: symbol
  isActiveCharacterDirty: boolean
  unsupportedCharacters: unknown[]
  finishCharacterHydration: () => void
  dismissUnsupportedCharacters: () => Promise<void>
  hasUnsavedChanges: () => boolean
  getDraftHistory: (draft: Character) => readonly PendingPlayerHistoryEntry[] | undefined

  setCharacters: (characters: Character[]) => Promise<void>
  addCharacter: (
    character: Character,
    pendingHistory?: readonly PendingPlayerHistoryEntry[],
  ) => Promise<Character>
  duplicateCharacter: (id: string) => Promise<Character>
  importCharacters: (
    characters: readonly unknown[] | AsyncIterable<unknown>,
    onRejected?: (index: number, reason: string) => void,
  ) => Promise<Character[]>
  updateCharacter: (
    id: string,
    updates: Partial<Character>,
    pendingHistory?: readonly PendingPlayerHistoryEntry[],
    proficiencyEdit?: ConfirmedProficiencyEdit,
  ) => void | Promise<void>
  /** Silent system correction. Clean drafts receive the patch in both snapshots;
   * dirty drafts receive it only in-memory so unrelated user edits are never persisted. */
  reconcileCharacter: (id: string, updates: Partial<Character>) => void | Promise<void>
  updateActiveCharacter: (updates: Partial<Character>) => void
  updateActiveCharacterDetails: (updates: Partial<Character['details']>) => void
  deleteCharacter: (id: string) => Promise<void>
  deleteCharacters: (ids: readonly string[]) => Promise<void>
  setActiveCharacter: (id: string | null) => void
  discardActiveCharacterDraft: (editSession: symbol) => Promise<boolean>
  createNewCharacter: (initial: Partial<Character>) => Promise<Character>
  saveActiveCharacter: () => Promise<void>
}

interface DraftRevision {
  lineage: { acknowledged: Character | undefined }
  pendingHistory: readonly PendingPlayerHistoryEntry[]
}

const CHARACTER_STORAGE_NAME = CHARACTER_LIBRARY_KEY
let pendingLibraryOperation: Promise<void> | null = null
let runningLibraryOperation = Promise.resolve()
let durableLibrary: CharacterLibrary | null = null
let libraryRevision: CharacterLibraryRevision = null
let readLibrary: () => CharacterLibrary
let characterHydration = Promise.resolve()
let characterHydrationError: unknown = null
let finishCharacterRead: () => void = () => undefined
let publishingCatalog = false
let restoringActiveDraft = false

function enqueueLibraryOperation<T>(operation: () => T | Promise<T>): Promise<T> {
  const result = (pendingLibraryOperation ?? Promise.resolve()).then(async () => {
    let hydration: Promise<void>
    do {
      hydration = characterHydration
      await hydration
    } while (hydration !== characterHydration)
    if (characterHydrationError !== null)
      throw Object.assign(
        new Error('Character library could not be loaded. Reload the app and try again.'),
        { cause: characterHydrationError },
      )
    const running = Promise.resolve().then(operation)
    runningLibraryOperation = running.then(
      () => undefined,
      () => undefined,
    )
    return running
  })
  const settled = result.then(
    () => undefined,
    () => undefined,
  )
  pendingLibraryOperation = settled
  void settled.then(() => {
    if (pendingLibraryOperation === settled) pendingLibraryOperation = null
  })
  return result
}

function isDurableLibrary(library: CharacterLibrary): boolean {
  return (
    library.characters === durableLibrary?.characters &&
    library.unsupportedCharacters === durableLibrary?.unsupportedCharacters
  )
}

async function writeLibrary(library: CharacterLibrary): Promise<void> {
  libraryRevision = await characterLibraryStorage.write(libraryRevision, {
    state: library,
    version: 0,
  })
  durableLibrary = library
}

// Persist handles hydration and quarantine changes. Explicit library transactions write before
// publishing; draft-only changes and the publication of an acknowledged snapshot need no write.
const libraryStorage: PersistStorage<CharacterLibrary> = {
  getItem: async () => {
    // Queued operations can await hydration; only an executing transaction may delay this read.
    const hydration = characterHydration
    await runningLibraryOperation
    const { snapshot, revision } = await characterLibraryStorage.read()
    if (hydration === characterHydration) libraryRevision = revision
    return snapshot ?? { state: { characters: [], unsupportedCharacters: [] }, version: 0 }
  },
  removeItem: () =>
    enqueueLibraryOperation(async () => {
      libraryRevision = await characterLibraryStorage.write(libraryRevision, null)
      durableLibrary = null
    }),
  setItem: (_name, value) => {
    if (isDurableLibrary(value.state)) return Promise.resolve()
    const result = enqueueLibraryOperation(async () => {
      const library = readLibrary()
      if (!isDurableLibrary(library)) await writeLibrary(library)
    })
    void result.catch((error) => console.error('Character library persistence failed:', error))
    return result
  },
}

/**
 * Check if a character object exceeds the maximum allowed serialized size.
 * This prevents memory and storage issues from extremely large characters.
 */
function validateCharacterSize(character: Character): string | null {
  try {
    // Estimate the serialized JSON size in bytes
    const serialized = JSON.stringify(character)
    const sizeInBytes = new Blob([serialized]).size

    if (sizeInBytes > MAX_CHARACTER_SIZE) {
      const sizeMB = (sizeInBytes / (1024 * 1024)).toFixed(2)
      const maxMB = (MAX_CHARACTER_SIZE / (1024 * 1024)).toFixed(0)
      return `Character size (${sizeMB}MB) exceeds maximum allowed (${maxMB}MB). Please reduce portrait size or remove unnecessary items/spells.`
    }

    // Also check portrait size specifically if present
    if (character.portrait) {
      const portraitSize = new Blob([character.portrait]).size
      if (portraitSize > MAX_PORTRAIT_SIZE) {
        const portraitMB = (portraitSize / (1024 * 1024)).toFixed(2)
        const maxPortraitMB = (MAX_PORTRAIT_SIZE / (1024 * 1024)).toFixed(0)
        return `Portrait size (${portraitMB}MB) exceeds maximum allowed (${maxPortraitMB}MB).`
      }
    }
  } catch (err) {
    console.error('Failed to validate character size:', err)
    // Size check failure shouldn't block character loading, but log it
  }

  return null
}

function parseCharacterData(character: unknown): {
  data: Character | null
  error: string | null
} {
  if (
    isRecord(character) &&
    typeof character.id === 'string' &&
    typeof character.name === 'string' &&
    character.schemaVersion !== CURRENT_CHARACTER_SCHEMA_VERSION &&
    character.schemaVersion !== V1_0_CHARACTER_SCHEMA_VERSION
  ) {
    const newer =
      typeof character.schemaVersion === 'number' &&
      character.schemaVersion > CURRENT_CHARACTER_SCHEMA_VERSION
    return {
      data: null,
      error: newer
        ? NEWER_CHARACTER_SCHEMA_VERSION_MESSAGE
        : UNSUPPORTED_CHARACTER_SCHEMA_VERSION_MESSAGE,
    }
  }

  const result = readSavedCharacter(character)
  if (!result.success) {
    return {
      data: null,
      error: result.error.issues.map((e) => `${e.path.join('.')}: ${e.message}`).join('; '),
    }
  }

  const parsedCharacter = result.data as Character

  const sizeError = validateCharacterSize(parsedCharacter)
  if (sizeError) {
    return {
      data: null,
      error: sizeError,
    }
  }

  return {
    data: parsedCharacter,
    error: null,
  }
}

export function validateCharacterData(character: unknown): string | null {
  const parsed = parseCharacterData(character)
  if (parsed.error) return `Invalid character structure: ${parsed.error}`

  return null
}

function parseDraftCharacter(snapshot: Character, history: Character['history']) {
  const { history: _incomingHistory, ...editable } = snapshot
  const result = parseCharacterData(editable)
  if (result.data && history) result.data.history = history
  return result
}

export function parseCharacterUpdate(character: Character, updates: Partial<Character>) {
  const next = { ...character, ...updates, lastModified: new Date().toISOString() }
  if (updates.asiChoices) next.provenance = applyAsiChoices(next.provenance, updates.asiChoices)
  return parseDraftCharacter(next, character.history)
}

export function acceptCharacterEdit(
  previous: Character,
  updates: Partial<Character>,
  events: readonly PendingPlayerHistoryEntry[],
  proficiencyEdit?: ConfirmedProficiencyEdit,
  includeOrigin = false,
) {
  if (proficiencyEdit && proficiencyEdit.opening !== previous)
    return { data: null, error: 'The proficiency choice changed. Review the current selections.' }
  const parsed = parseCharacterUpdate(previous, updates)
  const next = parsed.data
  if (!next) return { data: null, error: parsed.error }
  const confirmed =
    proficiencyEdit && confirmProficiencyChanges(previous, next, proficiencyEdit.changes)
  if (confirmed === null)
    return { data: null, error: 'The proficiency choice changed. Review the current selections.' }
  const featHistory = withFeatChoiceHistory(previous, next, updates, events)
  const choices = withProficiencyChoiceHistory(previous, next, updates, featHistory, confirmed)
  if (!includeOrigin) return { data: next, events: choices }
  const originHistory = withOriginChoiceHistory(previous, next, updates, choices)
  const abilityHistory =
    'abilityScores' in updates || 'variantRules' in updates
      ? captureAbilityAssignment(readAbilityAssignment(previous), readAbilityAssignment(next))
      : []
  return {
    data: next,
    events: abilityHistory.length ? [...originHistory, ...abilityHistory] : originHistory,
  }
}

export const useCharacterStore = create<CharacterState>()(
  persist(
    (set, get) => {
      let pendingReconciliation: Character | null = null
      const pendingDraftSaves = new Map<Character, Promise<void>>()
      // Successive snapshots in one editing session share their last acknowledged row.
      const draftRevisions = new WeakMap<Character, DraftRevision>()
      readLibrary = () => ({
        characters: get().characters,
        unsupportedCharacters: get().unsupportedCharacters,
      })

      const commitCharacters = async (
        characters: Character[],
        afterWrite?: (state: CharacterState) => Partial<CharacterState>,
      ) => {
        await writeLibrary({ characters, unsupportedCharacters: get().unsupportedCharacters })
        set((state) => ({ characters, ...afterWrite?.(state) }))
      }

      const getDraftRevision = (draft: Character) => {
        const current = draftRevisions.get(draft)
        if (current) return current
        const revision: DraftRevision = {
          lineage: { acknowledged: get().characters.find(({ id }) => id === draft.id) },
          pendingHistory: [],
        }
        draftRevisions.set(draft, revision)
        return revision
      }

      const editedDraft = (
        previous: Character,
        next: Character,
        events: readonly PendingPlayerHistoryEntry[] = [],
      ) => {
        const revision = getDraftRevision(previous)
        draftRevisions.set(next, {
          lineage: revision.lineage,
          pendingHistory: events.length
            ? [...revision.pendingHistory, ...events]
            : revision.pendingHistory,
        })
        return { activeCharacter: next, isActiveCharacterDirty: true }
      }

      const saveDraft = (draft: Character): Promise<void> => {
        const pending = pendingDraftSaves.get(draft)
        if (pending) return pending
        const revision = getDraftRevision(draft)
        const session = get().editSession
        const saving = enqueueLibraryOperation(async () => {
          const durable = get().characters.find((character) => character.id === draft.id)
          if (!durable) throw new Error('Character is no longer in the library')
          const { acknowledged } = revision.lineage
          if (acknowledged !== durable && JSON.stringify(acknowledged) !== JSON.stringify(durable))
            throw new CharacterSaveConflictError()
          const parsed = parseCharacterData({
            ...draft,
            history: appendCharacterHistory(durable.history, revision.pendingHistory),
            lastModified: new Date().toISOString(),
          })
          if (!parsed.data)
            throw new CharacterSaveValidationError(parsed.error ?? 'Character could not be saved')
          const saved = parsed.data
          if (get().activeCharacterId === draft.id && get().editSession === session)
            set({ isActiveCharacterDirty: true })
          await commitCharacters(
            get().characters.map((character) => (character.id === draft.id ? saved : character)),
            (state) => {
              revision.lineage.acknowledged = saved
              if (state.activeCharacterId !== draft.id) return {}
              if (
                state.activeCharacter === draft ||
                (state.activeCharacter === durable && !state.isActiveCharacterDirty)
              )
                return { activeCharacter: saved, isActiveCharacterDirty: false }
              const currentDraft =
                state.activeCharacter && draftRevisions.get(state.activeCharacter)
              if (state.activeCharacter && currentDraft?.lineage === revision.lineage) {
                const savedIds = new Set(revision.pendingHistory.map(({ id }) => id))
                draftRevisions.set(state.activeCharacter, {
                  ...currentDraft,
                  pendingHistory: currentDraft.pendingHistory.filter(({ id }) => !savedIds.has(id)),
                })
              }
              return { isActiveCharacterDirty: true }
            },
          )
        })
        pendingDraftSaves.set(draft, saving)
        const finish = () => {
          pendingDraftSaves.delete(draft)
        }
        void saving.then(finish, finish)
        return saving
      }

      registerCatalogCharacterActivation(({ signal, readPrior, next, commit, publish }) =>
        enqueueLibraryOperation(async () => {
          signal.throwIfAborted()
          const priorLibrary = readLibrary()
          const expected = libraryRevision
          const prior = priorLibrary.characters.length
            ? await settleOnAbort(readPrior(), signal)
            : null
          const commitWithoutHistory = async () => {
            signal.throwIfAborted()
            const entry = await commit({ expected })
            publish(entry)
            return entry
          }
          if (!prior || prior.contentFingerprint === next.contentFingerprint)
            return commitWithoutHistory()

          const { captureCatalogCharacterHistory, catalogWorkCheckpoint } = await settleOnAbort(
            import('@/lib/character/catalogCharacterHistory'),
            signal,
          )
          const checkpoint = catalogWorkCheckpoint(signal)
          const affected = await captureCatalogCharacterHistory(
            prior,
            next,
            priorLibrary.characters,
            checkpoint,
          )
          if (!affected.size) return commitWithoutHistory()
          signal.throwIfAborted()

          const changes = new Map<Character, Character>()
          for (const [character, events] of affected) {
            await checkpoint()
            const saved = parseCharacterData({
              ...character,
              history: appendCharacterHistory(character.history, events),
            })
            if (!saved.data)
              throw new Error(
                `Could not record catalog history for ${character.name}. ${saved.error}`,
              )
            changes.set(character, saved.data)
          }
          const nextLibrary = {
            ...priorLibrary,
            characters: priorLibrary.characters.map(
              (character) => changes.get(character) ?? character,
            ),
          }
          const revision = crypto.randomUUID()
          const entry = await commit({
            expected,
            write: { snapshot: { state: nextLibrary, version: 0 }, revision },
          })

          libraryRevision = revision
          durableLibrary = nextLibrary
          publishingCatalog = true
          try {
            set((state) => {
              const active = state.activeCharacter
              for (const draft of [...pendingDraftSaves.keys(), ...(active ? [active] : [])]) {
                const revision = draftRevisions.get(draft)
                const acknowledged = revision?.lineage.acknowledged
                const updated = acknowledged && changes.get(acknowledged)
                if (revision && updated) revision.lineage.acknowledged = updated
              }
              const saved = priorLibrary.characters.find(({ id }) => id === active?.id)
              const updated = saved && changes.get(saved)
              return {
                characters: nextLibrary.characters,
                ...(active === saved && updated ? { activeCharacter: updated } : {}),
              }
            })
            publish(entry)
          } finally {
            publishingCatalog = false
          }
          reconcileActiveRuleState()
          return entry
        }),
      )

      return {
        characters: [],
        activeCharacterId: null,
        activeCharacter: null,
        editSession: Symbol(),
        isActiveCharacterDirty: false,
        unsupportedCharacters: [],

        finishCharacterHydration: () =>
          set((state) => {
            const results = state.characters.map((character) => parseCharacterData(character))
            const newlyUnsupportedCharacters = state.characters.filter(
              (_character, index) => !results[index]?.data,
            )
            const validated = results.flatMap(({ data }) => (data ? [data] : []))
            const characters = ensureUniqueCharacterIds(validated)
            const library = {
              characters,
              unsupportedCharacters: [
                ...state.unsupportedCharacters,
                ...newlyUnsupportedCharacters,
              ],
            }
            // Opening a valid library acknowledges the read. Only id repairs and quarantine
            // change its saved rows, and field defaults can be written on the next Save.
            if (
              !newlyUnsupportedCharacters.length &&
              characters.every((character, index) => character === validated[index])
            )
              durableLibrary = library
            return {
              ...library,
              activeCharacterId: null,
              activeCharacter: null,
              editSession: Symbol(),
              isActiveCharacterDirty: false,
            }
          }),

        dismissUnsupportedCharacters: () =>
          enqueueLibraryOperation(async () => {
            if (get().unsupportedCharacters.length === 0) return
            const unsupportedCharacters: unknown[] = []
            await writeLibrary({ characters: get().characters, unsupportedCharacters })
            set({ unsupportedCharacters })
          }),

        getDraftHistory: (draft) => draftRevisions.get(draft)?.pendingHistory,

        hasUnsavedChanges: () => {
          const { characters, activeCharacter, activeCharacterId, isActiveCharacterDirty } = get()
          if (!activeCharacter || !activeCharacterId) return false
          const persistedCharacter = characters.find((c) => c.id === activeCharacterId)
          if (!persistedCharacter) return false
          return (
            isActiveCharacterDirty ||
            activeCharacter.lastModified !== persistedCharacter.lastModified
          )
        },

        setCharacters: (characters) =>
          enqueueLibraryOperation(async () => {
            const validated = ensureUniqueCharacterIds(
              characters
                .map((character) => parseCharacterData(character))
                .filter((result) => result.data)
                .map((result) => result.data as Character),
            )
            await commitCharacters(validated, (state) => {
              const activeCharacter = resolveActiveCharacter(validated, state.activeCharacterId)
              if (activeCharacter && state.hasUnsavedChanges()) return {}
              return {
                activeCharacterId: activeCharacter?.id ?? null,
                activeCharacter,
                editSession: Symbol(),
                isActiveCharacterDirty: false,
              }
            })
          }),

        addCharacter: (character, events = []) =>
          enqueueLibraryOperation(async () => {
            const parsed = parseCharacterData({
              ...character,
              history: appendCharacterHistory(character.history, events),
            })
            if (!parsed.data) {
              throw new Error(parsed.error ?? 'Character could not be added')
            }

            const existingIds = new Set(get().characters.map((existing) => existing.id))
            const uniqueCharacter = ensureUniqueCharacterId(parsed.data, existingIds)
            await commitCharacters([...get().characters, uniqueCharacter])
            return uniqueCharacter
          }),

        duplicateCharacter: (id) =>
          enqueueLibraryOperation(async () => {
            const characters = get().characters
            const source = characters.find((character) => character.id === id)
            if (!source) throw new Error('Character is no longer in the library')
            const copy = duplicateCharacter(source, {
              name: getDuplicateCharacterName(
                source.name,
                characters.map((character) => character.name),
              ),
            })
            const parsed = parseCharacterData(copy)
            if (!parsed.data) throw new Error(parsed.error ?? 'Character could not be duplicated')
            const unique = ensureUniqueCharacterId(
              parsed.data,
              new Set(characters.map((character) => character.id)),
            )
            await commitCharacters([...characters, unique])
            return unique
          }),

        importCharacters: async (candidates, onRejected) => {
          const admitted: Array<{ index: number; character: Character }> = []
          const admit = (candidate: unknown, index: number) => {
            const parsed = parseCharacterData(candidate)
            if (parsed.data) {
              admitted.push({ index, character: parsed.data })
            } else {
              const reason = parsed.error ?? 'Character could not be imported'
              if (!onRejected) throw new Error(reason)
              onRejected(index, reason)
            }
          }
          if (Symbol.asyncIterator in candidates) {
            let index = 0
            for await (const candidate of candidates) admit(candidate, index++)
          } else {
            for (const [index, candidate] of candidates.entries()) admit(candidate, index)
          }
          if (!admitted.length) return []

          return enqueueLibraryOperation(async () => {
            const existingIds = new Set(get().characters.map(({ id }) => id))
            const existingNames = get().characters.map(({ name }) => name)
            const imported: Character[] = []
            for (const { index, character: candidate } of admitted) {
              const name = getImportedCharacterName(candidate.name, existingNames)
              const character = ensureUniqueCharacterId(
                name === candidate.name ? candidate : { ...candidate, name },
                existingIds,
              )
              const sizeError = character !== candidate && validateCharacterSize(character)
              if (sizeError) {
                if (!onRejected) throw new Error(sizeError)
                existingIds.delete(character.id)
                onRejected(index, sizeError)
                continue
              }
              existingNames.push(name)
              imported.push(character)
            }
            if (imported.length) await commitCharacters([...get().characters, ...imported])
            return imported
          })
        },

        updateCharacter: (id, updates, events = [], proficiencyEdit) => {
          const state = get()

          // Active character updates are treated as in-memory draft changes.
          if (state.activeCharacterId === id && state.activeCharacter) {
            const parsed = acceptCharacterEdit(
              state.activeCharacter,
              updates,
              events,
              proficiencyEdit,
              true,
            )
            if (!parsed.data) {
              console.error('updateCharacter validation failed:', {
                id,
                error: parsed.error,
              })
              return
            }
            set(editedDraft(state.activeCharacter, parsed.data, parsed.events))
            return
          }

          return enqueueLibraryOperation(async () => {
            const previous = get().characters.find((character) => character.id === id)
            if (!previous) throw new Error('Character is no longer in the library')
            const accepted = acceptCharacterEdit(previous, updates, events, proficiencyEdit, true)
            if (!accepted.data) throw new Error(accepted.error ?? 'Character could not be updated')
            const parsed =
              previous.history || accepted.events.length
                ? parseCharacterData({
                    ...accepted.data,
                    history: appendCharacterHistory(previous.history, accepted.events),
                  })
                : accepted
            if (!parsed.data) throw new Error(parsed.error ?? 'Character could not be updated')
            const saved = parsed.data
            await commitCharacters(
              get().characters.map((character) => (character.id === id ? saved : character)),
              (current) => {
                if (current.activeCharacterId !== id) return {}
                return current.activeCharacter === previous && !current.isActiveCharacterDirty
                  ? { activeCharacter: saved, isActiveCharacterDirty: false }
                  : { isActiveCharacterDirty: true }
              },
            )
          })
        },

        // Apply silent corrections to both snapshots only when the draft was already clean.
        // A dirty draft keeps the correction in-memory until the user's explicit Save.
        reconcileCharacter: (id, updates) => {
          const state = get()
          if (state.activeCharacterId !== id || !state.activeCharacter) return
          const now = new Date().toISOString()
          const nextActive = parseDraftCharacter(
            {
              ...state.activeCharacter,
              ...updates,
              lastModified: now,
            },
            state.activeCharacter.history,
          )
          if (!nextActive.data) {
            console.error('reconcileCharacter validation failed:', { id, error: nextActive.error })
            return
          }

          const persistedCharacter = state.characters.find((character) => character.id === id)
          const hadUnsavedChanges =
            state.activeCharacter !== pendingReconciliation &&
            (state.isActiveCharacterDirty ||
              !persistedCharacter ||
              state.activeCharacter.lastModified !== persistedCharacter.lastModified)
          if (hadUnsavedChanges) {
            set(editedDraft(state.activeCharacter, nextActive.data))
            return
          }
          const corrected = nextActive.data
          pendingReconciliation = corrected
          set(editedDraft(state.activeCharacter, corrected))
          const saved = saveDraft(corrected)
          const finish = () => {
            if (pendingReconciliation === corrected) pendingReconciliation = null
          }
          void saved.then(finish, finish)
          return saved
        },

        updateActiveCharacter: (updates) =>
          set((state) => {
            if (!state.activeCharacter) {
              return {}
            }

            const parsed = parseDraftCharacter(
              {
                ...state.activeCharacter,
                ...updates,
                lastModified: new Date().toISOString(),
              },
              state.activeCharacter.history,
            )
            if (!parsed.data) return {}

            return editedDraft(state.activeCharacter, parsed.data)
          }),

        updateActiveCharacterDetails: (updates) =>
          set((state) => {
            if (!state.activeCharacter) {
              return {}
            }

            const parsed = parseDraftCharacter(
              {
                ...state.activeCharacter,
                details: {
                  ...state.activeCharacter.details,
                  ...updates,
                },
                lastModified: new Date().toISOString(),
              },
              state.activeCharacter.history,
            )
            if (!parsed.data) return {}

            return editedDraft(state.activeCharacter, parsed.data)
          }),

        deleteCharacter: (id) => get().deleteCharacters([id]),

        deleteCharacters: (ids) =>
          enqueueLibraryOperation(async () => {
            const deletedIds = new Set(ids)
            const characters = get().characters.filter((character) => !deletedIds.has(character.id))
            if (characters.length === get().characters.length) return
            await commitCharacters(characters, (state) =>
              state.activeCharacterId && deletedIds.has(state.activeCharacterId)
                ? {
                    activeCharacterId: null,
                    activeCharacter: null,
                    editSession: Symbol(),
                    isActiveCharacterDirty: false,
                  }
                : {},
            )
          }),

        setActiveCharacter: (id) =>
          set((state) => {
            const found = id ? state.characters.find((c) => c.id === id) || null : null
            if (found)
              draftRevisions.set(found, { lineage: { acknowledged: found }, pendingHistory: [] })
            return {
              activeCharacterId: id,
              activeCharacter: found,
              editSession: Symbol(),
              isActiveCharacterDirty: false,
            }
          }),

        discardActiveCharacterDraft: (editSession) =>
          enqueueLibraryOperation(() => {
            const state = get()
            if (state.editSession !== editSession) return false
            const saved = resolveActiveCharacter(state.characters, state.activeCharacterId)
            if (!saved) return false

            // Restoring the acknowledged snapshot must not trigger another correction write.
            restoringActiveDraft = true
            try {
              state.setActiveCharacter(saved.id)
            } finally {
              restoringActiveDraft = false
            }
            return true
          }),

        createNewCharacter: (initial) => {
          const character = createEmptyCharacter(initial)
          return get().addCharacter(character)
        },

        saveActiveCharacter: () => {
          const draft = get().activeCharacter
          return draft ? saveDraft(draft) : Promise.resolve()
        },
      }
    },
    {
      name: CHARACTER_STORAGE_NAME,
      storage: libraryStorage,
      partialize: (state) => ({
        characters: state.characters,
        unsupportedCharacters: state.unsupportedCharacters,
      }),
      onRehydrateStorage: () => {
        const finishPreviousRead = finishCharacterRead
        characterHydrationError = null
        const hydration = new Promise<void>((resolve) => {
          finishCharacterRead = resolve
        })
        characterHydration = hydration
        // Wake superseded waiters so they can recheck and wait for the newest read.
        finishPreviousRead()
        const finishHydration = finishCharacterRead
        return (state, error) => {
          if (hydration !== characterHydration) return
          characterHydrationError = error ?? null
          try {
            state?.finishCharacterHydration()
          } catch (error) {
            if (hydration === characterHydration) characterHydrationError = error
            throw error
          } finally {
            if (hydration === characterHydration) finishHydration()
          }
        }
      },
    },
  ),
)

// Catalog refresh is a system correction independent of the currently visible page.
// Publish synchronously so an immediate Save captures the coherent relation; the
// existing reconciliation queue preserves later edits and acknowledges durable writes.
function reconcileActiveRuleState() {
  if (publishingCatalog || restoringActiveDraft) return
  // A session fallback can contain a reduced SRD version of an exact printing.
  if (useGameDataStore.getState().sessionBundledSource) return
  const { activeCharacter, reconcileCharacter } = useCharacterStore.getState()
  if (!activeCharacter) return
  const { gameData } = useGameDataStore.getState()
  const resolution = resolveRaceReference(
    {
      name: activeCharacter.race,
      source: activeCharacter.raceSource,
      subraceName: activeCharacter.subrace,
      subraceSource: activeCharacter.subraceSource,
    },
    gameData?.lookups ?? {},
  )
  const abilities = refreshRaceAbilityState(
    activeCharacter,
    resolution.parentRace,
    resolution.subraceData,
  )
  const defenses = refreshRacialDefenseState(
    abilities,
    resolution.parentRace,
    resolution.subraceData,
  )
  const human =
    activeCharacter.originSystem === '2024' &&
    isRevisedHumanPrinting(activeCharacter.race, activeCharacter.raceSource)
      ? filterCharacterGameData(gameData, {
          allowedSources: activeCharacter.allowedSources,
          originSystem: '2024',
          preferNewerPrintings: activeCharacter.variantRules?.preferNewerPrintings,
        }).races.filter(
          ({ name, source }) =>
            name === resolution.parentRace?.name && source === resolution.parentRace.source,
        )
      : []
  const withHumanFeat =
    human.length === 1 ? refreshRevisedHumanFeatState(defenses, human[0]) : defenses
  const special = refreshSpecialSpellKinds(withHumanFeat, gameData?.lookups?.spellsByKey)
  const refreshed = refreshNativeRacialSpellState(special, resolution, {
    spellsByKey: gameData?.lookups?.spellsByKey,
  })
  if (refreshed === activeCharacter) return
  const saved = reconcileCharacter(activeCharacter.id, {
    raceAsiChoices: refreshed.raceAsiChoices,
    provenance: refreshed.provenance,
    spells: refreshed.spells,
    racialDefenses: refreshed.racialDefenses,
  })
  void saved?.catch((error) => console.error('Rule reconciliation failed:', error))
}

useCharacterStore.subscribe((state, previous) => {
  if (
    state.characters !== previous.characters ||
    state.activeCharacter !== previous.activeCharacter ||
    state.activeCharacterId !== previous.activeCharacterId ||
    state.isActiveCharacterDirty !== previous.isActiveCharacterDirty
  ) {
    const dirty = state.hasUnsavedChanges()
    if (dirty !== useGameDataStore.getState().catalogDraftDirty)
      useGameDataStore.setState({ catalogDraftDirty: dirty })
  }
  if (state.activeCharacter !== previous.activeCharacter) reconcileActiveRuleState()
})
useGameDataStore.subscribe((state, previous) => {
  if (
    state.gameData?.lookups?.racesByKey !== previous.gameData?.lookups?.racesByKey ||
    state.gameData?.lookups?.spellsByKey !== previous.gameData?.lookups?.spellsByKey
  )
    reconcileActiveRuleState()
})
