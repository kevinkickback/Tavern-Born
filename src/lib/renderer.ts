import DOMPurify from 'dompurify'
import {
  decodeClassFeatureReference,
  decodeSubclassFeatureReference,
} from '@/lib/5etools/classFeatureIdentity'
import { formatNativeDisplayValue } from '@/lib/5etools/nativeDisplayValue'
import { ABILITY_ABBREV_TO_TITLE } from '@/lib/calculations/abilityNames'

export const ITEM_TAG_DEFAULT_SOURCE = 'DMG'

const attackTagLabels = new Map([
  ['mw,rw', 'Melee or Ranged Weapon'],
  ['mw', 'Melee Weapon'],
  ['rw', 'Ranged Weapon'],
  ['ms', 'Melee Spell'],
  ['rs', 'Ranged Spell'],
  ['ms,rs', 'Melee or Ranged Spell'],
  ['m', 'Melee'],
  ['r', 'Ranged'],
  ['m,r', 'Melee or Ranged'],
])

// Keep renderer styling classes flexible, while rejecting unrelated class names
// from external content.
const ALLOWED_RENDERER_CLASS_PATTERNS = [
  /^(?:inline-flex|items-center|rounded|italic|underline|uppercase)$/,
  /^(?:cursor-help|cursor-pointer)$/,
  /^rules-reference-link$/,
  /^(?:border|border-collapse|border-border)$/,
  /^(?:font-medium|font-mono|font-semibold)$/,
  /^(?:tracking-wide|decoration-dotted)$/,
  /^w-full$/,
  /^text-left$/,
  /^text-(?:xs|sm|foreground|muted-foreground|accent|accent-foreground|primary|primary-foreground|secondary|secondary-foreground|destructive|destructive-foreground)$/,
  /^bg-(?:accent|destructive|primary|secondary)(?:\/\d+)?$/,
  /^bg-muted$/,
  /^[mp][trblxy]?-(?:\d+(?:\.\d+)?)$/,
]

function isAllowedRendererClassToken(token: string): boolean {
  return ALLOWED_RENDERER_CLASS_PATTERNS.some((pattern) => pattern.test(token))
}

function sanitizeRendererClasses(html: string): string {
  return html.replace(/\sclass="([^"]*)"/g, (_match, classList: string) => {
    const filtered = classList.split(/\s+/).filter((token) => isAllowedRendererClassToken(token))

    return filtered.length > 0 ? ` class="${filtered.join(' ')}"` : ''
  })
}

function sanitizeRenderedHtml(html: string): string {
  const sanitized = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [
      'a',
      'b',
      'br',
      'caption',
      'code',
      'em',
      'h1',
      'h2',
      'h3',
      'h4',
      'i',
      'li',
      'ol',
      'p',
      'pre',
      'span',
      'strong',
      'sup',
      'table',
      'tbody',
      'td',
      'tfoot',
      'th',
      'thead',
      'tr',
      'ul',
    ],
    ALLOWED_ATTR: [
      'class',
      'colspan',
      'data-hover-name',
      'data-hover-class-name',
      'data-hover-class-source',
      'data-hover-feature-level',
      'data-hover-subclass-name',
      'data-hover-subclass-source',
      'data-hover-source',
      'data-hover-type',
      'href',
      'target',
      'title',
    ],
    ALLOW_DATA_ATTR: false,
  })

  return sanitizeRendererClasses(sanitized)
}

const entryArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

function renderTableCell(cell: unknown): string {
  if (typeof cell === 'number' && Number.isFinite(cell)) return String(cell)
  if (!cell || typeof cell !== 'object' || !('type' in cell) || cell.type !== 'cell')
    return renderEntry(cell)
  if ('entry' in cell && cell.entry != null) return renderTableCell(cell.entry)
  if (!('roll' in cell) || !cell.roll || typeof cell.roll !== 'object') return ''
  const { exact, min, max, pad } = cell.roll as Record<string, unknown>
  const format = (value: unknown) =>
    typeof value === 'number' && Number.isSafeInteger(value)
      ? String(value).padStart(pad === true ? 2 : 0, '0')
      : ''
  if (exact != null) return format(exact)
  const start = format(min)
  const end = format(max)
  return start && end ? `${start}-${end}` : ''
}

