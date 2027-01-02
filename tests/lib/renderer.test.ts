// @vitest-environment jsdom
import { describe, expect, test } from 'vitest'
import { renderEntriesToText } from '@/lib/entryText'
import { renderEntry } from '@/lib/renderer'

describe('renderEntry', () => {
  test('shares native single-ability casting formulas with plain-text exports', () => {
    const formulas = [
      { type: 'abilityDc', name: 'Spell', attributes: ['int'] },
      { type: 'abilityAttackMod', name: 'Spell', attributes: ['int'] },
    ]
    expect(renderEntriesToText(formulas)).toBe(
      'Spell save DC = 8 + your proficiency bonus + your Intelligence modifier Spell attack modifier = your proficiency bonus + your Intelligence modifier',
    )
    expect(renderEntry(formulas[0])).toContain('Spell save DC = 8 + your proficiency bonus')
    for (const attributes of [[], ['int', 'wis'], ['spellcasting'], ['constructor'], 'int'])
      expect(renderEntry({ ...formulas[0], attributes })).toBe('')
    expect(
      renderEntry({ ...formulas[0], name: '<img src=x onerror=alert(1)>Spell' }),
    ).not.toContain('onerror')
  })
  test('renders a plain string through renderTags', () => {
    expect(renderEntry('Hello')).toBe('<p>Hello</p>')
  })

  test('does not expose internal item-template references', () => {
    expect(renderEntry('{#itemEntry Ioun Stone|XDMG}')).toBe('<p></p>')
  })

  test('renders external game-data links as non-interactive prose', () => {
    const result = renderEntry(
      'Read {@link this correction|https://example.com/rules} and {@link this warning|javascript:alert(1)}.',
    )

    expect(result).toBe('<p>Read this correction and this warning.</p>')
    expect(result).not.toContain('<a')
    expect(result).not.toContain('href=')
    expect(result).not.toContain('example.com')
  })

  test('preserves section and inset headings around their nested prose', () => {
    expect(
      renderEntriesToText([
        {
          type: 'section',
          name: 'Storm signs',
          entries: [
            {
              type: 'inset',
              name: 'Warning',
              entries: [
                { type: 'insetReadaloud', name: 'Read aloud', entries: ['The sky darkens.'] },
              ],
            },
          ],
        },
      ]),
    ).toBe('Storm signs Warning Read aloud The sky darkens.')
  })

  test('renders an entries object with name and nested text', () => {
    const result = renderEntry({
      type: 'entries',
      name: 'Feature Name',
      entries: ['Description text.'],
    })
    expect(result).toContain('<strong>Feature Name</strong>')
    expect(result).toContain('Description text.')
  })

  test('renders a list object as an unordered list', () => {
    const result = renderEntry({ type: 'list', items: ['Item A', 'Item B'] })
    expect(result).toContain('<ul>')
    expect(result).toContain('<li><p>Item A</p></li>')
    expect(result).toContain('<li><p>Item B</p></li>')
  })

  test('shares attack tag labels and signed bonuses between inline rules and text export', () => {
    const entries = [
      '{@atk mw,rw} {@hit -2} to hit.',
      '{@atkr m} {@hit +3}.',
      '{@atk Extra wording} {@hitYourSpellAttack} to hit.',
      '{@atk ms,rs} {@hitYourSpellAttack Bonus equals your spell attack modifier}.',
      '{@atk m} {@dcYourSpellSave uses your class DC}.',
    ]
    const inline = renderEntry({ type: 'entries', entries })
    expect(inline).toContain('Melee or Ranged Weapon Attack:')
    expect(inline).toContain('Melee Attack Roll:')
    expect(inline).toContain('Melee or Ranged Spell Attack:')
    expect(renderEntriesToText(entries)).toBe(
      'Melee or Ranged Weapon Attack: -2 to hit. Melee Attack Roll: +3 . Extra wording your spell attack modifier to hit. Melee or Ranged Spell Attack: Bonus equals your spell attack modifier. Melee Attack: uses your class DC.',
    )
  })

  test('renders option groups with nested entries and source-qualified optional features', () => {
    const result = renderEntry({
      type: 'options',
      entries: [
        { type: 'refOptionalfeature', optionalfeature: ' Brace | TCE ' },
        { type: 'refOptionalfeature', optionalfeature: 'Precision Attack' },
        {
          type: 'refOptionalfeature',
          name: 'Hill Rune (7th Level or Higher)',
          optionalfeature: 'Hill Rune|TCE',
        },
        { type: 'entries', name: 'Another option', entries: ['Rules text.'] },
        { type: 'refOptionalfeature', optionalfeature: '|TCE' },
      ],
    })
    const list = document.createElement('div')
    list.innerHTML = result
    expect(list.querySelectorAll('ul > li')).toHaveLength(4)
    expect(
      [...list.querySelectorAll('[data-hover-type="optionalfeature"]')].map((option) => [
        option.getAttribute('data-hover-name'),
        option.getAttribute('data-hover-source'),
      ]),
    ).toEqual([
      ['Brace', 'TCE'],
      ['Precision Attack', 'PHB'],
      ['Hill Rune', 'TCE'],
    ])
    expect(list.textContent).toContain('Hill Rune (7th Level or Higher)')
    expect(list.textContent).toContain('Rules text.')
  })

  test('renders a table with headers and rows', () => {
    const result = renderEntry({
      type: 'table',
      colLabels: ['Level', 'Slots'],
      rows: [['1', '2']],
    })
    expect(result).toContain('<table')
    expect(result).toContain('Level')
    expect(result).toContain('Slots')
    expect(result).toContain('<td')
  })

  test('preserves numeric values, authored cells, padded rolls and footnotes in table text', () => {
    const table = {
      type: 'table',
      colLabels: ['Roll', 'Result'],
      rows: [
        [{ type: 'cell', roll: { exact: 1, pad: true } }, 0],
        [{ type: 'cell', roll: { min: 2, max: 8, pad: true } }, 'Keep going'],
        [
          { type: 'cell', entry: '{@b Face card}', roll: { exact: 9 } },
          { type: 'cell', roll: { min: 10 } },
        ],
      ],
      footnotes: ['{@i Roll again} when instructed.'],
    }
    const preview = document.createElement('div')
    preview.innerHTML = renderEntry(table)
    expect([...preview.querySelectorAll('tbody td')].map((cell) => cell.textContent)).toEqual([
      '01',
      '0',
      '02-08',
      'Keep going',
      'Face card',
      '',
    ])
    expect(preview.querySelector('tfoot em')?.textContent).toBe('Roll again')
    expect(renderEntriesToText([table])).toBe(
      'Roll Result 01 0 02-08 Keep going Face card Roll again when instructed.',
    )
  })

  test('shares native typed table values with safe headerless text and progression review', () => {
    const table = {
      type: 'table',
      rows: [
        [
          {
            type: 'dice',
            toRoll: [
              { number: 1, faces: 6 },
              { number: 2, faces: 4 },
            ],
            rollable: true,
          },
          { type: 'bonus', value: -2 },
          { type: 'bonusSpeed', value: 0 },
        ],
        [
          { type: 'cell', entry: { type: 'bonus', value: 0 } },
          { type: 'bonusSpeed', value: 10 },
          { type: 'dice', toRoll: [{ number: 1, faces: 8 }] },
        ],
      ],
      footnotes: ['Safe {@b rules} <script>alert(1)</script>'],
    }
    const preview = document.createElement('div')
    preview.innerHTML = renderEntry(table)
    expect(preview.querySelector('thead')).toBeNull()
    expect([...preview.querySelectorAll('tbody td')].map((cell) => cell.textContent)).toEqual([
      '1d6+2d4',
      '-2',
      '—',
      '+0',
      '+10 ft.',
      '1d8',
    ])
    expect(preview.querySelector('tfoot td')?.getAttribute('colspan')).toBe('3')
    expect(preview.querySelector('script')).toBeNull()
    expect(renderEntriesToText([table])).toContain('1d6+2d4 -2 — +0 +10 ft. 1d8')
    for (const value of [
      { type: 'dice', toRoll: [{ number: 1, faces: '6' }] },
      { type: 'bonus', value: '<img src=x onerror=alert(1)>' },
      { type: 'dice', toRoll: [{ number: 1, faces: 6, modifier: 2 }] },
    ])
      expect(renderEntry(value)).toBe('')
  })

  test('renders inset by flattening its entries', () => {
    const result = renderEntry({ type: 'inset', entries: ['Inset text.'] })
    expect(result).toBe('<p>Inset text.</p>')
  })

  test('preserves scoped class and subclass feature references for previews', () => {
    const result = renderEntry(
      'Use {@classFeature Extra Attack|Fighter|PHB|5|PHB} with {@subclassFeature Arcane Ward|Wizard|PHB|Abjuration|PHB|2|PHB|the ward}.',
    )

    expect(result).toContain('data-hover-type="classFeature"')
    expect(result).toContain('data-hover-class-name="Fighter"')
    expect(result).toContain('data-hover-type="subclassFeature"')
    expect(result).toContain('data-hover-subclass-name="Abjuration"')
    expect(result).toContain('>the ward</span>')
  })

  test('handles refSubclassFeature with a subclassFeature string — renders feature name as fallback', () => {
    const result = renderEntry({
      type: 'refSubclassFeature',
      subclassFeature: 'Arcane Ward|Wizard||Abjuration|PHB|2',
    })
    expect(result).toContain('Arcane Ward')
    expect(result).toContain('text-muted-foreground')
  })

  test('handles refSubclassFeature with a name field when subclassFeature is absent', () => {
    const result = renderEntry({
      type: 'refSubclassFeature',
      name: 'My Feature',
    })
    expect(result).toContain('My Feature')
  })

  test('returns empty string for unknown object type', () => {
    expect(renderEntry({ type: 'unknownType' })).toBe('')
  })

  test('returns empty string for null or non-entry values', () => {
    expect(renderEntry(null)).toBe('')
    expect(renderEntry(undefined)).toBe('')
    expect(renderEntry({})).toBe('')
  })
})

