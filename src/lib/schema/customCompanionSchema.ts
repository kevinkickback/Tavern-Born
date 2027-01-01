import { z } from 'zod'
import { ABILITY_CATALOG_FALLBACK, SKILL_CATALOG_FALLBACK } from '@/lib/5etools/rulesetMetadata'
import { type CompanionPresetId, isCompanionPresetId } from './companionPresetIds'
import { COMPANION_NAME_MAX_LENGTH, COMPANION_NOTES_MAX_LENGTH } from './companionTextLimits'

export const CUSTOM_COMPANION_SIZES = {
  T: 'Tiny',
  S: 'Small',
  M: 'Medium',
  L: 'Large',
  H: 'Huge',
  G: 'Gargantuan',
} as const

export const SELECTABLE_MANUAL_COMPANION_TYPES = {
  familiar: 'Familiar',
  mount: 'Mount',
  pet: 'Pet',
  follower: 'NPC Companion',
} as const

export const MANUAL_COMPANION_TYPES = {
  ...SELECTABLE_MANUAL_COMPANION_TYPES,
  hireling: SELECTABLE_MANUAL_COMPANION_TYPES.follower,
  sidekick: 'Companion',
  custom: 'Companion',
} as const

export type ManualCompanionType = keyof typeof MANUAL_COMPANION_TYPES
export type SelectableManualCompanionType = keyof typeof SELECTABLE_MANUAL_COMPANION_TYPES

export function getSelectableManualCompanionType(
  type?: ManualCompanionType,
): SelectableManualCompanionType | undefined {
  if (type === 'hireling') return 'follower'
  if (type === 'custom' || type === 'sidekick') return undefined
  return type
}
export const MAX_CUSTOM_COMPANIONS = 20
const referenceNameMaxLength = 160
const referenceSourceMaxLength = 128
export const COMPANION_SPELL_PROFILE_ID_MAX_LENGTH = 250
export const COMPANION_SUMMON_FORM_MAX_LENGTH = 160
// Form keys nest two normalized reference tuples inside JSON, plus profile/form text.
// A code unit needs at most seven characters after both JSON escapes (six for plain text).
const formKeyMaxLength =
  7 * 2 * (referenceNameMaxLength + referenceSourceMaxLength) +
  6 * (COMPANION_SPELL_PROFILE_ID_MAX_LENGTH + COMPANION_SUMMON_FORM_MAX_LENGTH) +
  128
export const MAX_COMPANION_RULES_PER_SECTION = 20
export const COMPANION_RULE_NAME_MAX_LENGTH = 100
export const COMPANION_RULE_DESCRIPTION_MAX_LENGTH = 2000
export const MAX_COMPANION_STAT_ENTRIES = 30
export const COMPANION_STAT_ENTRY_MAX_LENGTH = 120
export const COMPANION_MOVEMENT_MODES = ['walk', 'climb', 'fly', 'swim', 'burrow'] as const
export const DRAKE_ESSENCES = ['acid', 'cold', 'fire', 'lightning', 'poison'] as const
export const COMPANION_LIST_FIELDS = {
  senses: 'Senses',
  languages: 'Languages',
  vulnerable: 'Damage vulnerabilities',
  resist: 'Damage resistances',
  immune: 'Damage immunities',
  conditionImmune: 'Condition immunities',
  gear: 'Gear',
} as const

const abilityKeys = z.enum(ABILITY_CATALOG_FALLBACK.map(({ abbreviation }) => abbreviation))
const skillKeys = z.enum(SKILL_CATALOG_FALLBACK.map(({ name }) => name))
const entryList = z
  .array(z.string().trim().min(1).max(COMPANION_STAT_ENTRY_MAX_LENGTH))
  .max(MAX_COMPANION_STAT_ENTRIES)
  .optional()
const defenseList = z
  .array(z.string().trim().min(1).max(240))
  .max(MAX_COMPANION_STAT_ENTRIES)
  .optional()
