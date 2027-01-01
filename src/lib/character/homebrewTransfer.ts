import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { z } from 'zod'
import { asObject } from '@/lib/5etools/parsers/shared'
import { parseSpellReference } from '@/lib/calculations/spellIdentity'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Character } from '@/types/character'
import {
  type HomebrewLibrary,
  type InstalledHomebrewPack,
  MAX_HOMEBREW_PACK_SOURCES,
  MAX_HOMEBREW_PACKS,
} from '@/types/homebrew'
import { getCustomCompanionCreatureReferences } from './companionBestiary'
import { getFeatSetupOwners } from './featSetupOwners'
import { getSavedSpellReferences } from './savedSpellReferences'

const packSource = z.strictObject({
  id: z.string().min(1).max(128),
  version: z.string().min(1).max(128),
})
const dependencies = z
  .array(
    z.strictObject({
      sources: z.array(packSource).min(1).max(MAX_HOMEBREW_PACK_SOURCES),
      digest: z.string().regex(/^[a-f0-9]{64}$/),
    }),
  )
  .max(MAX_HOMEBREW_PACKS)

type HomebrewDependencies = z.infer<typeof dependencies>

function identifyPack(pack: InstalledHomebrewPack) {
  return {
    sources: pack.sources.map(({ id, version }) => ({ id, version })),
    digest: bytesToHex(sha256(utf8ToBytes(pack.document))),
  }
}

function getSavedFeatOptionReferences(character: Character) {
  return getFeatSetupOwners(character, []).flatMap(({ options }) =>
    (options?.optionalFeatures ?? []).map((reference) => {
      const [name, source] = reference.split('|')
      return { name, source }
    }),
  )
}

function usesUnavailableEntry(
  character: Character,
  entry: { family: string; name: string; source: string; names?: string[] },
) {
  const matches = (name: unknown, source: unknown) =>
    typeof name === 'string' &&
    typeof source === 'string' &&
    [entry.name, ...(entry.names ?? [])].some(
      (value) => normalizeOwnerIdentity(name) === normalizeOwnerIdentity(value),
    ) &&
    normalizeOwnerIdentity(source) === normalizeOwnerIdentity(entry.source)
  if (
    (entry.family === 'race' && matches(character.race, character.raceSource)) ||
    (entry.family === 'subrace' && matches(character.subrace, character.subraceSource)) ||
    (entry.family === 'background' && matches(character.background, character.backgroundSource))
  )
    return true
  if (
    entry.family === 'optionalfeature' &&
    getSavedFeatOptionReferences(character).some(({ name, source }) => matches(name, source))
  )
    return true
  if (entry.family === 'spell')
    return getSavedSpellReferences(character).some((value) => {
      const spell = parseSpellReference(value)
      return matches(spell.name, spell.source)
    })
  if (entry.family === 'psionic')
    return (character.classChoiceSelections ?? []).some(
      (selection) =>
        selection.kind === 'psionic' &&
        selection.selected.some(
          (target) => target.entityType === 'psionic' && matches(target.name, target.source),
        ),
    )
  if (entry.family === 'monster')
    return getCustomCompanionCreatureReferences(character.customCompanions).some(
      ({ name, source }) => matches(name, source),
    )
  const visit = (value: unknown): boolean => {
    if (Array.isArray(value)) return value.some(visit)
    if (!value || typeof value !== 'object') return false
    const row = asObject(value)
    return (
      matches(row.name ?? row.className, row.source) ||
      matches(row.subclass ?? row.subclassName, row.subclassSource) ||
      Object.values(row).some(visit)
    )
  }
  return visit(character)
}

