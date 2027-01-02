/** Labels, routes and supported content families used by Homebrew. */
export const homebrewPackFamilies = [
  ['spell', 'Spell', 'Spells', 'spells', 'spells'],
  ['item', 'Item', 'Items', 'equipment', 'items'],
  ['feat', 'Feat', 'Feats', 'feats', 'feats'],
  ['class', 'Class', 'Classes', 'class-paths', 'classes'],
  ['subclass', 'Subclass', 'Subclasses', 'class-paths', 'subclasses'],
  ['race', 'Species', 'Species', 'origins', 'species'],
  ['subrace', 'Subspecies', 'Subspecies', 'origins', 'subspecies'],
  ['background', 'Background', 'Backgrounds', 'origins', 'backgrounds'],
  ['optionalfeature', 'Class option', 'Class Options', 'class-options', 'class-options'],
  ['magicvariant', 'Magic variant', 'Magic Variants', 'equipment', 'magic-variants'],
  ['monster', 'Creature', 'Creatures', 'creatures', 'creatures'],
  ['psionic', 'Psionic entry', 'Psionics', 'psionics', 'psionics'],
] as const

export function getPackContentFamilies(document: Record<string, unknown>) {
  return homebrewPackFamilies.flatMap(([family, , label, theme, route]) => {
    const rows = document[family]
    const count = Array.isArray(rows)
      ? rows.filter((row) => row && typeof row === 'object' && !Array.isArray(row)).length
      : 0
    return count ? [{ family, label, theme, route, count }] : []
  })
}