const modifier = z.number().int().min(-99).max(99).nullable()
const companionScaleInput = z.union([
  z.enum(['character-level', 'proficiency']),
  z.strictObject({
    input: z.enum(['class-level', 'casting-modifier', 'spell-attack', 'spell-save']),
    name: z.string().trim().min(1).max(80),
    source: z.string().trim().min(1).max(80),
  }),
])
const manualCompanionStatistics = z.strictObject({
  ruleset: z.enum(['2014', '2024']).optional(),
  challenge: z.string().trim().max(32).optional(),
  hitDice: z.string().trim().max(60).optional(),
  spellcastingText: z.string().trim().max(2000).optional(),
  currentHp: z.number().int().nonnegative().optional(),
  temporaryHp: z.number().int().nonnegative().optional(),
  movement: z
    .partialRecord(z.enum(COMPANION_MOVEMENT_MODES), z.number().int().nonnegative().nullable())
    .optional(),
  abilities: z.partialRecord(abilityKeys, z.number().int().min(1).max(99).nullable()).optional(),
  saveTraining: z
    .partialRecord(
      abilityKeys,
      z
        .strictObject({
          proficient: z.boolean(),
          adjustment: z.number().int().min(-200).max(200).optional(),
        })
        .refine(({ proficient, adjustment }) => proficient || adjustment === undefined),
    )
    .optional(),
  // Legacy manual saves are converted into training and an adjustment when edited.
  saves: z.partialRecord(abilityKeys, modifier).optional(),
  skillTraining: z.partialRecord(skillKeys, z.boolean()).optional(),
  skills: z.partialRecord(skillKeys, modifier).optional(),
  senses: entryList,
  languages: entryList,
  vulnerable: defenseList,
  resist: defenseList,
  immune: defenseList,
  conditionImmune: defenseList,
  gear: entryList,
  // Read older saves without applying retired manual owner scaling.
  ownerScaling: z
    .partialRecord(z.enum(['armorClass', 'maxHp', 'walkingSpeed']), companionScaleInput)
    .optional(),
})

export type ManualCompanionStatistics = z.infer<typeof manualCompanionStatistics>

const companionRuleSchema = z.strictObject({
  name: z.string().trim().min(1).max(COMPANION_RULE_NAME_MAX_LENGTH),
  description: z.string().trim().min(1).max(COMPANION_RULE_DESCRIPTION_MAX_LENGTH),
})

const companionRulesSchema = z
  .array(companionRuleSchema)
  .max(MAX_COMPANION_RULES_PER_SECTION)
  .optional()

const companionPresetRuleChange = z.strictObject({
  originalName: companionRuleSchema.shape.name,
  replacement: companionRuleSchema.nullable(),
})
function companionRuleChanges<Change extends { originalName: string }>(schema: z.ZodType<Change>) {
  return z
    .array(schema)
    .max(MAX_COMPANION_RULES_PER_SECTION)
    .refine(
      (changes) =>
        new Set(
          changes.map((change) =>
            JSON.stringify([
              change.originalName,
              'sourceKey' in change ? change.sourceKey : undefined,
            ]),
          ),
        ).size === changes.length,
      { message: 'A preset rule can only be changed once per section.' },
    )
    .optional()
}

const companionPresetRuleChanges = companionRuleChanges(companionPresetRuleChange)
const earnedCompanionRuleChange = companionPresetRuleChange.extend({
  sourceKey: z.string().max(80).optional(),
  replacement: companionRuleSchema
    .partial()
    .refine(({ name, description }) => !!(name || description))
    .nullable(),
})

export const companionRuleFields = {
  traits: 'trait',
  actions: 'action',
  bonusActions: 'bonus',
  reactions: 'reaction',
  legendaryActions: 'legendary',
  mythicActions: 'mythic',
} as const

export type CompanionRuleSection = keyof typeof companionRuleFields

const companionRuleSectionKeys = Object.keys(companionRuleFields) as CompanionRuleSection[]

const companionStatFields = {
  creatureType: z.string().trim().min(1).max(60).optional(),
  armorClass: z.number().int().nonnegative().optional(),
  maxHp: z.number().int().nonnegative().optional(),
  walkingSpeed: z.number().int().nonnegative().optional(),
  statistics: manualCompanionStatistics.optional(),
}

export const earnedCompanionOverridesSchema = z.strictObject({
  ...companionStatFields,
  size: z.enum(['T', 'S', 'M', 'L', 'H', 'G']).optional(),
  rules: z
    .partialRecord(
      z.enum(companionRuleSectionKeys),
      z.strictObject({
        added: companionRulesSchema,
        edits: companionRuleChanges(earnedCompanionRuleChange),
      }),
    )
    .optional(),
})

export type EarnedCompanionOverrides = z.infer<typeof earnedCompanionOverridesSchema>
export type EarnedCompanionRuleEdit = z.infer<typeof earnedCompanionRuleChange>