// Same five-field display contract as pinned DataUtil.quickreference/TagQuickref.
describe('quick reference display text', () => {
  test.each([
    ['Cover||3||total cover', 'total cover'],
    [' Cover | PHB | 3 | 2 | total cover ', 'total cover'],
    ['Cover|PHB|3|2|', 'Cover'],
    ['Cover||3', 'Cover'],
    ['Cover', 'Cover'],
  ])('renders %s as %s without losing inline styling', (uid, label) => {
    const html = renderEntry(`{@quickref ${uid}}`)
    expect(html).toContain(`>${label}</span>`)
    expect(html).toContain('title="Quick Reference"')
    expect(html).toContain('rules-reference-link')
    expect(renderEntriesToText([`{@quickref ${uid}}`])).toBe(label)
  })
  test.each([
    '{@quickref Cover||3||<img src=x onerror=alert(1)>total cover<script>alert(2)</script>}',
    '{@quickref <img src=x onerror=alert(1)>Cover<script>alert(2)</script>}',
  ])('sanitizes display and fallback labels: %s', (text) => {
    const html = renderEntry(text)
    expect(html).not.toContain('onerror')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('alert(')
  })
  test('leaves neighboring typed references intact', () => {
    const html = renderEntry('Use {@quickref Cover||3||total cover} while {@condition prone}.')
    expect(html).toContain('total cover')
    expect(html).toContain('data-hover-type="condition"')
    expect(
      renderEntriesToText(['Use {@quickref Cover||3||total cover} while {@condition prone}.']),
    ).toBe('Use total cover while prone .')
  })
})
