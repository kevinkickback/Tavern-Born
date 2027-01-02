import type {
  Class5e,
  ClassFeatureReference,
  OptFeatureProg,
  Subclass5e,
  SubclassFeatureReference,
} from '@/types/5etools'
import type {
  ChoiceOptionEntityType,
  ClassChoiceDiagnostic,
  NormalizedCharacterChoice,
  NormalizedCharacterChoiceKind,
  NormalizedChoiceOptionFilter,
  NormalizedChoiceOptionReference,
} from '@/types/classRules'
import { BLESSED_STRIKES_TARGET, getBlessedStrikesOptionBlock } from './blessedStrikesSource'
import { type ParsedFilterTag, parseFilterTags } from './choiceFilterTags'
import {
  getNormalizedClassChoiceId as buildChoiceId,
  normalizedChoiceIdPart as normalizedIdPart,
} from './classChoiceId'
import {
  getConflictingFeatProgressionNames,
  getFeatProgressionCounts,
  getFeatProgressionIssue,
} from './classFeatProgression'
import {
  decodeClassFeatureReference,
  decodeSubclassFeatureReference,
  getClassFeatureIdentity,
  getClassFeatureReferenceLevel,
  getSubclassFeatureIdentity,
  getSubclassFeatureReferenceLevel,
} from './classFeatureIdentity'
import { getClassFeatureOptionBlocks, readOptionalFeatureReference } from './classFeatureOptions'
import { normalizeClassProficiencyChoices } from './classProficiencyChoices'
import {
  EPIC_BOON_LEVEL,
  getEpicBoonAdvancementReference,
  hasEpicBoonAdvancementReference,
  isEpicBoonAdvancement,
  isEpicBoonFeatureReference,
  isRevisedEpicBoonOwner,
} from './epicBoonAdvancement'
import { normalizeFavoredEnemyChoices } from './favoredEnemyChoices'
import { normalizeFeatureTableChoices } from './featureTableOptions'
import { getFeatureVariantMetadata } from './featureVariantMetadata'
import { getFilteredFeatAlternative } from './filteredFeatAlternative'
import {
  getNativeSubclassIntroFeature,
  isInheritedFighterSubclass,
} from './nativeSubclassFeatureSource'
import { normalizeNaturalExplorerChoices } from './naturalExplorerChoices'
import { DEFT_EXPLORER_TARGET } from './naturalExplorerIdentity'
import { normalizePsionicChoices } from './psionicChoices'
import { PSIONIC_ROOT_TARGET } from './psionicIdentity'
import { normalizeRequiredSetupDiagnostics } from './requiredSetupDiagnostics'
import { normalizeStormAuraChoices } from './stormAuraChoices'
import { isStormEnvironmentGroupTarget } from './stormAuraSource'
import {
  getSubclassProficiencyDiagnostics,
  normalizeSubclassProficiencyChoices,
} from './subclassProficiencyChoices'
import { collectUnconditionalFeatureReferences } from './unconditionalFeatureReferences'

interface ChoiceNormalizationResult {
  choices: NormalizedCharacterChoice[]
  diagnostics: ClassChoiceDiagnostic[]
}

type ChoiceFeatureReference = ClassFeatureReference | SubclassFeatureReference
type ChoiceOwner = NormalizedCharacterChoice['owner']

function classChoiceOwner(classData: Pick<Class5e, 'name' | 'source'>): ChoiceOwner {
  return { type: 'class', name: classData.name, source: classData.source }
}

function subclassChoiceOwner(
  classData: Pick<Class5e, 'name' | 'source'>,
  subclass: Pick<Subclass5e, 'name' | 'source'>,
): ChoiceOwner {
  return {
    type: 'subclass',
    name: classData.name,
    source: classData.source,
    subclassName: subclass.name,
    subclassSource: subclass.source,
  }
}

const LEVEL_COUNT = 20
const COUNT_WORDS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : undefined
}

function getReferenceLevel(
  ref: ChoiceFeatureReference,
  kind: 'class' | 'subclass',
): number | undefined {
  return kind === 'subclass'
    ? getSubclassFeatureReferenceLevel(ref)
    : getClassFeatureReferenceLevel(ref)
}

/** No-UID producers retain materialized target identity, independently of the selected owner. */
function declarationSourceUid(ref: ChoiceFeatureReference, kind: 'class' | 'subclass'): string {
  if (typeof ref.ref === 'string' && ref.ref.trim()) return ref.ref
  const level = getReferenceLevel(ref, kind)
  if (!level || !ref.feature) return ''
  const materialized = {
    ...ref.feature,
    ...Object.fromEntries(
      Object.entries(ref).filter(([, value]) => value !== undefined && value !== null),
    ),
    level,
    source: ref.source ?? ref.feature.source,
  }
  const target =
    kind === 'subclass'
      ? getSubclassFeatureIdentity(materialized)
      : getClassFeatureIdentity(materialized)
  return target?.slice(target.indexOf('|') + 1) ?? ''
}

function countsFromLevel(level: number, count: number): number[] {
  return Array.from({ length: LEVEL_COUNT }, (_, index) => (index + 1 >= level ? count : 0))
}

export function normalizeProgression(progression: OptFeatureProg['progression']): number[] {
  if (Array.isArray(progression)) {
    return Array.from({ length: LEVEL_COUNT }, (_, index) => {
      const value = progression[index]
      return typeof value === 'number' && Number.isFinite(value)
        ? Math.max(0, Math.trunc(value))
        : 0
    })
  }

  let current = 0
  return Array.from({ length: LEVEL_COUNT }, (_, index) => {
    const raw = progression[String(index + 1)]
    if (typeof raw === 'number' && Number.isFinite(raw)) current = Math.max(0, Math.trunc(raw))
    return current
  })
}

function parseClassFeatureReference(value: string): NormalizedChoiceOptionReference | undefined {
  const target = decodeClassFeatureReference(value)
  if (!getClassFeatureIdentity(target)) return undefined
  return {
    entityType: 'classFeature',
    name: target.name,
    source: target.source,
    ref: value,
  }
}

function parseSubclassFeatureReference(value: string): NormalizedChoiceOptionReference | undefined {
  const target = decodeSubclassFeatureReference(value)
  if (!getSubclassFeatureIdentity(target)) return undefined
  return {
    entityType: 'subclassFeature',
    name: target.name,
    source: target.source,
    ref: value,
  }
}

function parseNamedEntityReference(
  value: string,
  entityType: Exclude<ChoiceOptionEntityType, 'classFeature' | 'subclassFeature'>,
  fallbackSource: string,
): NormalizedChoiceOptionReference | undefined {
  const [rawName, rawSource] = value.split('|')
  const name = rawName?.trim()
  if (!name) return undefined
  return {
    entityType,
    name,
    source: rawSource?.trim() || fallbackSource,
  }
}

function getOptionReference(
  value: unknown,
  fallbackSource: string,
): NormalizedChoiceOptionReference | undefined {
  const entry = asRecord(value)
  if (!entry) return undefined
  if (typeof entry.classFeature === 'string') {
    return parseClassFeatureReference(entry.classFeature)
  }
  if (typeof entry.subclassFeature === 'string') {
    return parseSubclassFeatureReference(entry.subclassFeature)
  }
  if (typeof entry.optionalfeature === 'string') {
    return readOptionalFeatureReference(entry.optionalfeature)
  }
  if (typeof entry.feat === 'string') {
    return parseNamedEntityReference(entry.feat, 'feat', fallbackSource)
  }
  if (typeof entry.item === 'string') {
    return parseNamedEntityReference(entry.item, 'item', fallbackSource)
  }
  if (typeof entry.creature === 'string') {
    return parseNamedEntityReference(entry.creature, 'creature', fallbackSource)
  }
  if (typeof entry.name === 'string' && entry.name.trim()) {
    return {
      entityType: 'classFeature',
      name: entry.name.trim(),
      source: typeof entry.source === 'string' ? entry.source : fallbackSource,
    }
  }
  return undefined
}