export function renderEntry(entry: unknown): string {
  if (typeof entry === 'string') {
    return sanitizeRenderedHtml(renderTags(entry))
  }

  if (typeof entry === 'object' && entry !== null) {
    const entryObj = entry as {
      type?: string
      name?: string
      entries?: unknown[]
      items?: unknown[]
      caption?: string
      colLabels?: string[]
      rows?: unknown[][]
      footnotes?: unknown[]
      subclassFeature?: string
      optionalfeature?: string
      attributes?: unknown
    }
    if (['dice', 'bonus', 'bonusSpeed'].includes(entryObj.type ?? ''))
      return formatNativeDisplayValue(entry) ?? ''
    if (entryObj.type === 'abilityDc' || entryObj.type === 'abilityAttackMod') {
      const attributes = entryObj.attributes
      if (
        typeof entryObj.name !== 'string' ||
        !entryObj.name.trim() ||
        !Array.isArray(attributes) ||
        attributes.length !== 1 ||
        typeof attributes[0] !== 'string' ||
        !Object.getOwnPropertyDescriptor(ABILITY_ABBREV_TO_TITLE, attributes[0])
      )
        return ''
      const dc = entryObj.type === 'abilityDc'
      return renderEntry(
        `${entryObj.name} ${dc ? 'save DC' : 'attack modifier'} = ${dc ? '8 + ' : ''}your proficiency bonus + your ${ABILITY_ABBREV_TO_TITLE[attributes[0]]} modifier`,
      )
    }
    if (['entries', 'section', 'inset', 'insetReadaloud'].includes(entryObj.type ?? '')) {
      if (entryObj.entries !== undefined && !Array.isArray(entryObj.entries)) return ''
      let result = ''
      if (typeof entryObj.name === 'string' && entryObj.name) {
        result += `<strong>${entryObj.name}</strong> `
      }
      result += entryArray(entryObj.entries).map(renderEntry).join(' ')
      return sanitizeRenderedHtml(result)
    }

    if (entryObj.type === 'item') {
      const itemObj = entryObj as { name?: string; entry?: string; entries?: unknown[] }
      let result = ''
      if (typeof itemObj.name === 'string' && itemObj.name)
        result += `<strong>${renderTags(itemObj.name)}</strong> `
      if (typeof itemObj.entry === 'string' && itemObj.entry) result += renderTags(itemObj.entry)
      else result += entryArray(itemObj.entries).map(renderEntry).join(' ')
      return sanitizeRenderedHtml(result)
    }

    if (entryObj.type === 'list') {
      const items = entryArray(entryObj.items)
        .map((item) => `<li>${renderEntry(item)}</li>`)
        .join('')
      return sanitizeRenderedHtml(`<ul>${items}</ul>`)
    }

    if (entryObj.type === 'options') {
      const options = entryArray(entryObj.entries).map(renderEntry).filter(Boolean)
      return options.length
        ? sanitizeRenderedHtml(`<ul>${options.map((option) => `<li>${option}</li>`).join('')}</ul>`)
        : ''
    }

    if (entryObj.type === 'refOptionalfeature' && typeof entryObj.optionalfeature === 'string') {
      const [name, source = '', display = '', ...rest] = entryObj.optionalfeature
        .split('|')
        .map((field) => field.trim())
      if (!name || rest.length || /[{}]/.test(entryObj.optionalfeature)) return ''
      const label = typeof entryObj.name === 'string' ? entryObj.name.trim() : ''
      const displayName = label && !/[{}]/.test(label) ? label : display
      return renderEntry(`{@optfeature ${name}|${source}|${displayName}}`)
    }

    if (entryObj.type === 'table') {
      const caption =
        typeof entryObj.caption === 'string' && entryObj.caption
          ? `<caption class="text-sm font-semibold text-left mb-1 text-muted-foreground">${entryObj.caption}</caption>`
          : ''
      const headers = entryArray(entryObj.colLabels)
        .filter((label): label is string => typeof label === 'string')
        .map(
          (h: string) =>
            `<th class="border border-border bg-muted p-2 text-left font-semibold text-xs uppercase tracking-wide">${renderTags(h)}</th>`,
        )
        .join('')
      const thead = headers ? `<thead><tr>${headers}</tr></thead>` : ''
      const tbody = entryArray(entryObj.rows)
        .filter(Array.isArray)
        .map(
          (row) =>
            `<tr>${row
              .map(
                (cell) =>
                  `<td class="border border-border p-2 text-sm">${renderTableCell(cell)}</td>`,
              )
              .join('')}</tr>`,
        )
        .join('')
      const notes = entryArray(entryObj.footnotes).map(renderEntry).filter(Boolean)
      const footer = notes.length
        ? `<tfoot><tr><td colspan="${entryArray(entryObj.colLabels).length || entryArray(entryArray(entryObj.rows)[0]).length || 1}">${notes.join(' ')}</td></tr></tfoot>`
        : ''
      return sanitizeRenderedHtml(
        `<table class="w-full border-collapse my-3">${caption}${thead}<tbody>${tbody}</tbody>${footer}</table>`,
      )
    }

    if (entryObj.type === 'refSubclassFeature') {
      // Inline subclass feature reference. BuildClassPage resolves and filters these
      // against the selected subclass before rendering; this is a defensive fallback
      // for any unresolved refs that reach the renderer directly.
      const featureName =
        typeof entryObj.subclassFeature === 'string'
          ? (entryObj.subclassFeature.split('|')[0] ?? '')
          : typeof (entryObj as { name?: unknown }).name === 'string'
            ? (entryObj as { name: string }).name
            : ''
      return sanitizeRenderedHtml(
        featureName ? `<em class="text-muted-foreground text-sm">${featureName}</em>` : '',
      )
    }
  }

  return sanitizeRenderedHtml('')
}

