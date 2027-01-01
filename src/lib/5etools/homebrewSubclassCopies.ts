import { getPlaytestPrerequisites } from '@/lib/playtestSources'
import { getSourceCompatibility } from '@/lib/sourceCompatibility'
import type { Class5e, GameData, Subclass5e } from '@/types/5etools'
import { normalizeSubclassRules } from './classChoiceNormalization'
import {
  decodeSubclassFeatureReference,
  getSubclassFeatureIdentity,
  isExactSubclassFeatureReference,
} from './classFeatureIdentity'
import {
  type createHomebrewSubclassSpellParser,
  homebrewSubclassSpellBlocks,
  homebrewSubclassSpellList,
} from './homebrewSubclassSpells'
import { getDeclaredSubclassGains } from './ownedSubclassFeature'
import { asObject } from './parsers/shared'
import { isSourcePage } from './sourceCitation'
import { getSubclassCopyIdentity } from './subclassProficiencyCertificates'
import { materializeSubclassCopies } from './subclassSourcePreparation'

type Owner = Required<
  Pick<Subclass5e, 'name' | 'source' | 'shortName' | 'className' | 'classSource'>
>
type CopyRow = Owner & { _copy: Owner & { _preserve?: { page?: true; hasFluff?: true } } }

const key = (value: string) => value.trim().toUpperCase()

function hasExactFeatureTree(
  entry: unknown,
  uid: string,
  owner: Owner,
  level: number,
  ancestors: ReadonlySet<string>,
): boolean {
  const record = asObject(entry)
  const feature = asObject(record.feature)
  const target = decodeSubclassFeatureReference(uid)
  const identity = getSubclassFeatureIdentity(target)
  if (
    !identity ||
    ancestors.has(identity) ||
    record.sourceIdentityConflict ||
    feature.sourceIdentityConflict ||
    !isExactSubclassFeatureReference(record, uid) ||
    getSubclassFeatureIdentity(feature) !== identity ||
    key(target.className) !== key(owner.className) ||
    key(target.classSource ?? '') !== key(owner.classSource) ||
    key(target.subclassShortName ?? '') !== key(owner.shortName) ||
    key(target.subclassSource ?? '') !== key(owner.source) ||
    key(target.source ?? '') !== key(owner.source) ||
    target.level !== level ||
    !Array.isArray(feature.entries)
  )
    return false

  const path = new Set([...ancestors, identity])
  const visit = (value: unknown): boolean => {
    const node = asObject(value)
    if (node.type === 'refSubclassFeature')
      return (
        typeof node.subclassFeature === 'string' &&
        hasExactFeatureTree(node, node.subclassFeature, owner, level, path)
      )
    return ['entries', 'items'].every((field) => {
      const children = node[field]
      return !Array.isArray(children) || children.every(visit)
    })
  }
  return feature.entries.every(visit)
}

export function prepareHomebrewSubclassCopy(
  row: CopyRow,
  base: GameData,
  destination: Class5e,
  declaredSources: readonly string[],
  edition: '2014' | '2024',
  parseSpells: ReturnType<typeof createHomebrewSubclassSpellParser>,
): Subclass5e | undefined {
  const request = row._copy
  const destinationBooks = base.sources.filter(
    (source) => key(source.abbreviation) === key(destination.source),
  )
  const requiredSources = [
    ...new Set([
      key(request.source),
      key(request.classSource),
      ...getPlaytestPrerequisites(request.source),
      ...getPlaytestPrerequisites(request.classSource),
    ]),
  ]
  if (
    !declaredSources.some((source) => key(source) === key(request.source)) ||
    key(request.className) !== key(destination.name) ||
    destination._copy ||
    destinationBooks.length !== 1 ||
    ['homebrew', 'playtest'].includes(destinationBooks[0].group) ||
    destinationBooks[0].hasCharacterOptions === false ||
    requiredSources.some((id) => {
      const matches = base.sources.filter((source) => key(source.abbreviation) === id)
      return (
        matches.length !== 1 ||
        matches[0].group !== 'playtest' ||
        matches[0].hasCharacterOptions === false ||
        !getSourceCompatibility(matches[0], edition).compatible
      )
    })
  )
    return undefined

  const owners = base.classes.filter(
    (owner) =>
      key(owner.name) === key(request.className) && key(owner.source) === key(request.classSource),
  )
  const sourceClass = owners[0]
  if (owners.length !== 1 || sourceClass.sourceIdentityConflict || sourceClass._copy)
    return undefined

  const reference = getSubclassCopyIdentity(request)?.map(key).join('|')
  const donors = (sourceClass.subclasses ?? []).filter(
    (option) => getSubclassCopyIdentity(option)?.map(key).join('|') === reference,
  )
  const donor = donors[0]
  if (
    donors.length !== 1 ||
    donor.sourceIdentityConflict ||
    donor._copy ||
    [
      'optionalfeatureProgression',
      'featProgression',
      'spellcastingAbility',
      'casterProgression',
      'isSpellcaster',
      'spellSlotProgression',
      'cantripProgression',
      'spellsKnownProgression',
      'spellsKnownProgressionFixed',
      'preparedSpells',
      'preparedSpellsProgression',
      'preparedSpellsChange',
      'subclassTableGroups',
    ].some((field) => donor[field] !== undefined)
  )
    return undefined

  const gains = getDeclaredSubclassGains(destination)
  const first = Math.min(...gains)
  const { subclassFeatureRefs: refs, subclassFeatures: uids, introFeatureRef } = donor
  if (
    !refs?.length ||
    refs.length !== uids?.length ||
    !refs.some((ref) => ref.level === first && ref.ref === introFeatureRef) ||
    new Set(refs.map(({ ref }) => getSubclassFeatureIdentity(decodeSubclassFeatureReference(ref))))
      .size !== refs.length ||
    refs.some(
      (ref, index) =>
        ref.ref !== uids[index] ||
        !ref.level ||
        !gains.includes(ref.level) ||
        !hasExactFeatureTree(ref, ref.ref, request, ref.level, new Set()),
    )
  )
    return undefined

  // Keep original feature declarations attached to the copied owner. The producer was
  // resolved in its own catalog scope, so a sibling with the same label cannot supply a body.
  const [resolved] = materializeSubclassCopies(
    [
      {
        ...row,
        _copy: Object.fromEntries(
          ['name', 'source', 'shortName', 'className', 'classSource'].map((field) => [
            field,
            donor[field],
          ]),
        ),
      },
    ],
    { dependencies: [donor], allowLocal: false },
  )
  const schedule = homebrewSubclassSpellBlocks.safeParse(resolved.additionalSpells)
  const list = homebrewSubclassSpellList.optional().safeParse(resolved.subclassSpells)
  if (!schedule.success || !list.success) return undefined
  const spells = parseSpells(schedule.data, destination, first, list.data, true)
  if (!spells) return undefined

  const { _copy, ...identity } = row
  const option: Subclass5e = {
    ...identity,
    ...(_copy._preserve?.page &&
      (typeof resolved.page === 'number' || isSourcePage(resolved.page)) && {
        page: resolved.page,
      }),
    ...(_copy._preserve?.hasFluff && resolved.hasFluff === true && { hasFluff: true }),
    subclassFeatures: uids,
    subclassFeatureRefs: refs,
    entries: donor.entries,
    introFeatureRef,
    levelFeatures: donor.levelFeatures,
    scopedSubclassFeatureDependencies: true,
    homebrewSubclassCopySources: requiredSources,
    homebrewSubclassSpells: spells,
  }
  return { ...option, normalizedRules: normalizeSubclassRules(destination, option, refs) }
}