function choiceNameStem(value: string): string {
  return normalizedIdPart(value)
    .replace(/-options?$/, '')
    .replace(/s$/, '')
}

function collectOptionBlocks(value: unknown, blocks: Record<string, unknown>[]) {
  blocks.push(...getClassFeatureOptionBlocks(value).map(({ block }) => block))
}

function isProgressionBackedOptionBlock(
  featureName: string,
  options: readonly NormalizedChoiceOptionReference[],
  progressions: readonly OptFeatureProg[],
): boolean {
  if (options.length === 0 || options.some((option) => option.entityType !== 'optionalFeature')) {
    return false
  }
  const featureStem = choiceNameStem(featureName)
  const nameMatches = progressions.filter(
    (progression) => choiceNameStem(progression.name) === featureStem,
  )
  if (nameMatches.length === 1) return true
  return false
}

function getFeatureText(ref: ClassFeatureReference): string {
  try {
    return JSON.stringify(ref.feature?.entries ?? '', (key, value) =>
      key === 'feature' ? undefined : value,
    )
  } catch {
    return ''
  }
}

function visitFeatureRecords(
  value: unknown,
  visitor: (record: Record<string, unknown>) => void,
): void {
  if (Array.isArray(value)) {
    value.forEach((entry) => {
      visitFeatureRecords(entry, visitor)
    })
    return
  }
  const record = asRecord(value)
  if (!record) return
  visitor(record)
  if (Array.isArray(record.entries)) visitFeatureRecords(record.entries, visitor)
}

function getTableMinimumClassLevel(table: Record<string, unknown>, fallbackLevel: number): number {
  const caption = typeof table.caption === 'string' ? table.caption : ''
  const parsed = /\bLevel\s+(\d+)\+/i.exec(caption)?.[1]
  return parsed ? Number.parseInt(parsed, 10) : fallbackLevel
}

function getFeatureTableRules(ref: ClassFeatureReference): {
  options: NormalizedChoiceOptionReference[]
  tags: ParsedFilterTag[]
} {
  const options = new Map<string, NormalizedChoiceOptionReference>()
  const tags: ParsedFilterTag[] = []
  const fallbackLevel = getClassFeatureReferenceLevel(ref)
  if (fallbackLevel === undefined) return { options: [], tags: [] }
  visitFeatureRecords(ref.feature?.entries, (table) => {
    if (table.type !== 'table' || !Array.isArray(table.rows)) return
    const minimumClassLevel = getTableMinimumClassLevel(table, fallbackLevel)
    const text = JSON.stringify(table.rows)
    tags.push(
      ...parseFilterTags(text).map((tag) => ({
        ...tag,
        filter: { ...tag.filter, minimumClassLevel },
      })),
    )
    for (const match of text.matchAll(/\{@item\s+([^|}]+)(?:\|([^|}]*))?(?:\|[^}]*)?}/gi)) {
      const name = match[1]?.trim()
      if (!name) continue
      const source = match[2]?.trim() || ref.source
      const option = { entityType: 'item' as const, name, source, minimumClassLevel }
      const key = `${normalizedIdPart(name)}|${normalizedIdPart(source ?? '')}`
      if (minimumClassLevel < (options.get(key)?.minimumClassLevel ?? Infinity))
        options.set(key, option)
    }
  })
  return { options: [...options.values()], tags }
}

