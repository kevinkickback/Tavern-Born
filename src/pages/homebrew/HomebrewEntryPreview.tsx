import { getDeclaredSubclassSelectionLevel } from '@/lib/5etools/classFeatureIdentity'
import { getHomebrewSubclassEditorCatalog } from '@/lib/5etools/homebrewPack'
import type { EditorFamily } from '@/lib/homebrew/editorDraft'
import { resolveSubclassDraftParent } from '@/lib/homebrew/subclassDraftModel'
import type { GameData } from '@/types/5etools'
import { DraftClassPreview } from './ClassEditorFields'
import { DraftBackgroundPreview } from './DraftBackgroundPreview'
import { DraftCreaturePreview } from './DraftCreaturePreview'
import { DraftFeatPreview } from './DraftFeatPreview'
import { DraftItemPreview } from './DraftItemPreview'
import { DraftSpeciesPreview } from './DraftSpeciesPreview'
import { DraftSpellPreview } from './DraftSpellPreview'
import { DraftMagicVariantPreview } from './MagicVariantFields'
import { DraftOptionalFeaturePreview } from './OptionalFeatureEditor'
import { DraftPsionicPreview } from './PsionicEditorFields'
import { DraftSubclassPreview } from './SubclassEditorFields'

export function HomebrewEntryPreview({
  family,
  row,
  document,
  edition,
  catalog,
}: {
  family: EditorFamily
  row: Record<string, unknown>
  document: Record<string, unknown>
  edition: '2014' | '2024'
  catalog: GameData | null | undefined
}) {
  switch (family) {
    case 'psionic':
      return <DraftPsionicPreview row={row} />
    case 'monster':
      return <DraftCreaturePreview row={row} />
    case 'spell':
      return <DraftSpellPreview row={row} />
    case 'feat':
      return <DraftFeatPreview row={row} />
    case 'background':
      return <DraftBackgroundPreview row={row} edition={edition} />
    case 'race':
    case 'subrace':
      return <DraftSpeciesPreview row={row} edition={edition} />
    case 'class':
      return <DraftClassPreview row={row} document={document} />
    case 'subclass':
      return (
        <DraftSubclassPreview
          row={row}
          document={document}
          parentSelectionLevel={getDeclaredSubclassSelectionLevel(
            resolveSubclassDraftParent(
              catalog ? getHomebrewSubclassEditorCatalog(document, catalog).classes : undefined,
              row,
            )?.classFeatureRefs,
          )}
        />
      )
    case 'optionalfeature':
      return <DraftOptionalFeaturePreview row={row} />
    case 'magicvariant':
      return <DraftMagicVariantPreview row={row} />
    case 'item':
      return <DraftItemPreview row={row} catalog={catalog ?? null} />
  }
}
