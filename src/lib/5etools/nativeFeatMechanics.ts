import { z } from 'zod'
import type { Feat5e } from '@/types/5etools'
import { isArcanaCastingFeat } from './arcanaFeatSpellRules'
import { isSupportedClassicFixedBackgroundFeat } from './classicBackgroundFeatRules'
import { getCoreFeatSpellKind } from './coreFeatSpellRules'
import { createDeclaredFeatSchema } from './declaredFeatSchema'
import { getFeatOptionalFeatureKind } from './featOptionalFeatureRules'
import { hasAuditedFeatProficiencyTarget } from './featProficiencyRules'
import { isSkilledFeatTarget } from './featSkillRules'
import { isInheritedFeatSpellPrinting } from './inheritedFeatSpellRules'
import { projectNativeRuleRow } from './nativeRuleProjection'
import { isRevisedWeaponMaster } from './revisedWeaponMasterRules'
import { isSourcePage } from './sourceCitation'

const identity = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[^|\s](?:[^|\r\n]*[^|\s])?$/)
const schema = createDeclaredFeatSchema({
  name: identity.refine((name) => !(name.trim().toLowerCase() in Object.prototype)),
  source: identity,
  page: z.custom<import('@/types/5etools').SourcePage>(isSourcePage).optional(),
  entries: z.array(z.unknown()).min(1).max(32),
})
// Presentation metadata cannot add mechanics; every other unknown field remains outside this bounded route.
const presentation = new Set([
  'srd',
  'srd52',
  'basicRules',
  'basicRules2024',
  'hasFluff',
  'hasFluffImages',
  'otherSources',
  'reprintedAs',
  'isReprinted',
  'legacy',
  'edition',
  'fluff',
  'fluffEntries',
])

export function prepareNativeFeatMechanics(row: Feat5e): Feat5e {
  // Registration reserves the printing even when its current specialized rule fails validation.
  if (
    !row ||
    typeof row.name !== 'string' ||
    typeof row.source !== 'string' ||
    row.sourceIdentityConflict ||
    getCoreFeatSpellKind(row) ||
    getFeatOptionalFeatureKind(row) ||
    hasAuditedFeatProficiencyTarget(row) ||
    isSkilledFeatTarget(row) ||
    isRevisedWeaponMaster(row) ||
    isInheritedFeatSpellPrinting(row.name, row.source) ||
    isArcanaCastingFeat(row.name, row.source) ||
    isSupportedClassicFixedBackgroundFeat(row.name, row.source)
  )
    return row
  const fields = Object.fromEntries(
    Object.entries(projectNativeRuleRow('rules', row) as Record<string, unknown>).filter(
      ([key]) => !presentation.has(key),
    ),
  )
  return schema.safeParse(fields).success ? { ...row, declaredFeatMechanics: true } : row
}