function toSearchableText(text: string): string {
  return text
    .replace(/\{@[^\s}]+\s+([^|}]+)(?:\|[^}]*)?}/g, '$1')
    .replace(/[{}"\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function inferReplacement(text: string): NormalizedCharacterChoice['replacement'] {
  const searchableText = toSearchableText(text)
  if (
    /finish (?:a|the) long rest/i.test(searchableText) &&
    /\b(?:change|replace|summon (?:a )?different)\b/i.test(searchableText)
  ) {
    return {
      cadence: 'long-rest',
      maximumPerEvent: /\b(?:change|replace) (?:one|a|an)\b/i.test(searchableText) ? 1 : 'all',
    }
  }
  if (
    /whenever you reach a level in this class that grants the ability score improvement feature/i.test(
      searchableText,
    ) &&
    /\breplace\b/i.test(searchableText)
  ) {
    return {
      cadence: 'asi-level',
      maximumPerEvent: /\breplace (?:one|a|an)\b/i.test(searchableText) ? 1 : 'all',
    }
  }
  if (
    /\b(?:whenever|each time) you gain (?:a|an|another) [^.]{0,120}\blevel\b/i.test(
      searchableText,
    ) &&
    /\b(?:change|replace)\b/i.test(searchableText)
  ) {
    return {
      cadence: 'class-level',
      maximumPerEvent: /\b(?:change|replace) (?:one|a|an)\b/i.test(searchableText) ? 1 : 'all',
    }
  }
  if (
    /\b(?:each time|whenever) you learn a new [^.]+, you can also replace one\b/i.test(
      searchableText,
    )
  )
    return { cadence: 'choice-gain', maximumPerEvent: 1 }
  return { cadence: 'never' }
}

function hasFilteredSelectionIntent(text: string, labels: readonly string[]): boolean {
  const searchableText = toSearchableText(text)
  const countWords = Object.keys(COUNT_WORDS).join('|')
  if (
    new RegExp(`\\b(?:choose|select|learn|pick)\\s+(?:a|an|\\d+|${countWords})\\s+[a-z]`, 'i').test(
      searchableText,
    )
  ) {
    return true
  }
  return labels.some((label) => {
    const escapedLabel = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(
      `\\b(?:gain|choose|select|learn|pick|replace)\\s+(?:(?:a|an|one|another|any|\\d+|${countWords})\\s+)?${escapedLabel}\\b`,
      'i',
    ).test(searchableText)
  })
}

function filtersSameProgressionFamily(
  progression: NormalizedCharacterChoice,
  filter: NormalizedChoiceOptionFilter,
): boolean {
  if (progression.source.kind !== 'optional-feature-progression') {
    return false
  }
  if (progression.optionFilter?.entityType !== filter.entityType) return false
  const overlaps = (left: readonly string[] | undefined, right: readonly string[]) => {
    const values = new Set((left ?? []).map((value) => value.toLowerCase()))
    return right.some((value) => values.has(value.toLowerCase()))
  }
  const candidateFilters = [filter, ...(filter.anyOf ?? [])]
  return candidateFilters.some(
    (candidate) =>
      overlaps(progression.optionFilter?.featureTypes, candidate.featureTypes ?? []) ||
      overlaps(progression.optionFilter?.categories, candidate.categories ?? []),
  )
}

function choiceKindForEntity(entityType: ChoiceOptionEntityType): NormalizedCharacterChoiceKind {
  if (entityType === 'classFeature') return 'class-feature'
  if (entityType === 'subclassFeature') return 'subclass-feature'
  if (entityType === 'optionalFeature') return 'optional-feature'
  if (entityType === 'featureOption') return 'feature-option'
  return entityType
}

function parsePositiveCount(value: string): number | undefined {
  const numeric = Number.parseInt(value, 10)
  const count = Number.isNaN(numeric) ? COUNT_WORDS[value.toLowerCase()] : numeric
  return count && count > 0 ? count : undefined
}

function inferFilteredChoiceCount(text: string, label: string): number | undefined {
  const escapedLabel = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const searchableText = toSearchableText(text)
  if (
    new RegExp(
      `\\b(?:gain|choose|select|learn|pick)\\s+(?:a|an|one)\\s+${escapedLabel}\\b`,
      'i',
    ).test(searchableText)
  ) {
    return 1
  }
  const countWords = Object.keys(COUNT_WORDS).join('|')
  const match = new RegExp(
    `\\b(\\d+|${countWords})\\s+(?:kinds?\\s+of\\s+)?${escapedLabel}\\b[^.]{0,160}\\bof your choice\\b`,
    'i',
  ).exec(searchableText)
  if (match?.[1]) return parsePositiveCount(match[1])
  const leadingSelection = new RegExp(
    `\\b(?:choose|select|learn|pick)\\s+(a|an|\\d+|${countWords})\\s+(?:(?:types?|kinds?)\\s+of\\s+)?[a-z]`,
    'i',
  ).exec(searchableText)
  return leadingSelection?.[1] ? parsePositiveCount(leadingSelection[1]) : undefined
}

export function inferSelectionCounts(text: string, level: number, initialCount: number): number[] {
  const gains = new Map<number, number>([[level, initialCount]])
  const searchableText = toSearchableText(text)
  for (const match of searchableText.matchAll(
    /\bwhen you reach ([^.]{0,80}?) level\b[^.]{0,180}\b(?:choose|select|learn|pick) another\b/gi,
  )) {
    for (const rawLevel of match[1]?.matchAll(/\d+/g) ?? []) {
      const parsedLevel = Number.parseInt(rawLevel[0], 10)
      if (parsedLevel > level && parsedLevel <= LEVEL_COUNT) {
        gains.set(parsedLevel, (gains.get(parsedLevel) ?? 0) + 1)
      }
    }
  }
  let count = 0
  return Array.from({ length: LEVEL_COUNT }, (_, index) => {
    count += gains.get(index + 1) ?? 0
    return count
  })
}

function mergeFilters(tags: readonly ParsedFilterTag[]): NormalizedChoiceOptionFilter | undefined {
  if (tags.some((tag) => tag.extendSourceDefaults)) return undefined
  const entityType = tags[0]?.entityType
  if (!entityType || tags.some((tag) => tag.entityType !== entityType)) return undefined
  const filters = [...new Map(tags.map((tag) => [JSON.stringify(tag.filter), tag.filter])).values()]
  if (filters.length === 1) return filters[0]
  return { entityType, anyOf: filters }
}

function addChoiceContext(
  filter: NormalizedChoiceOptionFilter,
  text: string,
): NormalizedChoiceOptionFilter {
  if (filter.entityType !== 'item') return filter

  const searchableText = toSearchableText(text)
  const requiresProficiency = /\bwith which you (?:have|gain) proficiency\b/i.test(searchableText)
  const requiresMastery = /\bweapon mastery properties\b/i.test(searchableText)
  return {
    ...filter,
    ...(requiresProficiency ? { requiresProficiency: true } : {}),
    ...(requiresMastery ? { requiresMastery: true } : {}),
  }
}

function getFeatureVariant(
  ref: ChoiceFeatureReference,
): NormalizedCharacterChoice['featureVariant'] | undefined {
  return getFeatureVariantMetadata(ref.feature)
}

function getFeatureSource(ref: ChoiceFeatureReference, fallbackSource: string): string {
  const featureSource = typeof ref.feature?.source === 'string' ? ref.feature.source.trim() : ''
  const referenceSource = typeof ref.source === 'string' ? ref.source.trim() : ''
  return featureSource || referenceSource || fallbackSource
}

function ownedFeature(owner: ChoiceOwner, ref: ChoiceFeatureReference): ChoiceOwner {
  return {
    ...owner,
    featureName: ref.name,
    featureSource: getFeatureSource(ref, owner.source),
  }
}

function choiceDiagnostic(
  owner: ChoiceOwner,
  ref: ChoiceFeatureReference,
  level: number,
  code: ClassChoiceDiagnostic['code'],
  message: string,
): ClassChoiceDiagnostic {
  return {
    code,
    className: owner.name,
    classSource: owner.source,
    ...(owner.subclassName ? { subclassName: owner.subclassName } : {}),
    ...(owner.subclassSource ? { subclassSource: owner.subclassSource } : {}),
    featureName: ref.name,
    level,
    message,
    ...(getFeatureVariant(ref) ? { featureVariant: getFeatureVariant(ref) } : {}),
  }
}

function normalizeFeatureOptionChoices(
  classData: Pick<Class5e, 'name' | 'source'>,
  refs: readonly ChoiceFeatureReference[],
  owner: ChoiceOwner,
  missingCountPolicy: 'diagnose' | 'presentation' = 'diagnose',
  progressions: readonly OptFeatureProg[] = [],
): ChoiceNormalizationResult {
  const choices: NormalizedCharacterChoice[] = []
  const diagnostics: ClassChoiceDiagnostic[] = []

  for (const ref of refs) {
    const level = getReferenceLevel(ref, owner.type)
    const feature = ref.feature
    if (!level || !feature) continue
    if (
      owner.type === 'subclass' &&
      isStormEnvironmentGroupTarget(getSubclassFeatureIdentity(feature))
    )
      continue
    const blocks: Record<string, unknown>[] = []
    if (owner.type === 'class' && getClassFeatureIdentity(ref) === BLESSED_STRIKES_TARGET) {
      const verified = getBlessedStrikesOptionBlock(feature)
      if (verified) blocks.push(verified)
    } else {
      blocks.push(...getClassFeatureOptionBlocks(feature.entries ?? []).map(({ block }) => block))
    }

    blocks.forEach((block, blockIndex) => {
      const arms = Array.isArray(block.entries)
        ? block.entries.map((entry) =>
            getOptionReference(entry, getFeatureSource(ref, classData.source)),
          )
        : []
      if (arms.some((option) => !option)) {
        diagnostics.push(
          choiceDiagnostic(
            owner,
            ref,
            level,
            'unresolved-options',
            `Option block ${blockIndex + 1} contains an unsupported reference.`,
          ),
        )
        return
      }
      const options = arms as NormalizedChoiceOptionReference[]
      const progressionBacked = isProgressionBackedOptionBlock(ref.name, options, progressions)
      if (block.count === undefined && progressionBacked) {
        return
      }
      const rawCount = block.count
      const count =
        typeof rawCount === 'number' && Number.isSafeInteger(rawCount) && rawCount > 0
          ? rawCount
          : undefined
      if (!count) {
        // Upstream subclass data also uses count-less option blocks to group features which are
        // all granted together. Only an explicit positive count makes those blocks selectable.
        // An explicit but invalid count is still malformed and must remain diagnostic.
        if (rawCount === undefined && missingCountPolicy === 'presentation') return
        diagnostics.push(
          choiceDiagnostic(
            owner,
            ref,
            level,
            'invalid-count',
            `Option block ${blockIndex + 1} has no safe positive selection count.`,
          ),
        )
        return
      }
      if (options.length === 0) {
        diagnostics.push(
          choiceDiagnostic(
            owner,
            ref,
            level,
            'unresolved-options',
            `Option block ${blockIndex + 1} has no source-qualified option references.`,
          ),
        )
        return
      }
      const entityType = options[0]?.entityType
      if (!entityType || options.some((option) => option.entityType !== entityType)) {
        diagnostics.push(
          choiceDiagnostic(
            owner,
            ref,
            level,
            'unresolved-options',
            `Option block ${blockIndex + 1} mixes entity types and cannot form one choice.`,
          ),
        )
        return
      }

      const distinct = new Set(
        options.map((option) =>
          JSON.stringify([
            option.entityType,
            option.name.trim().toLowerCase(),
            option.source?.trim().toLowerCase(),
            option.ref?.trim().toLowerCase(),
          ]),
        ),
      )
      if (distinct.size !== options.length || count > distinct.size) {
        diagnostics.push(
          choiceDiagnostic(
            owner,
            ref,
            level,
            'unresolved-options',
            `Option block ${blockIndex + 1} needs enough distinct declared alternatives.`,
          ),
        )
        return
      }
      if (progressionBacked) return
      const label = blocks.length > 1 ? `${ref.name} ${blockIndex + 1}` : ref.name
      choices.push({
        id: buildChoiceId(owner, label, level),
        label,
        kind: choiceKindForEntity(entityType),
        owner: ownedFeature(owner, ref),
        level,
        minimumSelections: count,
        maximumSelections: count,
        selectionCountByLevel: countsFromLevel(level, count),
        options,
        repeatable: false,
        replacement: inferReplacement(getFeatureText(ref)),
        ...(getFeatureVariant(ref) ? { featureVariant: getFeatureVariant(ref) } : {}),
        source: {
          kind: 'class-feature-options',
          field: `classFeatureRefs:${declarationSourceUid(ref, owner.type)}:entries`,
        },
      })
    })
  }
  return { choices, diagnostics }
}

/** These prose-only producers qualify structured subclass progression pools. */
interface SourceProgressionOptions {
  options: NormalizedChoiceOptionReference[]
  feature?: ChoiceFeatureReference
  replacement?: NormalizedCharacterChoice['replacement']
  filter?: NormalizedChoiceOptionFilter
  counts?: readonly number[]
  fixedOptions?: NormalizedCharacterChoice['fixedOptions']
}

function getFighterProgressionOptions(
  progression: OptFeatureProg,
  owner: ChoiceOwner,
  subclass: Subclass5e | undefined,
  level: number,
  count: number,
): SourceProgressionOptions | undefined {
  if (owner.type !== 'subclass' || owner.name !== 'Fighter') return undefined
  const featureType = progression.featureType?.length === 1 ? progression.featureType[0] : undefined
  const rune = owner.subclassName === 'Rune Knight' && featureType === 'RN'
  const shot = owner.subclassName === 'Arcane Archer' && featureType === 'AS'
  const maneuvers =
    owner.subclassName === 'Battle Master' &&
    owner.source === 'XPHB' &&
    owner.subclassSource === 'XPHB' &&
    featureType === 'MV:B'
  if (!featureType || (!rune && !shot && !maneuvers)) return undefined
  if (!subclass || subclass.sourceIdentityConflict) return { options: [] }
  const inherited = isInheritedFighterSubclass(subclass)
  if ('_copy' in subclass && !inherited) return { options: [] }
  const origin = inherited ? 'PHB' : owner.source
  const introLevel = decodeSubclassFeatureReference(subclass.introFeatureRef ?? '').level
  if (introLevel !== level) return { options: [] }
  const name = rune ? 'Rune Carver' : shot ? 'Arcane Shot' : 'Combat Superiority'
  const declared = getNativeSubclassIntroFeature(owner, subclass, introLevel, name, origin)
  const feature = declared?.feature
  if (!declared || !feature || !Array.isArray(feature.entries)) return { options: [] }
  const featureRef = {
    ...decodeSubclassFeatureReference(declared.target.slice('subclass-feature|'.length)),
    name: feature.name,
    source: feature.source,
    feature,
  }
  const text = getFeatureText(featureRef)
  if (rune) {
    const clause = feature.entries.find(
      (entry): entry is string => typeof entry === 'string' && /\breplace\b/i.test(entry),
    )
    const blocks: Record<string, unknown>[] = []
    collectOptionBlocks(feature.entries, blocks)
    const [block] = blocks
    const entries =
      blocks.length === 1 && block.count === count && Array.isArray(block.entries)
        ? block.entries
        : []
    const options = entries.flatMap((entry) => {
      const option = getOptionReference(entry, feature.source ?? owner.source)
      return option?.entityType === 'optionalFeature' && option.source === owner.subclassSource
        ? [option]
        : []
    })
    return {
      feature: featureRef,
      replacement: inferReplacement(clause ?? ''),
      options: options.length === entries.length ? options : [],
    }
  }
  const tags = parseFilterTags(text).filter(
    (tag) => tag.entityType === 'optionalFeature' && tag.filter.featureTypes?.includes(featureType),
  )
  const [tag] = tags
  if (tags.length === 1 && tag.extendSourceDefaults && !tag.unsupportedClauses?.length) {
    const pool = getNativeSubclassIntroFeature(owner, subclass, introLevel, tag.label, origin)
    const poolFields = [
      'name',
      'source',
      'className',
      'classSource',
      'subclassShortName',
      'subclassSource',
      'level',
      'entries',
      'page',
      'header',
      'srd',
      'srd52',
      'basicRules',
      'basicRules2024',
    ]
    const blocks =
      pool?.feature &&
      Object.keys(pool.feature).every((field) => poolFields.includes(field)) &&
      Array.isArray(pool.entries)
        ? pool.entries.map(asRecord).filter((row) => row?.type === 'options')
        : []
    const [block] = blocks
    const entries =
      blocks.length === 1 &&
      block?.count === count &&
      Object.keys(block).length === 3 &&
      Array.isArray(block.entries)
        ? block.entries
        : []
    const options = entries.flatMap((value) => {
      const entry = asRecord(value)
      if (
        entry?.type !== 'refOptionalfeature' ||
        Object.keys(entry).length !== 2 ||
        typeof entry.optionalfeature !== 'string'
      )
        return []
      const parts = entry.optionalfeature.split('|')
      if (parts.length !== 2 || !parts[1].trim()) return []
      const option = parseNamedEntityReference(entry.optionalfeature, 'optionalFeature', '')
      return option ? [option] : []
    })
    const distinct = new Set(
      options.map((option) => `${option.name}|${option.source}`.toLowerCase()),
    )
    return {
      feature: featureRef,
      replacement: inferReplacement(text),
      options: distinct.size === entries.length ? options : [],
      filter: { ...tag.filter, restrictToListedOptions: true },
    }
  }
  const filter =
    tags.length === 1 && !tag.unsupportedClauses?.length
      ? tag.filter
      : shot && tags.length === 0 && owner.subclassSource === 'XGE'
        ? {
            entityType: 'optionalFeature' as const,
            featureTypes: [featureType],
            source: feature.source,
          }
        : undefined
  return {
    feature: featureRef,
    replacement: inferReplacement(text),
    options: [],
    filter: filter?.source ? filter : undefined,
  }
}

function getMonkDisciplineProgression(
  progression: OptFeatureProg,
  owner: ChoiceOwner,
  subclass: Subclass5e | undefined,
  level: number,
  counts: readonly number[],
): SourceProgressionOptions | undefined {
  if (
    owner.type !== 'subclass' ||
    owner.name !== 'Monk' ||
    owner.source !== 'PHB' ||
    owner.subclassSource !== 'PHB' ||
    owner.subclassName !== 'Way of the Four Elements' ||
    progression.featureType?.length !== 1 ||
    progression.featureType[0] !== 'ED'
  )
    return undefined
  const unavailable = { options: [] }
  if (!subclass || subclass.sourceIdentityConflict || '_copy' in subclass) return unavailable
  const discipline = getNativeSubclassIntroFeature(owner, subclass, level, progression.name)
  const training = getNativeSubclassIntroFeature(owner, subclass, level, 'Disciple of the Elements')
  if (!discipline?.feature || !training?.feature) return unavailable
  const blocks: Record<string, unknown>[] = []
  collectOptionBlocks(discipline.entries, blocks)
  const [block] = blocks
  if (blocks.length !== 1 || block.count !== counts[level - 1] || !Array.isArray(block.entries))
    return unavailable

  const keyOf = (option: NormalizedChoiceOptionReference) =>
    [option.name.toLowerCase(), option.source?.toLowerCase()].join('|')
  const options = new Map<string, NormalizedChoiceOptionReference>()
  const required = new Set<string>()
  for (const row of block.entries) {
    const record = asRecord(row)
    const option = getOptionReference(row, subclass.source)
    if (!record || option?.entityType !== 'optionalFeature' || options.has(keyOf(option)))
      return unavailable
    const caption = typeof record.name === 'string' ? record.name : ''
    const minimum = / \((\d+)(?:st|nd|rd|th) Level Required\)$/.exec(caption)?.[1]
    if (minimum && (Number(minimum) < level || Number(minimum) > LEVEL_COUNT)) return unavailable
    const key = keyOf(option)
    options.set(key, { ...option, ...(minimum && { minimumClassLevel: Number(minimum) }) })
    if (asRecord(record.data)?.isRequiredOption === true) required.add(key)
  }
  const fixedOptions: NonNullable<NormalizedCharacterChoice['fixedOptions']>[number][] = []
  for (const [gain, refs] of Object.entries(progression.required ?? {})) {
    const gainLevel = Number(gain)
    if (
      String(gainLevel) !== gain ||
      !Number.isInteger(gainLevel) ||
      gainLevel < level ||
      gainLevel > LEVEL_COUNT ||
      !Array.isArray(refs) ||
      !refs.length
    )
      return unavailable
    for (const uid of refs) {
      if (typeof uid !== 'string') return unavailable
      const option = parseNamedEntityReference(uid, 'optionalFeature', subclass.source)
      const key = option && keyOf(option)
      const target = key && options.get(key)
      if (!key || !target || !required.delete(key) || gainLevel < (target.minimumClassLevel ?? 1))
        return unavailable
      fixedOptions.push({ level: gainLevel, option: target })
      options.delete(key)
    }
  }
  if (required.size || !fixedOptions.length) return unavailable
  const selectable = counts.map(
    (count, index) => count - fixedOptions.filter((row) => row.level <= index + 1).length,
  )
  if (
    selectable[level - 1] < 1 ||
    selectable.some((count, index) => count < 0 || count < (selectable[index - 1] ?? 0))
  )
    return unavailable
  const feature = {
    ...decodeSubclassFeatureReference(discipline.target.slice('subclass-feature|'.length)),
    name: discipline.feature.name,
    feature: discipline.feature,
  }
  const replacement = inferReplacement(
    getFeatureText({
      ...decodeSubclassFeatureReference(training.target.slice('subclass-feature|'.length)),
      feature: training.feature,
    }),
  )
  return { options: [...options.values()], feature, replacement, counts: selectable, fixedOptions }
}

function normalizeOptionalFeatureProgressions(
  progressions: readonly OptFeatureProg[],
  refs: readonly ChoiceFeatureReference[],
  owner: ChoiceOwner,
  sourceField: 'optionalfeatureProgression' | 'featProgression' = 'optionalfeatureProgression',
  subclass?: Subclass5e,
): NormalizedCharacterChoice[] {
  return progressions.flatMap((progression, index) => {
    const featureTypes = progression.featureType ?? []
    const categories = progression.category ?? []
    if (featureTypes.length === 0 && categories.length === 0) return []
    const counts = normalizeProgression(progression.progression)
    const levelIndex = counts.findIndex((count) => count > 0)
    if (levelIndex < 0) return []
    const scoped =
      getFighterProgressionOptions(
        progression,
        owner,
        subclass,
        levelIndex + 1,
        counts[levelIndex],
      ) ?? getMonkDisciplineProgression(progression, owner, subclass, levelIndex + 1, counts)
    const earnedCounts = scoped?.counts ?? counts
    const maximumSelections = Math.max(...earnedCounts)
    const featureRef =
      scoped?.feature ??
      refs.find(
        (ref) =>
          ref.name.trim().toLowerCase() === progression.name.trim().toLowerCase() ||
          featureTypes.some((type) =>
            getFeatureText(ref).toLowerCase().includes(`feature type=${type.toLowerCase()}`),
          ) ||
          categories.some((category) =>
            getFeatureText(ref).toLowerCase().includes(`category=${category.toLowerCase()}`),
          ),
      )
    let replacement =
      scoped?.replacement ?? inferReplacement(featureRef ? getFeatureText(featureRef) : '')
    if (!scoped && replacement.cadence === 'never') {
      for (const ref of refs) {
        const candidate = inferReplacement(getFeatureText(ref))
        if (candidate.cadence === 'never') continue
        const tags = parseFilterTags(getFeatureText(ref))
        if (
          tags.some(
            (tag) =>
              tag.entityType === 'optionalFeature' &&
              (tag.filter.featureTypes ?? []).some((type) =>
                featureTypes.some(
                  (progressionType) => progressionType.toLowerCase() === type.toLowerCase(),
                ),
              ),
          )
        ) {
          replacement = candidate
          break
        }
      }
    }
    return [
      {
        id: buildChoiceId(owner, progression.name, levelIndex + 1),
        label: progression.name,
        kind: categories.length > 0 ? ('feat' as const) : ('optional-feature' as const),
        owner: {
          ...owner,
          ...(scoped?.fixedOptions && subclass && { subclassShortName: subclass.shortName }),
          featureName: featureRef?.name ?? progression.name,
          featureSource: featureRef?.source ?? owner.source,
        },
        level: levelIndex + 1,
        minimumSelections: maximumSelections,
        maximumSelections,
        selectionCountByLevel: earnedCounts,
        options: scoped?.options ?? [],
        ...(scoped?.fixedOptions && { fixedOptions: scoped.fixedOptions }),
        optionFilter: scoped
          ? scoped.filter
          : categories.length > 0
            ? { entityType: 'feat' as const, categories: [...categories] }
            : { entityType: 'optionalFeature' as const, featureTypes: [...featureTypes] },
        repeatable: false,
        replacement,
        source: {
          kind: 'optional-feature-progression' as const,
          field: `${sourceField}[${index}]`,
        },
      },
    ]
  })
}

function normalizeFeatProgressions(
  row: Pick<Class5e, 'featProgression' | 'optionalfeatureProgression'>,
  refs: readonly ChoiceFeatureReference[],
  owner: ChoiceOwner,
  reservedEpicBoon?: { hasDeclaration: boolean },
): ChoiceNormalizationResult {
  const issue = getFeatProgressionIssue(row)
  const diagnostic = (name: string, message: string): ClassChoiceDiagnostic => ({
    code: 'unsupported-required-choice',
    className: owner.name,
    classSource: owner.source,
    ...(owner.subclassName && { subclassName: owner.subclassName }),
    ...(owner.subclassSource && { subclassSource: owner.subclassSource }),
    featureName: name,
    message,
  })
  if (issue) return { choices: [], diagnostics: [diagnostic('Feat progression', issue)] }
  const diagnostics: ClassChoiceDiagnostic[] = []
  const choices = (row.featProgression ?? []).flatMap((progression, index) => {
    const counts = getFeatProgressionCounts(progression.progression)
    const categories = progression.category?.map((value) => value.trim().toUpperCase()) ?? []
    const epicBoon = normalizedIdPart(progression.name) === 'epic-boon'
    const overlapsEpicBoon = epicBoon || categories.includes('EB')
    if (reservedEpicBoon && overlapsEpicBoon) {
      if (
        !epicBoon ||
        categories.length !== 1 ||
        categories[0] !== 'EB' ||
        !counts.every((count, index) => count === (index < EPIC_BOON_LEVEL - 1 ? 0 : 1))
      )
        diagnostics.push(
          diagnostic(
            progression.name,
            'This feat progression conflicts with the existing level-19 Epic Boon advancement.',
          ),
        )
      else if (!reservedEpicBoon.hasDeclaration)
        diagnostics.push(
          diagnostic(
            progression.name,
            'This Epic Boon progression requires its level-19 advancement declaration.',
          ),
        )
      return []
    }
    const firstLevel = counts.findIndex((count) => count > 0) + 1
    const matching = refs.filter(
      (ref) =>
        normalizedIdPart(ref.name) === normalizedIdPart(progression.name) &&
        getReferenceLevel(ref, owner.type) === firstLevel,
    )
    if (
      epicBoon &&
      matching.some((ref) => /or another (?:feat|\{@5etools feat)/u.test(getFeatureText(ref)))
    ) {
      diagnostics.push(
        diagnostic(
          progression.name,
          'This Epic Boon alternative requires an explicitly revised class and its supported advancement.',
        ),
      )
      return []
    }
    // A malformed explicit alternative must never become a generic category fallback.
    const explicit = matching.map((ref) =>
      getFilteredFeatAlternative(ref, owner, 'feat', ['FS'], 1),
    )
    if (
      explicit.some(({ present }) => present) &&
      (matching.length !== 1 || explicit.some((value) => value.present && !value.options))
    ) {
      diagnostics.push(
        diagnostic(
          progression.name,
          'The explicit feat alternative has unsupported, ambiguous or changed acquisition rules.',
        ),
      )
      return []
    }
    // Preserve the existing exact acquisition proof for listed spell-grant alternatives.
    const listed = normalizeSingleFilterChoices(matching, [], owner)
    const alternative = listed.choices.find((choice) =>
      choice.source.field.endsWith(':entries.filter-alternative-v1'),
    )
    if (alternative) {
      if (Math.max(...counts) !== 1 || !categories.includes('FS') || listed.diagnostics.length) {
        diagnostics.push(
          diagnostic(
            progression.name,
            'This listed feat alternative requires its single Fighting Style acquisition.',
          ),
        )
        return []
      }
      return [
        {
          ...alternative,
          optionFilter: {
            ...alternative.optionFilter,
            entityType: 'feat' as const,
            categories: [...(progression.category ?? [])],
          },
          selectionCountByLevel: counts,
        },
      ]
    }
    return normalizeOptionalFeatureProgressions([progression], refs, owner, 'featProgression').map(
      (choice) => ({
        ...choice,
        source: { ...choice.source, field: `featProgression[${index}]` },
      }),
    )
  })
  return {
    choices,
    diagnostics,
  }
}

function normalizeTableBackedFilterChoices(
  classData: Pick<Class5e, 'name' | 'source' | 'classTableGroups'>,
  refs: readonly ClassFeatureReference[],
): NormalizedCharacterChoice[] {
  return refs.flatMap((featureRef) => {
    if (getClassFeatureReferenceLevel(featureRef) === undefined) return []
    const text = getFeatureText(featureRef)
    const tableRules = getFeatureTableRules(featureRef)
    const tags = tableRules.tags.length > 0 ? tableRules.tags : parseFilterTags(text)
    const mergedFilter = mergeFilters(tags)
    if (!mergedFilter) return []
    if (mergedFilter.entityType === 'creature') return []
    const filter = addChoiceContext(mergedFilter, text)
    const sectionNames = new Set([featureRef.name.toLowerCase()])
    visitFeatureRecords(featureRef.feature?.entries, (entry) => {
      if (typeof entry.name === 'string')
        sectionNames.add(toSearchableText(entry.name).toLowerCase())
    })

    for (const [groupIndex, rawGroup] of (classData.classTableGroups ?? []).entries()) {
      const group = asRecord(rawGroup)
      const labels = Array.isArray(group?.colLabels) ? group.colLabels : []
      const columnIndex = labels.findIndex(
        (label) =>
          typeof label === 'string' && sectionNames.has(toSearchableText(label).toLowerCase()),
      )
      if (columnIndex < 0 || !Array.isArray(group?.rows)) continue
      const rows = group.rows
      const counts = Array.from({ length: LEVEL_COUNT }, (_, index) => {
        const row = rows[index]
        if (!Array.isArray(row)) return 0
        const parsed = Number(row[columnIndex])
        return Number.isFinite(parsed) ? Math.max(0, Math.trunc(parsed)) : 0
      })
      const firstLevelIndex = counts.findIndex((count) => count > 0)
      if (firstLevelIndex < 0) return []
      const maximumSelections = Math.max(...counts)
      return [
        {
          id: buildChoiceId(classChoiceOwner(classData), featureRef.name, firstLevelIndex + 1),
          label: featureRef.name,
          kind: choiceKindForEntity(filter.entityType),
          owner: {
            type: 'class' as const,
            name: classData.name,
            source: classData.source,
            featureName: featureRef.name,
            featureSource: featureRef.source ?? classData.source,
          },
          level: firstLevelIndex + 1,
          minimumSelections: maximumSelections,
          maximumSelections,
          selectionCountByLevel: counts,
          options: filter.entityType === 'item' ? tableRules.options : [],
          optionFilter: filter,
          repeatable: false,
          replacement: inferReplacement(text),
          source: {
            kind: 'class-table' as const,
            field: `classTableGroups[${groupIndex}].rows[].[${columnIndex}]`,
          },
        },
      ]
    }
    return []
  })
}

function normalizeSingleFilterChoices(
  refs: readonly ChoiceFeatureReference[],
  existing: readonly NormalizedCharacterChoice[],
  owner: ChoiceOwner,
): ChoiceNormalizationResult {
  const choices: NormalizedCharacterChoice[] = []
  const diagnostics: ClassChoiceDiagnostic[] = []
  for (const ref of refs) {
    const level = getReferenceLevel(ref, owner.type)
    if (!level) continue
    if (
      existing.some((choice) => choice.owner.featureName === ref.name && choice.level === level)
    ) {
      continue
    }
    const text = getFeatureText(ref)
    const tags = parseFilterTags(text)
    const mergedFilter = mergeFilters(tags)
    if (!mergedFilter) continue
    if (mergedFilter.entityType === 'creature' && tags.length !== 1) continue
    const filter = addChoiceContext(mergedFilter, text)
    if (
      existing.some(
        (choice) =>
          (filtersSameProgressionFamily(choice, filter) &&
            (choice.source.field.startsWith('featProgression[')
              ? normalizedIdPart(choice.label) === normalizedIdPart(ref.name) &&
                choice.level === level
              : true)) ||
          (filter.entityType === 'optionalFeature' &&
            choice.source.kind === 'optional-feature-progression' &&
            choiceNameStem(choice.label) === choiceNameStem(ref.name)),
      )
    ) {
      continue
    }
    const labels = [...new Set(tags.map((tag) => tag.label))]
    const count = labels.reduce<number | undefined>(
      (found, label) => found ?? inferFilteredChoiceCount(text, label),
      undefined,
    )
    if (!count) {
      if (!hasFilteredSelectionIntent(text, labels)) continue
      diagnostics.push(
        choiceDiagnostic(
          owner,
          ref,
          level,
          'invalid-count',
          'Filtered choice has no safely parseable selection count or matching class table.',
        ),
      )
      continue
    }
    const selectionCountByLevel = inferSelectionCounts(text, level, count)
    const maximumSelections = Math.max(...selectionCountByLevel)
    const alternative = getFilteredFeatAlternative(
      ref,
      owner,
      filter.entityType,
      filter.categories,
      maximumSelections,
    )
    if (alternative.present && !alternative.options)
      diagnostics.push(
        choiceDiagnostic(
          owner,
          ref,
          level,
          'unverified-required-choice',
          'The explicit alternative to this filtered choice has unsupported or changed rules.',
        ),
      )
    choices.push({
      id: buildChoiceId(owner, ref.name, level),
      label: ref.name,
      kind: choiceKindForEntity(filter.entityType),
      owner: ownedFeature(owner, ref),
      level,
      minimumSelections: maximumSelections,
      maximumSelections,
      selectionCountByLevel,
      options: alternative.options ?? [],
      optionFilter: filter,
      repeatable: false,
      replacement: inferReplacement(text),
      ...(getFeatureVariant(ref) ? { featureVariant: getFeatureVariant(ref) } : {}),
      source: {
        kind: 'class-feature-options',
        field: `classFeatureRefs:${declarationSourceUid(ref, owner.type)}:entries.filter${alternative.options ? '-alternative-v1' : ''}`,
      },
    })
  }
  return { choices, diagnostics }
}

function parseCreatureTags(
  text: string,
  fallbackSource: string,
): NormalizedChoiceOptionReference[] {
  const options = new Map<string, NormalizedChoiceOptionReference>()
  for (const match of text.matchAll(/\{@creature\s+([^|}]+)(?:\|([^|}]*))?(?:\|[^}]*)?}/gi)) {
    const name = match[1]?.trim()
    if (!name) continue
    const source = match[2]?.trim() || fallbackSource
    const option: NormalizedChoiceOptionReference = {
      entityType: 'creature',
      name,
      source,
    }
    options.set(`${normalizedIdPart(name)}|${normalizedIdPart(source)}`, option)
  }
  return [...options.values()]
}

