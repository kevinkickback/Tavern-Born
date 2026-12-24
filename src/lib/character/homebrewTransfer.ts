import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { z } from 'zod'
import { parseSpellReference } from '@/lib/calculations/spellIdentity'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Character } from '@/types/character'
import {
  type InstalledHomebrewPack,
  MAX_HOMEBREW_PACK_SOURCES,
  MAX_HOMEBREW_PACKS,
} from '@/types/homebrew'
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

export function collectHomebrewDependencies(
  characters: readonly Character[],
  packs: readonly InstalledHomebrewPack[],
): HomebrewDependencies[] | undefined {
  if (!packs.length) return undefined
  const digests = new Map<InstalledHomebrewPack, HomebrewDependencies[number]>()
  const catalog = characters.map((character) => {
    const references = [
      character.raceSource,
      character.subraceSource,
      character.backgroundSource,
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
      ...getSavedSpellReferences(character).map(
        (reference) => parseSpellReference(reference).source,
      ),
      ...(character.managedClassSpellChoices ?? []).map(({ target }) => target.source),
    ]
    const used = new Set(references.map(normalizeOwnerIdentity))
    return packs.flatMap((pack) => {
      if (!pack.sources.some(({ id }) => used.has(normalizeOwnerIdentity(id)))) return []
      const reference = digests.get(pack) ?? identifyPack(pack)
      digests.set(pack, reference)
      return [reference]
    })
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
    packs?.flatMap((pack) =>
      pack.sources.map(({ id }) => [normalizeOwnerIdentity(id), pack] as const),
    ),
  )
  const exact = new Map<InstalledHomebrewPack, string>()
  return (manifest: HomebrewDependencies | undefined) => {
    if (!manifest?.length) return undefined
    if (!packs) return 'Open Settings → Game Data to check the required homebrew packs.'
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
      return `${messages.join(' ')} Use Settings → Game Data → Homebrew to install the matching files.`
  }
}
