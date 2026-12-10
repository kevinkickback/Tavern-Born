import { getCharacterSheetTemplate, resolveSpellSheetStyle } from './characterSheetTemplates'
import type { CharacterSheetViewModel } from './characterSheetViewModel'
import type { CharacterSheetPageOptions, CharacterSheetTemplateId, SpellSheetStyle } from './types'

/** User choices override content-based defaults without changing the character. */
export function getOptionalCharacterSheetPages(
  viewModel: CharacterSheetViewModel,
  templateId: CharacterSheetTemplateId,
  choices: CharacterSheetPageOptions = {},
  spellSheetStyle?: SpellSheetStyle,
) {
  const defaults: Required<CharacterSheetPageOptions> = {
    spells:
      viewModel.spellcastingDetails.some(
        (detail) => detail.maxSpellLevel > 0 || (detail.cantripLimit ?? 0) > 0,
      ) ||
      viewModel.spellcastingSources.some((source) => source.sourceType === 'racial') ||
      viewModel.spellRows.length > 0 ||
      viewModel.character.spells.spellProfiles.some(
        (profile) =>
          (profile.type === 'class' &&
            !viewModel.unearnedClassSpellProfiles.includes(profile.id) &&
            !viewModel.noncastingClassSpellProfiles.includes(profile.id) &&
            !viewModel.spellcastingDetails.some((detail) => detail.profileId === profile.id)) ||
          (profile.choices?.length ?? 0) > 0,
      ),
    companion: viewModel.companions.some((companion) => !companion.referenceOnly),
    companionReferences: false,
    notes: getCharacterSheetTemplate(templateId).id === '2014-custom',
  }
  const template = getCharacterSheetTemplate(templateId)
  const options = template.optionalPages ?? []
  const pages =
    template.edition === '2024' &&
    resolveSpellSheetStyle(templateId, spellSheetStyle) !== 'built-in'
      ? [{ id: 'spells' as const, label: 'Spellcasting page' }, ...options]
      : options
  const eligible = pages.map((page) => ({
    ...page,
    included: choices[page.id] ?? defaults[page.id],
  }))
  if (
    pages.some((page) => page.id === 'companion') &&
    viewModel.companions.some((companion) => companion.referenceOnly)
  ) {
    eligible.push({
      id: 'companionReferences',
      label: 'Companion feature references',
      included: choices.companionReferences === true,
    })
  }
  return eligible
}