function normalizeCreatureTagChoices(
  refs: readonly ChoiceFeatureReference[],
  existing: readonly NormalizedCharacterChoice[],
  owner: ChoiceOwner,
): NormalizedCharacterChoice[] {
  return refs.flatMap((ref) => {
    const level = getReferenceLevel(ref, owner.type)
    if (!level || existing.some((choice) => choice.owner.featureName === ref.name)) return []
    const text = getFeatureText(ref)
    const searchableText = toSearchableText(text)
    if (!/\bchoose (?:its|a|the) stat block\b/i.test(searchableText)) return []
    const options = parseCreatureTags(text, getFeatureSource(ref, owner.source))
    if (options.length < 2) return []
    return [
      {
        id: buildChoiceId(owner, ref.name, level),
        label: ref.name,
        kind: 'creature' as const,
        owner: ownedFeature(owner, ref),
        level,
        minimumSelections: 1,
        maximumSelections: 1,
        selectionCountByLevel: countsFromLevel(level, 1),
        options,
        repeatable: false,
        replacement: inferReplacement(text),
        ...(getFeatureVariant(ref) ? { featureVariant: getFeatureVariant(ref) } : {}),
        source: {
          kind: 'class-feature-options' as const,
          field: `subclassFeatureRefs:${declarationSourceUid(ref, owner.type)}:entries.creature`,
        },
      },
    ]
  })
}