function renderTags(text: string): string {
  if (!text) return ''

  let result = text
  const toAttr = (value: string) => value.replace(/"/g, '&quot;')
  const pickDisplay = (name: string, display?: string) => (display?.trim() ? display : name)

  // 5etools uses these as internal template includes. Unresolved directives are not prose and
  // must never leak into user-facing content.
  result = result.replace(/\{#itemEntry [^}]+\}/g, '')
  const renderEntityTag = (
    tagName: string,
    defaultSource: string,
    cssClass: string,
    hoverType: string,
    titlePrefix: string,
  ) => {
    const pattern = new RegExp(`\\{@${tagName} ([^|}]+)(?:\\|([^|}]*))?(?:\\|([^}]*))?}`, 'g')
    return (input: string) =>
      input.replace(pattern, (_m, name: string, source?: string, display?: string) => {
        const safeName = toAttr(name)
        const safeSource = toAttr(source?.trim() || defaultSource)
        const safeDisplay = pickDisplay(name, display)
        return `<span class="rules-reference-link ${cssClass}" title="${titlePrefix}: ${safeName}" data-hover-type="${hoverType}" data-hover-name="${safeName}" data-hover-source="${safeSource}">${safeDisplay}</span>`
      })
  }

  const entityTagRenderers = [
    renderEntityTag(
      'creature',
      'MM',
      'text-accent font-medium italic cursor-help',
      'creature',
      'Creature',
    ),
    renderEntityTag(
      'spell',
      'PHB',
      'text-primary font-medium italic cursor-help',
      'spell',
      'Spell',
    ),
    renderEntityTag(
      'item',
      ITEM_TAG_DEFAULT_SOURCE,
      'text-accent font-medium italic cursor-help',
      'item',
      'Item',
    ),
    renderEntityTag('proficiency', '', 'cursor-help', 'proficiency', 'Proficiency'),
    renderEntityTag(
      'condition',
      'PHB',
      'text-destructive font-medium italic cursor-help',
      'condition',
      'Condition',
    ),
    renderEntityTag(
      'disease',
      'DMG',
      'text-destructive font-medium italic cursor-help',
      'disease',
      'Disease',
    ),
    renderEntityTag(
      'sense',
      'PHB',
      'text-primary font-medium italic cursor-help',
      'sense',
      'Sense',
    ),
    renderEntityTag(
      'skill',
      'PHB',
      'text-primary font-medium italic cursor-help',
      'skill',
      'Skill',
    ),
    renderEntityTag(
      'action',
      'PHB',
      'text-accent font-medium italic cursor-help',
      'action',
      'Action',
    ),
    renderEntityTag('feat', 'PHB', 'text-accent font-medium italic cursor-help', 'feat', 'Feat'),
    renderEntityTag(
      'background',
      'PHB',
      'text-accent font-medium italic cursor-help',
      'background',
      'Background',
    ),
    renderEntityTag('race', 'PHB', 'text-accent font-medium italic cursor-help', 'race', 'Race'),
    renderEntityTag('class', 'PHB', 'text-accent font-medium italic cursor-help', 'class', 'Class'),
    renderEntityTag('deity', 'PHB', 'text-accent font-medium italic cursor-help', 'deity', 'Deity'),
    renderEntityTag(
      'language',
      'PHB',
      'text-muted-foreground font-medium italic cursor-help',
      'language',
      'Language',
    ),
    renderEntityTag(
      'optfeature',
      'PHB',
      'text-accent font-medium italic cursor-help',
      'optionalfeature',
      'Optional Feature',
    ),
    renderEntityTag(
      'psionic',
      'UATheMysticClass',
      'text-accent font-medium italic cursor-help',
      'psionic',
      'Psionic',
    ),
    renderEntityTag(
      'variantrule',
      'DMG',
      'text-accent font-medium italic cursor-help',
      'variantrule',
      'Variant Rule',
    ),
    renderEntityTag(
      'trap',
      'DMG',
      'text-destructive font-medium italic cursor-help',
      'trap',
      'Trap',
    ),
    renderEntityTag(
      'hazard',
      'DMG',
      'text-destructive font-medium italic cursor-help',
      'hazard',
      'Hazard',
    ),
    renderEntityTag(
      'vehicle',
      'GoS',
      'text-accent font-medium italic cursor-help',
      'vehicle',
      'Vehicle',
    ),
    renderEntityTag(
      'object',
      'DMG',
      'text-accent font-medium italic cursor-help',
      'object',
      'Object',
    ),
    renderEntityTag(
      'reward',
      'DMG',
      'text-accent font-medium italic cursor-help',
      'reward',
      'Reward',
    ),
    renderEntityTag(
      'status',
      'PHB',
      'text-destructive font-medium italic cursor-help',
      'status',
      'Status',
    ),
    renderEntityTag(
      'table',
      'DMG',
      'text-muted-foreground font-medium cursor-help',
      'table',
      'Table',
    ),
  ]

  const renderClassFeatureTags = (input: string) =>
    input.replace(/\{@classFeature ([^}]+)}/g, (_match, content: string) => {
      const { name, className, classSource, source, level } = decodeClassFeatureReference(content)
      const display = content.split('|')[5]
      const safeName = toAttr(name)
      return `<span class="rules-reference-link text-accent font-medium italic cursor-help" title="Class Feature: ${safeName}" data-hover-type="classFeature" data-hover-name="${safeName}" data-hover-source="${toAttr(source ?? '')}" data-hover-class-name="${toAttr(className)}" data-hover-class-source="${toAttr(classSource ?? '')}" data-hover-feature-level="${level ?? ''}">${pickDisplay(name, display)}</span>`
    })

  const renderSubclassFeatureTags = (input: string) =>
    input.replace(/\{@subclassFeature ([^}]+)}/g, (_match, content: string) => {
      const { name, className, classSource, subclassShortName, subclassSource, source, level } =
        decodeSubclassFeatureReference(content)
      const display = content.split('|')[7]
      const safeName = toAttr(name)
      return `<span class="rules-reference-link text-accent font-medium italic cursor-help" title="Subclass Feature: ${safeName}" data-hover-type="subclassFeature" data-hover-name="${safeName}" data-hover-source="${toAttr(source ?? '')}" data-hover-class-name="${toAttr(className)}" data-hover-class-source="${toAttr(classSource ?? '')}" data-hover-subclass-name="${toAttr(subclassShortName)}" data-hover-subclass-source="${toAttr(subclassSource ?? '')}" data-hover-feature-level="${level ?? ''}">${pickDisplay(name, display)}</span>`
    })

  const renderSubclassTags = (input: string) =>
    input.replace(/\{@subclass ([^}]+)}/g, (_match, content: string) => {
      const [name = '', className = '', classSource = 'PHB', subclassSource, display] =
        content.split('|')
      const resolvedClassSource = classSource || 'PHB'
      const resolvedSubclassSource = subclassSource || resolvedClassSource
      const safeName = toAttr(name)
      return `<span class="rules-reference-link text-accent font-medium italic cursor-help" title="Subclass: ${safeName}" data-hover-type="subclass" data-hover-name="${safeName}" data-hover-source="${toAttr(resolvedSubclassSource)}" data-hover-class-name="${toAttr(className)}" data-hover-class-source="${toAttr(resolvedClassSource)}">${pickDisplay(name, display)}</span>`
    })

  result = result.replace(/{@dice ([^}]+)}/g, (_match, content: string) => {
    const [roll, display] = content.split('|')
    return `<span class="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-mono bg-accent/20 text-foreground">${pickDisplay(roll, display)}</span>`
  })
  result = result.replace(
    /{@damage ([^}]+)}/g,
    '<span class="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-mono bg-destructive/20 text-destructive-foreground">$1</span>',
  )
  result = result.replace(
    /{@hit ([^}]+)}/g,
    (_, bonus: string) =>
      `<span class="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-mono bg-primary/20 text-foreground">${/^[+-]/u.test(bonus) ? bonus : `+${bonus}`}</span>`,
  )
  result = result.replace(
    /\{@hitYourSpellAttack(?: ([^}]+))?\}/gu,
    (_, display?: string) => display || 'your spell attack modifier',
  )
  result = result.replace(
    /\{@dcYourSpellSave(?: ([^}]+))?\}/gu,
    (_, display?: string) => display || 'your spell save DC',
  )
  result = result.replace(
    /{@dc ([^}]+)}/g,
    '<span class="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-mono bg-primary/20 text-foreground">DC $1</span>',
  )
  for (const replaceTag of entityTagRenderers) {
    result = replaceTag(result)
  }
  result = renderClassFeatureTags(result)
  result = renderSubclassFeatureTags(result)
  result = renderSubclassTags(result)

  // 5etools e5d0520 distinguishes an attack from an attack roll by the tag.
  result = result.replace(/\{@(atk|atkr) ([^}]+)\}/gu, (_, tag: string, code: string) => {
    const label = attackTagLabels.get(code)
    const suffix = tag === 'atkr' ? 'Attack Roll' : 'Attack'
    return `<span class="text-primary font-medium italic">${label ? `${label} ${suffix}:` : code}</span>`
  })

  result = result.replace(/{@h}/g, '<em class="text-primary">Hit:</em>')
  result = result.replace(
    /{@recharge ([^}]+)}/g,
    '<span class="text-muted-foreground">(Recharge $1-6)</span>',
  )
  result = result.replace(
    /{@recharge}/g,
    '<span class="text-muted-foreground">(Recharge 5-6)</span>',
  )

  result = result.replace(/{@ability ([^}]+)}/g, (_, content) => {
    const parts = content.split(' ')
    return `<span class="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-mono bg-secondary/30 text-secondary-foreground">${parts.join(' ')}</span>`
  })

  result = result.replace(
    /{@b ([^}]+)}/g,
    '<strong class="font-semibold text-foreground">$1</strong>',
  )
  result = result.replace(/{@i ([^}]+)}/g, '<em class="italic">$1</em>')
  result = result.replace(
    /{@note ([^}]+)}/g,
    '<span class="text-sm text-muted-foreground italic">($1)</span>',
  )
  result = result.replace(/{@chance ([^}]+)}/g, '<span class="font-mono text-sm">$1%</span>')
  // 5etools b9061583 DataUtil.quickreference: field five is display text, defaulting to name.
  result = result.replace(/{@quickref ([^{}]+)}/g, (_, content: string) => {
    const [name, , , , display] = content.split('|').map((part) => part.trim())
    return `<span class="rules-reference-link" title="Quick Reference">${display || name}</span>`
  })
  result = result.replace(
    /{@filter ([^|}]+)(?:\|[^}]*)?}/g,
    '<span class="text-muted-foreground">$1</span>',
  )
  result = result.replace(
    /{@scaledice ([^}]+)}/g,
    '<span class="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-mono bg-accent/20 text-foreground">$1</span>',
  )
  result = result.replace(
    /{@scaledamage ([^}]+)}/g,
    '<span class="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-mono bg-destructive/20 text-destructive-foreground">$1</span>',
  )
  result = result.replace(
    /{@footnote ([^}]+)}/g,
    '<sup class="text-xs text-muted-foreground cursor-help" title="$1">*</sup>',
  )

  result = result.replace(
    /{@book ([^|}]+)(?:\|[^}]*)?}/g,
    '<span class="text-muted-foreground italic" title="Book">$1</span>',
  )
  result = result.replace(
    /{@adventure ([^|}]+)(?:\|[^}]*)?}/g,
    '<span class="text-muted-foreground italic" title="Adventure">$1</span>',
  )
  result = result.replace(
    /{@area ([^|}]+)(?:\|[^}]*)?}/g,
    '<span class="text-muted-foreground font-medium" title="Area: $1">$1</span>',
  )
  result = result.replace(
    /{@card ([^|}]+)(?:\|[^}]*)?}/g,
    '<span class="text-accent italic" title="Card: $1">$1</span>',
  )
  result = result.replace(
    /{@deck ([^|}]+)(?:\|[^}]*)?}/g,
    '<span class="text-accent italic" title="Deck: $1">$1</span>',
  )
  result = result.replace(/{@link ([^|}]+)\|[^}]+}/g, '$1')
  result = result.replace(
    /{@5etools ([^|}]+)(?:\|[^}]*)?}/g,
    '<span class="text-primary font-medium" title="5etools">$1</span>',
  )
  result = result.replace(
    /{@coinflip}/g,
    '<span class="font-mono text-sm text-accent" title="Coin flip">🪙</span>',
  )
  result = result.replace(
    /{@itemProperty ([^|}]+)(?:\|[^}]*)?}/g,
    '<span class="text-xs font-mono bg-secondary/20 px-1 rounded" title="Item Property: $1">$1</span>',
  )

  // Catch-all: strip any remaining unrecognized tags, showing just the display text
  result = result.replace(/\{@[a-zA-Z]+ ([^|}]+)(?:\|[^}]*)?\}/g, '$1')

  result = result.replace(/\n\n/g, '</p><p class="mt-3">')
  result = result.replace(/\n/g, '<br />')

  result = `<p>${result}</p>`

  return sanitizeRenderedHtml(result)
}