export function collectHomebrewDependencies(
  characters: readonly Character[],
  packs: readonly InstalledHomebrewPack[],
  retiredEntries: HomebrewLibrary['retiredEntries'] = [],
): HomebrewDependencies[] | undefined {
  if (!packs.length && !retiredEntries.length) return undefined
  const active = packs.filter((pack) => pack.installed !== false)
  const digests = new Map<InstalledHomebrewPack, HomebrewDependencies[number]>()
  const catalog = characters.map((character) => {
    const references = [
      character.raceSource,
      character.subraceSource,
      character.backgroundSource,
      ...getCustomCompanionCreatureReferences(character.customCompanions).map(
        ({ source }) => source,
      ),
      ...character.classProgression.flatMap(({ source, subclassSource }) => [
        source,
        subclassSource,
      ]),
      ...[
        ...character.feats,
        ...(character.specialFeats ?? []),
        ...(character.classFeatChoices ?? []).flatMap(({ feats }) => feats),
        ...character.equipment,
        ...Object.values(character.backgroundEquipmentItemChoices ?? {}).flat(),
        ...Object.values(character.classEquipmentItemChoices ?? {}).flatMap((choices) =>
          Object.values(choices).flat(),
        ),
      ].map(({ source }) => source),
      ...character.provenance.choices.flatMap(({ domain, selectedRefs }) =>
        domain === 'feats' ? (selectedRefs ?? []).map(({ source }) => source) : [],
      ),
      ...Object.values(character.provenance.feats).flatMap((tags) =>
        tags.map(({ grantType, grantSource }) => (grantType === 'fixed' ? grantSource : undefined)),
      ),
      ...(character.classChoiceSelections ?? []).flatMap(({ selected }) =>
        selected.flatMap(({ source, invocationCantrip }) => [source, invocationCantrip?.source]),
      ),
      ...getSavedFeatOptionReferences(character).map(({ source }) => source),
      ...getSavedSpellReferences(character).map(
        (reference) => parseSpellReference(reference).source,
      ),
      ...(character.managedClassSpellChoices ?? []).map(({ target }) => target.source),
    ]
    const used = new Set(references.map(normalizeOwnerIdentity))
    const missing = retiredEntries.filter((entry) => usesUnavailableEntry(character, entry))
    const required = active.flatMap((pack) => {
      if (!pack.sources.some(({ id }) => used.has(normalizeOwnerIdentity(id)))) return []
      const unavailable = [...missing, ...(pack.unavailable?.entries ?? [])].find(
        (entry) =>
          pack.sources.some(
            ({ id }) => normalizeOwnerIdentity(id) === normalizeOwnerIdentity(entry.source),
          ) && usesUnavailableEntry(character, entry),
      )
      const reference = unavailable
        ? unavailable.receipt
        : (digests.get(pack) ?? identifyPack(pack))
      if (!unavailable) digests.set(pack, reference)
      return [reference]
    })
    const unique = [
      ...new Map(
        [...required, ...missing.map(({ receipt }) => receipt)].map((receipt) => [
          JSON.stringify([receipt.digest, receipt.sources]),
          receipt,
        ]),
      ).values(),
    ]
    if (unique.length > MAX_HOMEBREW_PACKS)
      throw new RangeError(
        'This character requires more homebrew file references than the export format supports.',
      )
    return unique
  })
  return catalog.some((rows) => rows.length) ? catalog : undefined
}

export function readHomebrewDependencies(value: unknown) {
  if (
    !Array.isArray(value) ||
    value.length > MAX_HOMEBREW_PACKS ||
    value.some(
      (entry) =>
        !entry || !Array.isArray(entry.sources) || entry.sources.length > MAX_HOMEBREW_PACK_SOURCES,
    )
  )
    return undefined
  const parsed = dependencies.safeParse(value)
  return parsed.success && parsed.data.length ? parsed.data : undefined
}

export function createHomebrewTransferNotice(packs: readonly InstalledHomebrewPack[] | undefined) {
  const current = new Map(
    packs
      ?.filter((pack) => pack.installed !== false)
      .flatMap((pack) => pack.sources.map(({ id }) => [normalizeOwnerIdentity(id), pack] as const)),
  )
  const exact = new Map<InstalledHomebrewPack, string>()
  return (manifest: HomebrewDependencies | undefined) => {
    if (!manifest?.length) return undefined
    if (!packs) return 'Open My homebrew to check the required homebrew files.'
    const messages = manifest.flatMap(({ sources, digest }) => {
      const candidates = new Set(sources.map(({ id }) => current.get(normalizeOwnerIdentity(id))))
      const first = sources[0]
      const label = `${first.id}${first.version === 'Unspecified' ? '' : ` (${first.version})`}`
      if (candidates.size === 1) {
        const [pack] = candidates
        if (pack) {
          const loaded = exact.get(pack) ?? identifyPack(pack).digest
          exact.set(pack, loaded)
          if (loaded === digest) return []
        }
      }
      return [
        sources.some(({ id }) => current.has(normalizeOwnerIdentity(id)))
          ? `Different file installed for ${label}.`
          : `Missing ${label}.`,
      ]
    })
    if (messages.length)
      return `${messages.join(' ')} Use My homebrew → Import to install the matching files.`
  }
}