function collectSubclassChoiceFeatureRefs(
  refs: readonly SubclassFeatureReference[],
): ChoiceFeatureReference[] {
  const collected: ChoiceFeatureReference[] = []
  const seen = new Set<string>()

  const add = (ref: ChoiceFeatureReference) => {
    const feature = ref.feature
    const level = getReferenceLevel(ref, 'subclass')
    if (level === undefined) return
    const identity = `${ref.ref}|${feature?.name ?? ref.name}|${feature?.source ?? ref.source ?? ''}|${level}`
    if (seen.has(identity)) return
    seen.add(identity)
    collected.push(ref)
    visitFeatureRecords(feature?.entries, (record) => {
      if (record.type !== 'refSubclassFeature' || typeof record.subclassFeature !== 'string') return
      const nestedFeature = asRecord(record.feature)
      if (!nestedFeature || typeof nestedFeature.name !== 'string') return
      add({
        ...decodeSubclassFeatureReference(record.subclassFeature),
        feature: nestedFeature as unknown as NonNullable<SubclassFeatureReference['feature']>,
      })
    })
  }

  refs.forEach(add)
  return collected
}

/** Normalizes class-owned choice requirements with data-shape rules shared by every class. */
export function normalizeClassChoices(
  classData: Pick<
    Class5e,
    | 'name'
    | 'source'
    | 'edition'
    | 'sourceIdentityConflict'
    | 'classTableGroups'
    | 'classFeatures'
    | 'optionalfeatureProgression'
    | 'featProgression'
  >,
  refs: readonly ClassFeatureReference[],
  options?: { declarationsOnly: true },
): ChoiceNormalizationResult {
  const owner = classChoiceOwner(classData)
  const revisedEpicBoon = isRevisedEpicBoonOwner(classData)
  const progressionIssue = getFeatProgressionIssue(classData)
  const conflictingNames = getConflictingFeatProgressionNames(classData)
  // The level-19 advancement stays reserved even when its current declaration is lost.
  const reservedEpicBoon =
    revisedEpicBoon &&
    (refs.some(isEpicBoonFeatureReference) ||
      (!progressionIssue &&
        classData.featProgression?.some((progression) => {
          const counts = getFeatProgressionCounts(progression.progression)
          return (
            (normalizedIdPart(progression.name) === 'epic-boon' ||
              progression.category?.some((category) => category.trim().toUpperCase() === 'EB')) &&
            counts[EPIC_BOON_LEVEL - 1] > counts[EPIC_BOON_LEVEL - 2]
          )
        })))
  const misplacedBoons = revisedEpicBoon
    ? refs.filter(
        (ref) =>
          isEpicBoonFeatureReference(ref) && getClassFeatureReferenceLevel(ref) !== EPIC_BOON_LEVEL,
      )
    : []
  const feats = normalizeFeatProgressions(
    classData,
    refs,
    owner,
    reservedEpicBoon
      ? {
          hasDeclaration: hasEpicBoonAdvancementReference({
            ...classData,
            classFeatureRefs: [...refs],
          }),
        }
      : undefined,
  )
  const optional = normalizeOptionalFeatureProgressions(
    classData.optionalfeatureProgression ?? [],
    refs,
    owner,
  )
  const progression = [...optional, ...feats.choices]
  // A rejected declaration cannot fall back to a second prose-derived gain.
  if (feats.diagnostics.length) {
    const names = new Set(
      (Array.isArray(classData.featProgression) ? classData.featProgression : []).flatMap((row) =>
        typeof row?.name === 'string' ? [normalizedIdPart(row.name)] : [],
      ),
    )
    refs = refs.filter((ref) => !names.has(normalizedIdPart(ref.name)))
  }
  // The existing advancement owns this declaration, including unavailable recovery candidates.
  if (classData.featProgression && reservedEpicBoon)
    refs = refs.filter((ref) => !isEpicBoonFeatureReference(ref))
  if (misplacedBoons.length) refs = refs.filter((ref) => !misplacedBoons.includes(ref))
  const direct = normalizeFeatureOptionChoices(
    classData,
    refs,
    owner,
    'diagnose',
    classData.optionalfeatureProgression ?? [],
  )
  const sameFeatGain = (choice: NormalizedCharacterChoice) =>
    feats.choices.some(
      (feat) =>
        feat.kind === choice.kind &&
        feat.level === choice.level &&
        normalizedIdPart(feat.label) === normalizedIdPart(choice.label),
    )
  if (options?.declarationsOnly)
    return {
      choices: [...direct.choices.filter((choice) => !sameFeatGain(choice)), ...progression]
        .filter((choice) => !conflictingNames.has(normalizedIdPart(choice.label)))
        .sort((left, right) => left.level - right.level || left.id.localeCompare(right.id)),
      diagnostics: [...feats.diagnostics, ...direct.diagnostics],
    }
  const psionic = normalizePsionicChoices({ ...classData, classFeatureRefs: [...refs] }, undefined)
  const declarations = collectUnconditionalFeatureReferences(refs, 'classFeature')
  const tables = normalizeFeatureTableChoices(owner, declarations)
  const terrain = normalizeNaturalExplorerChoices(owner, declarations)
  const enemy = normalizeFavoredEnemyChoices(owner, declarations)
  const canny = normalizeClassProficiencyChoices(owner, declarations)
  const tableBacked = normalizeTableBackedFilterChoices(classData, refs)
  const accumulated = [
    ...psionic.choices,
    ...direct.choices.filter((choice) => !sameFeatGain(choice)),
    ...progression,
    ...tableBacked.filter((choice) => !sameFeatGain(choice)),
    ...tables.choices,
    ...terrain.choices,
    ...enemy.choices,
    ...canny.choices,
  ]
  const epicBoon = getEpicBoonAdvancementReference(refs, classData)
  const singleFilters = normalizeSingleFilterChoices(
    epicBoon?.feature && isEpicBoonAdvancement(epicBoon.feature)
      ? refs.filter((ref) => ref !== epicBoon)
      : refs,
    accumulated,
    owner,
  )
  const choices = [...accumulated, ...singleFilters.choices]
    .filter((choice) => !conflictingNames.has(normalizedIdPart(choice.label)))
    .sort((left, right) => left.level - right.level || left.id.localeCompare(right.id))
  return {
    choices,
    diagnostics: [
      ...feats.diagnostics,
      ...psionic.diagnostics,
      ...direct.diagnostics,
      ...singleFilters.diagnostics,
      ...misplacedBoons.map((ref) =>
        choiceDiagnostic(
          owner,
          ref,
          getClassFeatureReferenceLevel(ref) ?? EPIC_BOON_LEVEL,
          'unverified-required-choice',
          'This revised Epic Boon declaration must match its level-19 advancement.',
        ),
      ),
      ...normalizeRequiredSetupDiagnostics(owner, declarations).filter(
        (diagnostic) =>
          diagnostic.featureName !== 'Natural Explorer' &&
          !(
            (psionic.choices.length || psionic.diagnostics.length) &&
            diagnostic.requiredChoice?.target.entityType === 'classFeature' &&
            getClassFeatureIdentity(
              decodeClassFeatureReference(diagnostic.requiredChoice.target.ref ?? ''),
            ) === PSIONIC_ROOT_TARGET
          ) &&
          diagnostic.featureName !== 'Favored Enemy' &&
          !(
            diagnostic.requiredChoice?.target.entityType === 'classFeature' &&
            getClassFeatureIdentity(
              decodeClassFeatureReference(diagnostic.requiredChoice.target.ref ?? ''),
            ) === DEFT_EXPLORER_TARGET
          ),
      ),
      ...terrain.diagnostics,
      ...enemy.diagnostics,
      ...canny.diagnostics,
      ...tables.diagnostics,
    ],
  }
}