export const companionCreatureReferenceSchema = z.strictObject({
  name: z.string().trim().min(1).max(referenceNameMaxLength),
  source: z.string().trim().min(1).max(referenceSourceMaxLength),
})
export type CompanionCreatureReference = z.infer<typeof companionCreatureReferenceSchema>
export const COMPANION_SPIRIT_TYPES = ['celestial', 'fey', 'fiend'] as const
export const BATTLE_FAMILIAR_FORMS = ['Brute', 'Flyer', 'Stalker'] as const
export const companionSpellSetupSchema = z.strictObject({
  spell: companionCreatureReferenceSchema,
  profileId: z.string().trim().min(1).max(COMPANION_SPELL_PROFILE_ID_MAX_LENGTH),
  level: z.number().int().min(1).max(9),
  castMode: z.enum(['feature', 'shared', 'pact']).optional(),
  battleForm: z.enum(BATTLE_FAMILIAR_FORMS).optional(),
  summonForm: z.string().trim().min(1).max(COMPANION_SUMMON_FORM_MAX_LENGTH).optional(),
  summonVariant: z.literal(true).optional(),
  summonResistance: z.string().trim().min(1).max(30).optional(),
  spirit: z.enum([...COMPANION_SPIRIT_TYPES, 'undead']).optional(),
  familiarOptions: z
    .strictObject({
      elemental: z.enum(['acid', 'cold', 'fire', 'lightning', 'thunder']).optional(),
      otherworldly: z.enum(['necrotic', 'poison', 'psychic', 'radiant', 'thunder']).optional(),
      chainMovement: z.enum(['fly', 'swim']).optional(),
    })
    .optional(),
  language: z.string().trim().min(1).max(80).optional(),
  quantity: z.number().int().min(1).max(14).optional(),
  undeadSpellbook: z.literal(true).optional(),
  undeadUpcast: z.literal(true).optional(),
})
export type CompanionSpellSetup = z.infer<typeof companionSpellSetupSchema>
export const battleFamiliarSetupSchema = companionSpellSetupSchema
  .extend({
    overrides: earnedCompanionOverridesSchema.optional(),
    printInPdf: z.boolean().optional(),
  })
  .refine(
    ({
      spell,
      battleForm,
      castMode,
      level,
      spirit,
      familiarOptions,
      quantity,
      language,
      summonForm,
      summonVariant,
      summonResistance,
      undeadSpellbook,
      undeadUpcast,
    }) =>
      spell.name === 'Battle Familiar' &&
      spell.source === 'AU' &&
      !!battleForm &&
      !!castMode &&
      level >= 2 &&
      !!spirit &&
      spirit !== 'undead' &&
      !familiarOptions &&
      !quantity &&
      !language &&
      !summonForm &&
      !summonVariant &&
      !summonResistance &&
      !undeadSpellbook &&
      !undeadUpcast,
    'Choose a form and valid casting mode for Battle Familiar.',
  )
export type BattleFamiliarSetup = z.infer<typeof battleFamiliarSetupSchema>
const snapshotEntries = z.array(z.json()).optional()
const snapshotRules = z
  .array(
    z.strictObject({
      name: z.string().optional(),
      entries: snapshotEntries,
    }),
  )
  .optional()
const snapshotNumberOrText = z.union([z.number(), z.string()])
export const SAVED_CHARACTER_SNAPSHOT_SOURCE = 'Saved character'
const companionSnapshotFields = z.strictObject({
  ...companionCreatureReferenceSchema.shape,
  size: z.array(z.string()).optional(),
  type: z.string().optional(),
  cr: snapshotNumberOrText.optional(),
  pb: z.number().int().nonnegative().optional(),
  hp: z.strictObject({ average: z.number().int().nonnegative() }),
  ac: snapshotEntries,
  speed: z.record(z.string(), z.json()).optional(),
  str: z.number().optional(),
  dex: z.number().optional(),
  con: z.number().optional(),
  int: z.number().optional(),
  wis: z.number().optional(),
  cha: z.number().optional(),
  save: z.record(z.string(), z.json()).optional(),
  saveProficiencies: z.array(z.string()).optional(),
  skill: z.record(z.string(), z.json()).optional(),
  skillProficiencies: z.array(skillKeys).optional(),
  passive: snapshotNumberOrText.optional(),
  alignment: snapshotEntries,
  senses: snapshotEntries,
  languages: snapshotEntries,
  immune: snapshotEntries,
  resist: snapshotEntries,
  vulnerable: snapshotEntries,
  conditionImmune: snapshotEntries,
  trait: snapshotRules,
  action: snapshotRules,
  bonus: snapshotRules,
  reaction: snapshotRules,
  legendary: snapshotRules,
  mythic: snapshotRules,
  spellcasting: snapshotEntries,
})
export const companionSnapshotSchema = companionSnapshotFields.refine(
  (snapshot) => JSON.stringify(snapshot).length <= 32000,
  'The companion snapshot is too large.',
)
export type CompanionSnapshot = z.infer<typeof companionSnapshotSchema>

