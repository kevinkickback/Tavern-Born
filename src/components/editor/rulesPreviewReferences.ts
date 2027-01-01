import { getLoadedRecursiveLookup } from '@/hooks/data/useRecursiveLookup'
import { formatSpellLevel, getSchoolName } from '@/lib/calculations/spellUtils'
import {
  getRecursiveTooltipData,
  normalizeKind,
  parseRecursiveReference,
  type RecursiveLookup,
  resolveRecursiveSpell,
} from '@/lib/renderer/recursiveTooltip'
import type { RulesPreviewDescriptor } from './rulesPreviewState'
import type { PreviewSpell } from './SpellPreviewContent'

const sharedPreviewLookups = new WeakMap<RecursiveLookup, RecursiveLookup>()

function withLoadedReferences(lookup: RecursiveLookup): RecursiveLookup {
  if (lookup.getLoadedReferences) return lookup
  const cached = sharedPreviewLookups.get(lookup)
  if (cached) return cached
  const previewLookup = { ...lookup, getLoadedReferences: getLoadedRecursiveLookup }
  sharedPreviewLookups.set(lookup, previewLookup)
  return previewLookup
}

export function findRulesReferenceTrigger(target: EventTarget | null): HTMLElement | null {
  return target instanceof HTMLElement
    ? target.closest<HTMLElement>('[data-recursive-title]')
    : null
}

export function getRulesPreviewDescriptor(
  trigger: HTMLElement,
  recursiveLookup: RecursiveLookup,
): RulesPreviewDescriptor | null {
  const rawTitle = trigger.getAttribute('data-recursive-title')
  if (!rawTitle) return null

  const reference = parseRecursiveReference(
    rawTitle,
    trigger.textContent?.trim() ?? '',
    trigger.getAttribute('data-hover-type') ?? undefined,
    trigger.getAttribute('data-hover-name') ?? undefined,
    trigger.getAttribute('data-hover-source') ?? undefined,
    trigger.getAttribute('data-hover-class-name') ?? undefined,
    trigger.getAttribute('data-hover-class-source') ?? undefined,
    trigger.getAttribute('data-hover-subclass-name') ?? undefined,
    trigger.getAttribute('data-hover-subclass-source') ?? undefined,
    trigger.getAttribute('data-hover-feature-level') ?? undefined,
  )
  const lookup = withLoadedReferences(recursiveLookup)

  if (normalizeKind(reference.kind) === 'spell') {
    const spell = resolveRecursiveSpell(lookup, reference)
    if (spell) return getSpellPreviewDescriptor(spell, lookup)
  }

  const resolved = getRecursiveTooltipData(
    reference,
    lookup,
    rawTitle,
    formatSpellLevel,
    getSchoolName,
  )
  return {
    key: [
      reference.kind,
      reference.name,
      reference.source,
      reference.className,
      reference.classSource,
      reference.subclassName,
      reference.subclassSource,
      reference.level,
    ]
      .join('|')
      .toLowerCase(),
    kind: 'generic',
    ...resolved,
    recursiveLookup: lookup,
  }
}

export function getSpellPreviewDescriptor(
  spell: PreviewSpell,
  recursiveLookup: RecursiveLookup,
  sourceContext?: string,
): RulesPreviewDescriptor {
  return {
    key: `spell|${spell.name}|${spell.source ?? ''}`.toLowerCase(),
    kind: 'spell',
    title: spell.name,
    spell,
    sourceContext,
    recursiveLookup,
  }
}