/** Normalizes selected-subclass feature choices, including nested referenced features. */
export function normalizeSubclassRules(
  classData: Pick<Class5e, 'name' | 'source'> &
    Partial<Pick<Class5e, 'classFeatureRefs' | 'classTableGroups'>>,
  subclass: Pick<Subclass5e, 'name' | 'source' | 'optionalfeatureProgression' | 'featProgression'> &
    Partial<Subclass5e>,
  refs: readonly SubclassFeatureReference[],
): import('@/types/classRules').NormalizedClassRules {
  const owner = subclassChoiceOwner(classData, subclass)
  const psionic = normalizePsionicChoices(classData, {
    ...subclass,
    subclassFeatureRefs: [...refs],
  })
  const declarations = collectUnconditionalFeatureReferences(refs, 'subclassFeature')
  const tables = normalizeFeatureTableChoices(owner, declarations)
  const storm = normalizeStormAuraChoices(owner, declarations)
  const proficiencies = normalizeSubclassProficiencyChoices(owner, subclass as Subclass5e, refs)
  let expandedRefs = collectSubclassChoiceFeatureRefs(refs)
  const optionalFeatureProgressions = subclass.optionalfeatureProgression ?? []
  const conflictingNames = getConflictingFeatProgressionNames(subclass)
  const feats = normalizeFeatProgressions(subclass, expandedRefs, owner)
  if (feats.diagnostics.length) {
    const names = new Set(
      (Array.isArray(subclass.featProgression) ? subclass.featProgression : []).flatMap((row) =>
        typeof row?.name === 'string' ? [normalizedIdPart(row.name)] : [],
      ),
    )
    expandedRefs = expandedRefs.filter((ref) => !names.has(normalizedIdPart(ref.name)))
  }
  const progression = [
    ...normalizeOptionalFeatureProgressions(
      optionalFeatureProgressions,
      expandedRefs,
      owner,
      'optionalfeatureProgression',
      { ...subclass, subclassFeatureRefs: [...refs] } as Subclass5e,
    ),
    ...feats.choices,
  ]
  const direct = normalizeFeatureOptionChoices(
    classData,
    expandedRefs,
    owner,
    'presentation',
    optionalFeatureProgressions,
  )
  const directChoices = direct.choices.filter(
    (choice) =>
      !progression.some(
        (candidate) =>
          normalizedIdPart(candidate.label) === normalizedIdPart(choice.label) &&
          candidate.kind === choice.kind &&
          (!candidate.source.field.startsWith('featProgression[') ||
            candidate.level === choice.level),
      ),
  )
  const creatureTags = normalizeCreatureTagChoices(expandedRefs, directChoices, owner)
  const accumulated = [
    ...psionic.choices.filter((row) => row.owner.type === 'subclass'),
    ...progression,
    ...directChoices,
    ...creatureTags,
    ...tables.choices,
    ...storm,
    ...proficiencies,
  ]
  const singleFilters = normalizeSingleFilterChoices(expandedRefs, accumulated, owner)
  return {
    resources: [],
    asiLevels: [],
    ritualCasting: false,
    choices: [...accumulated, ...singleFilters.choices]
      .filter((choice) => !conflictingNames.has(normalizedIdPart(choice.label)))
      .sort((left, right) => left.level - right.level || left.id.localeCompare(right.id)),
    choiceDiagnostics: [
      ...feats.diagnostics,
      ...psionic.diagnostics.filter((row) => !!row.subclassName),
      ...getSubclassProficiencyDiagnostics(owner, proficiencies),
      ...direct.diagnostics,
      ...singleFilters.diagnostics,
      ...normalizeRequiredSetupDiagnostics(owner, declarations).filter(
        (diagnostic) =>
          !(storm.length && diagnostic.featureName === 'Storm Aura') &&
          !proficiencies.some((choice) => choice.owner.featureName === diagnostic.featureName),
      ),
      ...tables.diagnostics,
    ],
  }
}