const companionPresetRuleEdits = z.strictObject({
  preset: z.custom<CompanionPresetId>(isCompanionPresetId, 'Unknown companion preset.'),
  actions: companionPresetRuleChanges,
  traits: companionPresetRuleChanges,
})

export type CompanionPresetRuleEdits = z.infer<typeof companionPresetRuleEdits>

const manualCompanionSheet = z.strictObject({
  size: z.enum(['T', 'S', 'M', 'L', 'H', 'G']),
  ...companionStatFields,
  actions: companionRulesSchema,
  traits: companionRulesSchema,
  presetRuleEdits: companionPresetRuleEdits.optional(),
  rules: earnedCompanionOverridesSchema.shape.rules,
})
export type ManualCompanionSheet = z.infer<typeof manualCompanionSheet>

export const customCompanionSchema = z
  .strictObject({
    id: z.uuid().transform((id) => id.toLowerCase()),
    name: z.string().trim().min(1).max(COMPANION_NAME_MAX_LENGTH),
    notes: z.string().trim().min(1).max(COMPANION_NOTES_MAX_LENGTH).optional(),
    companionType: z.enum(Object.keys(MANUAL_COMPANION_TYPES) as ManualCompanionType[]).optional(),
    preset: z
      .custom<CompanionPresetId>(isCompanionPresetId, 'Unknown companion preset.')
      .optional(),
    bestiary: companionCreatureReferenceSchema.optional(),
    spellSetup: companionSpellSetupSchema.optional(),
    battleFamiliar: battleFamiliarSetupSchema.optional(),
    snapshot: companionSnapshotSchema.optional(),
    snapshotCharacterId: z.string().min(1).max(180).optional(),
    rulesBasis: z.enum(['2014', '2024']).optional(),
    formEdits: z.record(z.string().min(1).max(formKeyMaxLength), manualCompanionSheet).optional(),
    ...manualCompanionSheet.shape,
  })
  .refine(
    ({ battleFamiliar, spellSetup }) =>
      !battleFamiliar ||
      (spellSetup?.spell.name === 'Find Familiar' &&
        ['PHB', 'XPHB'].includes(spellSetup.spell.source)),
    { message: 'An empowered familiar needs a Find Familiar setup.', path: ['battleFamiliar'] },
  )
  .refine(({ preset, bestiary, snapshot }) => !preset || (!bestiary && !snapshot), {
    message: 'Choose one companion stat block.',
    path: ['bestiary'],
  })
  .refine(
    ({ snapshot, snapshotCharacterId, bestiary, spellSetup }) =>
      (!snapshot && !snapshotCharacterId) ||
      (!!snapshot &&
        spellSetup?.spell.name.toLowerCase() === 'simulacrum' &&
        ['phb', 'xphb'].includes(spellSetup.spell.source.toLowerCase()) &&
        (snapshotCharacterId
          ? !bestiary && snapshot.source === SAVED_CHARACTER_SNAPSHOT_SOURCE
          : snapshot.name.toLowerCase() === bestiary?.name.toLowerCase() &&
            snapshot.source.toLowerCase() === bestiary?.source.toLowerCase())),
    { message: 'A snapshot must match its selected Simulacrum subject.', path: ['snapshot'] },
  )
  .refine(({ formEdits }) => !formEdits || Object.keys(formEdits).length <= 30, {
    message: 'A companion can store edits for up to 30 additional forms.',
    path: ['formEdits'],
  })
  .refine(
    ({ companionType, creatureType }) => companionType !== undefined || creatureType !== undefined,
    {
      message: 'A companion type is required.',
      path: ['companionType'],
    },
  )
