/** Narrow adaptation of Renderer.splitByTags/_splitByPipeBase from 5etools
 * b9061583536101068b3a59d27e886d1fa664e366, js/render.js. Preserve nesting and
 * escaped pipes while retaining offsets; this does not render or execute tags. */
export function splitInlineTagFields(text: string): string[] {
  const fields: string[] = []
  let depth = 0,
    current = ''
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (char === '{' && ['@', '='].includes(text[index + 1])) depth++
    else if (char === '}' && depth) depth--
    if (char === '|' && depth === 0 && text[index - 1] !== '\\') {
      fields.push(current)
      current = ''
    } else current += char
  }
  if (current) fields.push(current)
  return fields
}

interface InlineTag {
  name: string
  fields: string[]
}

interface InlineSegment {
  text: string
  start: number
  end: number
  tag?: InlineTag
  malformed?: boolean
}
export function splitInlineTagSegments(text: string): InlineSegment[] {
  const result: InlineSegment[] = []
  let depth = 0,
    start = 0
  const append = (end: number, isTag = false, malformed = false) => {
    if (end <= start) return
    const value = text.slice(start, end)
    const match = isTag && !malformed ? /^\{@([^\s}]+)\s+([\s\S]*)}$/.exec(value) : null
    result.push({
      text: value,
      start,
      end,
      ...(match ? { tag: { name: match[1], fields: splitInlineTagFields(match[2]) } } : {}),
      ...(malformed || (isTag && !match) ? { malformed: true } : {}),
    })
    start = end
  }
  for (let index = 0; index < text.length; index++) {
    if (text[index] === '{' && ['@', '='].includes(text[index + 1])) {
      if (!depth) append(index)
      depth++
    } else if (text[index] === '}' && depth && --depth === 0) append(index + 1, true)
  }
  append(text.length, depth > 0, depth > 0)
  return result
}

// Display fields follow 5etools Renderer.stripTags and the UID layouts in js/render.js.
const displayFields = new Map([
  ['filter', 0],
  ['classfeature', 5],
  ['subclassfeature', 7],
  ['subclass', 4],
  ['dice', 1],
  ['autodice', 1],
  ['damage', 1],
  ['d20', 1],
  ['initiative', 1],
])

/** Follow only the displayed label of each inline tag, with bounded nesting. */
export function flattenInlineTags(
  text: string,
  {
    formatTag,
    discardMalformed = false,
  }: { formatTag?: (tag: InlineTag) => string | undefined; discardMalformed?: boolean } = {},
): string {
  const flatten = (value: string, depth: number): string => {
    if (!value.includes('{@') && !value.includes('{=')) return value
    if (depth >= 8) return ''
    return splitInlineTagSegments(value)
      .map(({ text: segment, tag, malformed }) => {
        if (!tag) return discardMalformed && malformed ? '' : segment
        const display = tag.fields[displayFields.get(tag.name.toLowerCase()) ?? 2]
        return flatten(formatTag?.(tag) ?? (display || tag.fields[0] || ''), depth + 1)
      })
      .join('')
  }
  return flatten(text, 0)
}