export function getRequiredChoiceSelectionCount(
  choice: NormalizedCharacterChoice,
  classLevel: number,
): number {
  if (classLevel <= 0) return 0
  return choice.selectionCountByLevel[Math.min(LEVEL_COUNT, classLevel) - 1] ?? 0
}

export function getClassChoiceSlotLevels(choice: NormalizedCharacterChoice): number[] {
  const levels: number[] = []
  let previous = 0
  choice.selectionCountByLevel.forEach((count, index) => {
    for (let slot = previous; slot < count; slot += 1) levels.push(index + 1)
    previous = count
  })
  return levels
}

/** Cumulative source pools whose choices can be edited independently at each gain. */
export function getProgressiveChoiceGainCount(choice: NormalizedCharacterChoice, level: number) {
  const counts = choice.selectionCountByLevel
  const optionalFeatures =
    choice.kind === 'optional-feature' &&
    choice.source.kind === 'optional-feature-progression' &&
    (choice.fixedOptions?.length || choice.optionFilter?.entityType === 'optionalFeature') &&
    // Invocations have a dedicated editor for dependent choices and cantrip targets.
    !choice.optionFilter?.featureTypes?.includes('EI')
  const tableItems =
    choice.kind === 'item' &&
    choice.source.kind === 'class-table' &&
    choice.optionFilter?.entityType === 'item' &&
    !choice.optionFilter.requiresMastery
  const psionics =
    choice.kind === 'psionic' &&
    choice.source.kind === 'class-table' &&
    choice.optionFilter?.entityType === 'psionic'
  if (
    (!optionalFeatures && !tableItems && !psionics) ||
    choice.repeatable ||
    !counts.some((count) => count > getRequiredChoiceSelectionCount(choice, choice.level)) ||
    !counts.every((count, index) => Number.isInteger(count) && count >= (counts[index - 1] ?? 0))
  )
    return undefined
  return (
    getRequiredChoiceSelectionCount(choice, level) -
    getRequiredChoiceSelectionCount(choice, level - 1)
  )
}

/** Unrecognized saved slots appear in the first group for removal, never for automatic reassignment. */
export function getProgressiveChoiceReviewLevel(
  choice: NormalizedCharacterChoice,
  slotLevel: number,
  classLevel: number,
) {
  return slotLevel <= classLevel && getProgressiveChoiceGainCount(choice, slotLevel)
    ? slotLevel
    : choice.level
}
