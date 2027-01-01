import { prepareHomebrewPack } from '@/lib/5etools/homebrewPack'
import { homebrewCollection, reconcileHomebrewEntries } from '@/lib/homebrew/collectionModel'
import { projectHomebrewOnBase } from '@/lib/homebrew/prepareHomebrewChange'
import type { GameData } from '@/types/5etools'

/** Consumer fixtures use actual admission, owned entries and current bundle projection. */
export async function createManagedHomebrewFixture(
  document: Record<string, unknown>,
  base: GameData,
) {
  const text = JSON.stringify(document)
  const preview = prepareHomebrewPack(text, base, [], undefined, true)
  if (!preview.ok) throw new Error(JSON.stringify(preview.issues))
  const collection = homebrewCollection(
    reconcileHomebrewEntries({ revision: null, packs: [] }, [
      {
        id: 'fixture-origin',
        filename: 'fixture.json',
        document: text,
        sources: preview.metadata.sources.map((book) => ({
          id: book.json,
          name: book.full,
          version: book.version,
        })),
        selection: preview.partial?.selection,
      },
    ]),
  )
  const library = {
    ...collection,
    bundles: [
      {
        id: 'fixture',
        name: 'Fixture content',
        description: '',
        entryIds: collection.entries.map((entry) => entry.id),
        referenceOriginIds: [],
      },
    ],
  }
  const projection = await projectHomebrewOnBase(base, library)
  if (Object.keys(projection.blocked).length) throw new Error(JSON.stringify(projection.blocked))
  return { data: projection.data, library, selector: 'HB-BUNDLE:FIXTURE' }
}
