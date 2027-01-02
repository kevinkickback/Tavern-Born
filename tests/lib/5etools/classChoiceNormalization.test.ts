import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import {
  getProgressiveChoiceGainCount,
  getRequiredChoiceSelectionCount,
  normalizeClassChoices,
  normalizeSubclassRules,
} from '@/lib/5etools/classChoiceNormalization'
import { getFeatProgressionIssue } from '@/lib/5etools/classFeatProgression'
import { parseClasses } from '@/lib/5etools/parsers'
import { getClassChoiceDeclaration } from '@/lib/character/classChoiceIdentity'
import type { Class5e, ClassFeatureReference, SubclassFeatureReference } from '@/types/5etools'

const hasConfiguredCorpus = existsSync(join(process.cwd(), 'data', 'class', 'index.json'))

test.each([
  ['class', 'options'],
  ['class', 'filter'],
  ['subclass', 'options'],
  ['subclass', 'filter'],
  ['subclass', 'creature'],
] as const)('materialized %s %s declarations preserve complete copied targets without rewriting raw UIDs', (kind, route) => {
  const entries =
    route === 'options'
      ? [
          {
            type: 'options',
            count: 1,
            entries: [
              { type: 'refClassFeature', classFeature: 'Benefit|Encoded Parent|PHB|3|TCE' },
            ],
          },
        ]
      : route === 'filter'
        ? [
            "Choose one {@filter artisan's tools|items|source=phb|type=artisan's tools} of your choice.",
          ]
        : [
            'Choose its stat block: {@creature Beast of the Land|TCE} or {@creature Beast of the Sky|TCE}.',
          ]
  const ref = {
    ref: '',
    name: 'Training',
    className: 'Encoded Parent',
    classSource: 'PHB',
    source: 'TCE',
    level: 3,
    subclassShortName: 'Encoded School',
    subclassSource: 'PHB',
    feature: {
      name: 'Training',
      className: 'Encoded Parent',
      classSource: 'PHB',
      source: 'TCE',
      level: 9,
      subclassShortName: 'Encoded School',
      subclassSource: 'PHB',
      entries,
    },
  }
  const normalize = (value: typeof ref) =>
    kind === 'class'
      ? normalizeClassChoices({ name: 'Selected Parent', source: 'XPHB' }, [value]).choices
      : normalizeSubclassRules(
          { name: 'Selected Parent', source: 'XPHB' },
          { name: 'Selected School', source: 'XPHB' },
          [value],
        ).choices
  const before = structuredClone(ref)
  const target =
    kind === 'class'
      ? 'class-feature|training|encoded parent|phb|3|tce'
      : 'subclass-feature|training|encoded parent|phb|encoded school|phb|3|tce'
  const choice = normalize(ref)[0]
  expect(choice).toBeDefined()
  expect(getClassChoiceDeclaration(choice)).toEqual({ target })
  expect(choice.owner.name).toBe('Selected Parent')
  expect(choice.owner.source).toBe('XPHB')
  expect(ref).toEqual(before)
  expect(
    getClassChoiceDeclaration(normalize({ ...ref, ref: undefined } as unknown as typeof ref)[0]),
  ).toEqual({ target })
  expect(getClassChoiceDeclaration(normalize({ ...ref, className: '' })[0])).toEqual({})
  expect(
    normalize({
      ...ref,
      ref:
        kind === 'class'
          ? 'Training|Encoded Parent|PHB|3junk|TCE'
          : 'Training|Encoded Parent|PHB|Encoded School|PHB|3junk|TCE',
    }),
  ).toEqual([])
  const attached = normalize({ ...ref, level: undefined } as unknown as typeof ref)[0]
  expect(attached.level).toBe(9)
  expect(getClassChoiceDeclaration(attached)?.target).toBe(target.replace('|3|tce', '|9|tce'))
})

function featureRef(
  name: string,
  level: number,
  entries: unknown[],
  source = 'XPHB',
): ClassFeatureReference {
  return {
    ref: `${name}|Test Class|${source}|${level}`,
    name,
    source,
    className: 'Test Class',
    classSource: source,
    level,
    feature: { name, source, level, entries },
  }
}

function loadParsedClass(fileName: string, name: string, source = 'XPHB'): Class5e {
  const payload = JSON.parse(readFileSync(join(process.cwd(), 'data', 'class', fileName), 'utf8'))
  const parsed = parseClasses(payload) as Class5e[]
  const classData = parsed.find((entry) => entry.name === name && entry.source === source)
  if (!classData) throw new Error(`Missing ${name}|${source} in ${fileName}`)
  return classData
}

function subclassFeatureRef(
  name: string,
  entries: unknown[],
  source = 'PHB',
  variant = false,
): SubclassFeatureReference {
  return {
    ref: `${name}|Ranger|PHB|Beast Master|PHB|3|${source}`,
    name,
    source,
    className: 'Ranger',
    classSource: 'PHB',
    subclassShortName: 'Beast Master',
    subclassSource: 'PHB',
    level: 3,
    feature: {
      name,
      source,
      level: 3,
      entries,
      ...(variant ? { isClassFeatureVariant: true } : {}),
    },
  }
}

test('a malformed feat with a colliding raw name cannot recover an invocation pool through prose or tables', () => {
  const raw = JSON.parse(readFileSync('resources/srd/data/class/class-warlock.json', 'utf8')) as {
    class: Class5e[]
  }
  const warlock = raw.class.find(({ name, source }) => name === 'Warlock' && source === 'PHB')!
  warlock.featProgression = [
    { name: 'Eldritch Invocations!', category: ['G'], progression: { '2': -1 } },
  ]
  const parsed = (parseClasses(raw) as Class5e[]).find(({ source }) => source === 'PHB')!
  expect(
    parsed.normalizedRules?.choices.some(({ label }) => label === 'Eldritch Invocations'),
  ).toBe(false)
  expect(parsed.normalizedRules?.choiceDiagnostics).toContainEqual(
    expect.objectContaining({ featureName: 'Feat progression' }),
  )
})

describe('class choice normalization', () => {
  test('normalizes a classic Beast Master companion as a filtered creature choice', () => {
    const rules = normalizeSubclassRules(
      { name: 'Ranger', source: 'PHB' },
      { name: 'Beast Master', source: 'PHB' },
      [
        subclassFeatureRef("Ranger's Companion", [
          'Choose a {@filter beast that is no larger than Medium and that has a challenge rating of 1/4 or lower|bestiary|challenge rating=[&0;&1/4]|type=beast|size=f;d;t;s;m|miscellaneous=!swarm}.',
        ]),
      ],
    )

    expect(rules.choiceDiagnostics).toEqual([])
    expect(rules.choices).toHaveLength(1)
    expect(rules.choices[0]).toMatchObject({
      kind: 'creature',
      owner: {
        type: 'subclass',
        name: 'Ranger',
        source: 'PHB',
        subclassName: 'Beast Master',
        subclassSource: 'PHB',
        featureName: "Ranger's Companion",
      },
      optionFilter: {
        entityType: 'creature',
        creatureTypes: ['beast'],
        sizes: ['f', 'd', 't', 's', 'm'],
        challengeRatingMaximum: 0.25,
        excludeSwarms: true,
      },
      minimumSelections: 1,
      maximumSelections: 1,
    })
  })

  test('normalizes primal companion stat blocks and preserves replacement metadata', () => {
    const rules = normalizeSubclassRules(
      { name: 'Ranger', source: 'PHB' },
      { name: 'Beast Master', source: 'PHB' },
      [
        subclassFeatureRef(
          'Primal Companion',
          [
            "3rd-level Beast Master variant feature, which replaces the Ranger's Companion feature.",
            'Choose its stat block—{@creature Beast of the Land|TCE}, {@creature Beast of the Sea|TCE}, or {@creature Beast of the Sky|TCE}.',
          ],
          'TCE',
          true,
        ),
      ],
    )

    expect(rules.choices[0]).toMatchObject({
      kind: 'creature',
      featureVariant: { replacesFeatureName: "Ranger's Companion" },
      options: [
        { entityType: 'creature', name: 'Beast of the Land', source: 'TCE' },
        { entityType: 'creature', name: 'Beast of the Sea', source: 'TCE' },
        { entityType: 'creature', name: 'Beast of the Sky', source: 'TCE' },
      ],
    })
  })

  test('qualifies source-less creature tags with the feature source', () => {
    const rules = normalizeSubclassRules(
      { name: 'Ranger', source: 'PHB' },
      { name: 'Beast Master', source: 'PHB' },
      [
        subclassFeatureRef(
          'Primal Companion',
          ['Choose its stat block—{@creature Beast of the Land} or {@creature Beast of the Sea}.'],
          'TCE',
        ),
      ],
    )

    expect(rules.choices[0]?.options).toEqual([
      { entityType: 'creature', name: 'Beast of the Land', source: 'TCE' },
      { entityType: 'creature', name: 'Beast of the Sea', source: 'TCE' },
    ])
  })

  test('normalizes nested subclass feature option blocks', () => {
    const root = subclassFeatureRef('Hunter', [
      {
        type: 'refSubclassFeature',
        subclassFeature: "Hunter's Prey|Ranger|PHB|Hunter|PHB|3",
        feature: {
          name: "Hunter's Prey",
          source: 'PHB',
          level: 3,
          entries: [
            {
              type: 'options',
              count: 1,
              entries: [
                {
                  type: 'refSubclassFeature',
                  subclassFeature: 'Colossus Slayer|Ranger|PHB|Hunter|PHB|3',
                },
                {
                  type: 'refSubclassFeature',
                  subclassFeature: 'Horde Breaker|Ranger|PHB|Hunter|PHB|3',
                },
              ],
            },
          ],
        },
      },
    ])

    const rules = normalizeSubclassRules(
      { name: 'Ranger', source: 'PHB' },
      { name: 'Hunter', source: 'PHB' },
      [root],
    )

    expect(rules.choiceDiagnostics).toEqual([])
    expect(rules.choices[0]).toMatchObject({
      label: "Hunter's Prey",
      kind: 'subclass-feature',
      options: [
        { entityType: 'subclassFeature', name: 'Colossus Slayer', source: 'PHB' },
        { entityType: 'subclassFeature', name: 'Horde Breaker', source: 'PHB' },
      ],
    })
  })

  test('reports subclass option blocks with an invalid explicit selection count', () => {
    const rules = normalizeSubclassRules(
      { name: 'Ranger', source: 'PHB' },
      { name: 'Hunter', source: 'PHB' },
      [
        subclassFeatureRef('Uncounted Tactic', [
          {
            type: 'options',
            count: 0,
            entries: [
              {
                type: 'refSubclassFeature',
                subclassFeature: 'First Tactic|Ranger|PHB|Hunter|PHB|3',
              },
              {
                type: 'refSubclassFeature',
                subclassFeature: 'Second Tactic|Ranger|PHB|Hunter|PHB|3',
              },
            ],
          },
        ]),
      ],
    )

    expect(rules.choices).toEqual([])
    expect(rules.choiceDiagnostics).toEqual([
      expect.objectContaining({
        code: 'invalid-count',
        subclassName: 'Hunter',
        featureName: 'Uncounted Tactic',
      }),
    ])
  })

  test('treats count-less subclass option blocks as presentation groups', () => {
    const rules = normalizeSubclassRules(
      { name: 'Fighter', source: 'PHB' },
      { name: 'Psi Warrior', source: 'TCE' },
      [
        {
          ...subclassFeatureRef('Psionic Power', [
            {
              type: 'options',
              entries: [
                {
                  type: 'refSubclassFeature',
                  subclassFeature: 'Protective Field|Fighter|PHB|Psi Warrior|TCE|3',
                },
                {
                  type: 'refSubclassFeature',
                  subclassFeature: 'Psionic Strike|Fighter|PHB|Psi Warrior|TCE|3',
                },
              ],
            },
          ]),
          className: 'Fighter',
          subclassShortName: 'Psi Warrior',
          subclassSource: 'TCE',
        },
      ],
    )

    expect(rules.choices).toEqual([])
    expect(rules.choiceDiagnostics).toEqual([])
  })

  test('normalizes source-qualified class feature option references', () => {
    const result = normalizeClassChoices({ name: 'Test Class', source: 'XPHB' }, [
      featureRef('Sacred Order', 1, [
        {
          type: 'options',
          count: 1,
          entries: [
            { type: 'refClassFeature', classFeature: 'Protector|Test Class|XPHB|1|XPHB' },
            { type: 'refClassFeature', classFeature: 'Scholar|Test Class|XPHB|1|XPHB' },
          ],
        },
      ]),
    ])

    expect(result.diagnostics).toEqual([])
    expect(result.choices[0]).toMatchObject({
      id: 'class:test-class|xphb|choice:sacred-order|1',
      label: 'Sacred Order',
      kind: 'class-feature',
      owner: {
        type: 'class',
        name: 'Test Class',
        source: 'XPHB',
        featureName: 'Sacred Order',
      },
      level: 1,
      minimumSelections: 1,
      maximumSelections: 1,
      options: [
        { entityType: 'classFeature', name: 'Protector', source: 'XPHB' },
        { entityType: 'classFeature', name: 'Scholar', source: 'XPHB' },
      ],
      source: { kind: 'class-feature-options' },
    })
    expect(getRequiredChoiceSelectionCount(result.choices[0]!, 0)).toBe(0)
    expect(getRequiredChoiceSelectionCount(result.choices[0]!, 1)).toBe(1)
    expect(getRequiredChoiceSelectionCount(result.choices[0]!, 20)).toBe(1)
  })

  test('reports option blocks whose count or references cannot be represented safely', () => {
    const result = normalizeClassChoices({ name: 'Test Class', source: 'HB' }, [
      featureRef('Uncounted Choice', 2, [{ type: 'options', entries: [{ name: 'One' }] }], 'HB'),
      featureRef('Unresolved Choice', 3, [{ type: 'options', count: 1, entries: ['prose'] }], 'HB'),
    ])

    expect(result.choices).toEqual([])
    expect(result.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      'invalid-count',
      'unresolved-options',
    ])
    for (const block of [
      {
        count: 1,
        entries: [{ type: 'refOptionalfeature', optionalfeature: 'One' }, 'unsupported'],
      },
      { count: 1.5, entries: [{ type: 'refOptionalfeature', optionalfeature: 'One' }] },
      { count: 1, entries: [{ type: 'refOptionalfeature', optionalfeature: 'One|PHB|wrong' }] },
      {
        count: 1,
        entries: [
          { type: 'refOptionalfeature', optionalfeature: 'One' },
          { type: 'refOptionalfeature', optionalfeature: 'One|PHB' },
        ],
      },
      { count: 2, entries: [{ type: 'refOptionalfeature', optionalfeature: 'One' }] },
    ]) {
      const rejected = normalizeClassChoices(
        { name: 'Test Class', source: 'HB' },
        [featureRef('Invalid Choice', 2, [{ type: 'options', ...block }], 'HB')],
        { declarationsOnly: true },
      )
      expect(rejected.choices).toEqual([])
      expect(rejected.diagnostics).toHaveLength(1)
    }
  })

  test('normalizes typed entity references in direct option blocks', () => {
    for (const mode of [undefined, { declarationsOnly: true } as const]) {
      const result = normalizeClassChoices(
        { name: 'Test Class', source: 'TST' },
        [
          featureRef(
            'Optional Paths',
            2,
            [
              {
                type: 'options',
                count: 1,
                entries: [
                  { type: 'refOptionalfeature', optionalfeature: 'First Path' },
                  { type: 'refOptionalfeature', optionalfeature: 'Second Path|TST' },
                ],
              },
            ],
            'TST',
          ),
        ],
        mode,
      )

      expect(result.diagnostics).toEqual([])
      expect(result.choices[0]).toMatchObject({
        kind: 'optional-feature',
        options: [
          { entityType: 'optionalFeature', name: 'First Path', source: 'PHB' },
          { entityType: 'optionalFeature', name: 'Second Path', source: 'TST' },
        ],
      })
    }
  })

  test('uses an optional-feature progression as the single choice-count owner', () => {
    const result = normalizeClassChoices(
      {
        name: 'Test Class',
        source: 'TST',
        optionalfeatureProgression: [
          { name: 'Mystic Techniques', featureType: ['MT'], progression: { '2': 2, '8': 3 } },
        ],
      },
      [
        featureRef(
          'Independent Gift',
          2,
          [
            {
              type: 'options',
              count: 1,
              entries: [{ type: 'refOptionalfeature', optionalfeature: 'Gift|TST' }],
            },
          ],
          'TST',
        ),
        featureRef(
          'Mystic Technique Options',
          2,
          [
            {
              type: 'options',
              entries: [
                { type: 'refOptionalfeature', optionalfeature: 'First Technique|TST' },
                { type: 'refOptionalfeature', optionalfeature: 'Second Technique|TST' },
              ],
            },
          ],
          'TST',
        ),
      ],
    )

    expect(result.diagnostics).toEqual([])
    expect(result.choices).toHaveLength(2)
    expect(result.choices.find(({ label }) => label === 'Independent Gift')).toMatchObject({
      minimumSelections: 1,
    })
    const progression = result.choices.find(({ label }) => label === 'Mystic Techniques')!
    expect(progression).toMatchObject({
      label: 'Mystic Techniques',
      kind: 'optional-feature',
      optionFilter: { entityType: 'optionalFeature', featureTypes: ['MT'] },
    })
    expect(getRequiredChoiceSelectionCount(progression!, 2)).toBe(2)
    expect(getRequiredChoiceSelectionCount(progression!, 8)).toBe(3)
    const invalidBacked = normalizeClassChoices(
      {
        name: 'Test Class',
        source: 'TST',
        optionalfeatureProgression: [
          { name: 'Mystic Techniques', featureType: ['MT'], progression: { '2': 2 } },
        ],
      },
      [
        featureRef(
          'Mystic Technique Options',
          2,
          [
            {
              type: 'options',
              count: 1.5,
              entries: [{ type: 'refOptionalfeature', optionalfeature: 'First Technique|TST' }],
            },
          ],
          'TST',
        ),
      ],
      { declarationsOnly: true },
    )
    expect(invalidBacked.diagnostics.map(({ code }) => code)).toEqual(['invalid-count'])
    expect(invalidBacked.choices.map(({ label }) => label)).toEqual(['Mystic Techniques'])
  })

  test('normalizes cumulative optional-feature progression and replacement rules', () => {
    const [metamagic] = normalizeClassChoices(
      {
        name: 'Sorcerer',
        source: 'XPHB',
        optionalfeatureProgression: [
          { name: 'Metamagic', featureType: ['MM'], progression: { '2': 2, '10': 4, '17': 6 } },
        ],
      },
      [
        {
          ...featureRef('Metamagic', 2, [
            'Whenever you gain a Sorcerer level, you can replace one of your Metamagic options.',
          ]),
          ref: 'Metamagic|Sorcerer|XPHB|2',
          className: 'Sorcerer',
        },
      ],
    ).choices

    expect(metamagic).toMatchObject({
      kind: 'optional-feature',
      level: 2,
      maximumSelections: 6,
      optionFilter: { entityType: 'optionalFeature', featureTypes: ['MM'] },
      replacement: { cadence: 'class-level', maximumPerEvent: 1 },
    })
    expect(getRequiredChoiceSelectionCount(metamagic!, 1)).toBe(0)
    expect(getRequiredChoiceSelectionCount(metamagic!, 2)).toBe(2)
    expect(getRequiredChoiceSelectionCount(metamagic!, 10)).toBe(4)
    expect(getRequiredChoiceSelectionCount(metamagic!, 17)).toBe(6)
  })

  test('merges source-provided ASI replacement rules into an optional-feature progression', () => {
    const [techniques] = normalizeClassChoices(
      {
        name: 'Test Class',
        source: 'TST',
        optionalfeatureProgression: [
          { name: 'Mystic Techniques', featureType: ['MT'], progression: { '2': 2 } },
        ],
      },
      [
        featureRef('Mystic Techniques', 2, ['You learn two techniques.'], 'TST'),
        featureRef(
          'Mystic Versatility',
          4,
          [
            'Whenever you reach a level in this class that grants the Ability Score Improvement feature, you can replace a {@filter Mystic Technique|optionalfeatures|feature type=MT} you know with another.',
          ],
          'TST',
        ),
      ],
    ).choices

    expect(techniques?.replacement).toEqual({ cadence: 'asi-level', maximumPerEvent: 1 })
  })

  test('does not report descriptive or runtime filter links as build choices', () => {
    const result = normalizeClassChoices({ name: 'Test Class', source: 'TST' }, [
      featureRef(
        'Weapon Definition',
        1,
        [
          'Weapons for this feature are any {@filter simple melee weapons|items|type=simple weapon}.',
        ],
        'TST',
      ),
      featureRef(
        'Active Technique',
        2,
        [
          'While this technique is active, you can use two of your {@filter Mystic Techniques|optionalfeatures|feature type=MT} at once.',
        ],
        'TST',
      ),
    ])

    expect(result).toEqual({ choices: [], diagnostics: [] })
  })

  test('normalizes Weapon Mastery capacity from the class table, not as a resource', () => {
    const [mastery] = normalizeClassChoices(
      {
        name: 'Fighter',
        source: 'XPHB',
        classTableGroups: [
          {
            colLabels: ['Second Wind', 'Weapon Mastery'],
            rows: [
              [2, 3],
              [2, 3],
              [2, 3],
              [3, 4],
            ],
          },
        ],
      },
      [
        {
          ...featureRef('Weapon Mastery', 1, [
            'Choose three kinds of {@filter weapons|items|type=simple weapon;martial weapon} whose Weapon Mastery properties you can use. Whenever you finish a Long Rest, you can change one of those weapon choices.',
          ]),
          ref: 'Weapon Mastery|Fighter|XPHB|1',
          className: 'Fighter',
        },
      ],
    ).choices

    expect(mastery).toMatchObject({
      kind: 'item',
      optionFilter: {
        entityType: 'item',
        itemTypes: ['simple weapon', 'martial weapon'],
        requiresMastery: true,
      },
      replacement: { cadence: 'long-rest', maximumPerEvent: 1 },
    })
    expect(getRequiredChoiceSelectionCount(mastery!, 1)).toBe(3)
    expect(getRequiredChoiceSelectionCount(mastery!, 4)).toBe(4)
    expect(getProgressiveChoiceGainCount(mastery!, 4)).toBeUndefined()
  })

  test('preserves weapon-range restrictions from item filter tags', () => {
    const [mastery] = normalizeClassChoices(
      {
        name: 'Barbarian',
        source: 'XPHB',
        classTableGroups: [{ colLabels: ['Weapon Mastery'], rows: [[2]] }],
      },
      [
        {
          ...featureRef('Weapon Mastery', 1, [
            'Choose two kinds of {@filter Simple|items|type=simple weapon;melee weapon=sand} or {@filter Martial Melee weapons|items|type=martial weapon;melee weapon=sand} of your choice whose Weapon Mastery properties you can use.',
          ]),
          ref: 'Weapon Mastery|Barbarian|XPHB|1',
          className: 'Barbarian',
        },
      ],
    ).choices

    expect(mastery?.optionFilter).toEqual({
      entityType: 'item',
      anyOf: [
        {
          entityType: 'item',
          itemTypes: ['simple weapon'],
          weaponRanges: ['melee'],
        },
        {
          entityType: 'item',
          itemTypes: ['martial weapon'],
          weaponRanges: ['melee'],
        },
      ],
      requiresMastery: true,
    })
  })

  test('normalizes 2024 fighting-style feat filters without guessing option names', () => {
    const [style] = normalizeClassChoices({ name: 'Fighter', source: 'XPHB' }, [
      {
        ...featureRef('Fighting Style', 1, [
          'You gain a {@filter Fighting Style feat|feats|category=FS} of your choice.',
        ]),
        ref: 'Fighting Style|Fighter|XPHB|1',
        className: 'Fighter',
      },
    ]).choices

    expect(style).toMatchObject({
      kind: 'feat',
      level: 1,
      optionFilter: { entityType: 'feat', categories: ['FS'] },
    })
    const declaration = {
      name: 'Fighting Style',
      category: ['FS', 'FS:T'],
      progression: { '1': 1, '4': 2 },
    }
    const owner = { name: 'Test Class', source: 'TST', featProgression: [declaration] }
    const refs = [
      featureRef(
        'Fighting Style',
        1,
        ['You gain a {@filter Fighting Style feat|feats|category=FS} of your choice.'],
        'TST',
      ),
      featureRef(
        'Second Style',
        6,
        ['Choose one {@filter Fighting Style feat|feats|category=FS} of your choice.'],
        'TST',
      ),
    ]
    const native = normalizeClassChoices(owner, refs)
    expect(native.diagnostics).toEqual([])
    expect(native.choices.map(({ label }) => label)).toEqual(['Fighting Style', 'Second Style'])
    expect(native.choices[0]).toMatchObject({
      optionFilter: { entityType: 'feat', categories: ['FS', 'FS:T'] },
      source: { field: 'featProgression[0]' },
    })
    expect(getRequiredChoiceSelectionCount(native.choices[0]!, 3)).toBe(1)
    expect(getRequiredChoiceSelectionCount(native.choices[0]!, 4)).toBe(2)
    expect(normalizeClassChoices(owner, refs, { declarationsOnly: true }).choices).toEqual([
      native.choices[0],
    ])
    const subclass = normalizeSubclassRules(
      owner,
      { name: 'School', source: 'TST', featProgression: [declaration] },
      [],
    )
    expect(subclass.choices[0]).toMatchObject({
      owner: { type: 'subclass', subclassName: 'School' },
      selectionCountByLevel: native.choices[0]!.selectionCountByLevel,
    })
    for (const progression of [
      { '*': 1 },
      { '0': 1 },
      { '21': 1 },
      { '1': 1.5 },
      { '1': 33 },
      { '1': 2, '4': 1 },
      { '1': 0 },
      [1],
    ] as Array<number[] | Record<string, number>>) {
      const invalid = { ...owner, featProgression: [{ ...declaration, progression }] }
      expect(getFeatProgressionIssue(invalid)).toBeDefined()
      expect(normalizeClassChoices(invalid, refs).choices.map(({ label }) => label)).not.toContain(
        'Fighting Style',
      )
    }
    expect(
      getFeatProgressionIssue({
        ...owner,
        optionalfeatureProgression: [
          { name: 'Fighting Style!', featureType: ['T'], progression: { '1': 1 } },
        ],
      }),
    ).toBeDefined()
  })

  test('normalizes a source-filtered plural choice count without a class table', () => {
    const [choice] = normalizeClassChoices({ name: 'Test Class', source: 'TST' }, [
      featureRef(
        'Practiced Items',
        2,
        [
          'Your training lets you use two kinds of {@filter implements|items|type=tool} of your choice with which you have proficiency. Whenever you finish a Long Rest, you can change those choices.',
        ],
        'TST',
      ),
    ]).choices

    expect(choice).toMatchObject({
      label: 'Practiced Items',
      kind: 'item',
      minimumSelections: 2,
      maximumSelections: 2,
      optionFilter: {
        entityType: 'item',
        itemTypes: ['tool'],
        requiresProficiency: true,
      },
      replacement: { cadence: 'long-rest', maximumPerEvent: 'all' },
    })
    expect(getRequiredChoiceSelectionCount(choice!, 1)).toBe(0)
    expect(getRequiredChoiceSelectionCount(choice!, 2)).toBe(2)
  })

  test.runIf(hasConfiguredCorpus)(
    'covers the required 2024 core choice families in the configured corpus',
    () => {
      const cleric = loadParsedClass('class-cleric.json', 'Cleric')
      const druid = loadParsedClass('class-druid.json', 'Druid')
      const sorcerer = loadParsedClass('class-sorcerer.json', 'Sorcerer')
      const warlock = loadParsedClass('class-warlock.json', 'Warlock')
      const barbarian = loadParsedClass('class-barbarian.json', 'Barbarian')
      const fighter = loadParsedClass('class-fighter.json', 'Fighter')
      const paladin = loadParsedClass('class-paladin.json', 'Paladin')
      const ranger = loadParsedClass('class-ranger.json', 'Ranger')
      const rogue = loadParsedClass('class-rogue.json', 'Rogue')

      expect(cleric.normalizedRules?.choices).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ label: 'Divine Order', maximumSelections: 1 }),
        ]),
      )
      expect(druid.normalizedRules?.choices).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ label: 'Primal Order', maximumSelections: 1 }),
          expect.objectContaining({ label: 'Elemental Fury', level: 7, maximumSelections: 1 }),
        ]),
      )
      expect(sorcerer.normalizedRules?.choices).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ label: 'Metamagic', kind: 'optional-feature' }),
        ]),
      )
      expect(warlock.normalizedRules?.choices).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            label: 'Eldritch Invocations',
            optionFilter: expect.objectContaining({ featureTypes: ['EI'] }),
          }),
        ]),
      )
      expect(barbarian.normalizedRules?.choices).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            label: 'Weapon Mastery',
            optionFilter: expect.objectContaining({
              requiresMastery: true,
              anyOf: expect.arrayContaining([expect.objectContaining({ weaponRanges: ['melee'] })]),
            }),
          }),
        ]),
      )
      expect(fighter.normalizedRules?.choices).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            label: 'Weapon Mastery',
            kind: 'item',
            optionFilter: expect.objectContaining({ requiresMastery: true }),
          }),
          expect.objectContaining({ label: 'Fighting Style', kind: 'feat' }),
        ]),
      )
      for (const classData of [paladin, ranger, rogue]) {
        expect(classData.normalizedRules?.choices).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              label: 'Weapon Mastery',
              kind: 'item',
              maximumSelections: 2,
              optionFilter: expect.objectContaining({
                requiresProficiency: true,
                requiresMastery: true,
              }),
              replacement: { cadence: 'long-rest', maximumPerEvent: 'all' },
            }),
          ]),
        )
      }
    },
  )

  test.runIf(hasConfiguredCorpus)(
    'discovers Beast Master companion choices from the configured ranger data',
    () => {
      const classicRanger = loadParsedClass('class-ranger.json', 'Ranger', 'PHB')
      const revisedRanger = loadParsedClass('class-ranger.json', 'Ranger', 'XPHB')
      const classicBeastMaster = classicRanger.subclasses?.find(
        (subclass) =>
          subclass.name === 'Beast Master' &&
          subclass.source === 'PHB' &&
          subclass.classSource === 'PHB',
      )
      const revisedBeastMaster = revisedRanger.subclasses?.find(
        (subclass) => subclass.name === 'Beast Master' && subclass.source === 'XPHB',
      )

      expect(classicBeastMaster?.normalizedRules?.choices).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            label: "Ranger's Companion",
            kind: 'creature',
            optionFilter: expect.objectContaining({ challengeRatingMaximum: 0.25 }),
          }),
          expect.objectContaining({
            label: 'Primal Companion',
            kind: 'creature',
            featureVariant: { replacesFeatureName: "Ranger's Companion" },
          }),
        ]),
      )
      expect(revisedBeastMaster?.normalizedRules?.choices).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            label: 'Primal Companion',
            kind: 'creature',
            options: expect.arrayContaining([
              expect.objectContaining({ name: 'Beast of the Land', source: 'XPHB' }),
              expect.objectContaining({ name: 'Beast of the Sea', source: 'XPHB' }),
              expect.objectContaining({ name: 'Beast of the Sky', source: 'XPHB' }),
            ]),
          }),
        ]),
      )
    },
  )

  test('does not classify choices from feature or class names', () => {
    const [choice] = normalizeClassChoices(
      {
        name: 'Any Class',
        source: 'HB',
        classTableGroups: [{ colLabels: ['Practiced Tools'], rows: [[2], [3]] }],
      },
      [
        featureRef(
          'Practiced Tools',
          1,
          [
            'Choose two kinds of {@filter tools|items|type=tool}. Whenever you finish a Long Rest, you can replace one of those choices.',
          ],
          'HB',
        ),
      ],
    ).choices

    expect(choice).toMatchObject({
      label: 'Practiced Tools',
      kind: 'item',
      optionFilter: { entityType: 'item', itemTypes: ['tool'] },
      replacement: { cadence: 'long-rest', maximumPerEvent: 1 },
    })
    expect(getRequiredChoiceSelectionCount(choice!, 1)).toBe(2)
    expect(getRequiredChoiceSelectionCount(choice!, 2)).toBe(3)
  })

  test.runIf(hasConfiguredCorpus)(
    'preserves Artificer plan level gates from the configured tables',
    () => {
      const artificer = loadParsedClass('class-artificer.json', 'Artificer', 'EFA')
      const choice = artificer.normalizedRules?.choices.find(
        (candidate) => candidate.label === 'Replicate Magic Item',
      )
      const levelOf = (name: string) =>
        choice?.options.find((option) => option.name === name)?.minimumClassLevel
      expect([levelOf('Bag of Holding'), levelOf('Boots of Elvenkind')]).toEqual([2, 6])
      expect(choice?.optionFilter?.anyOf?.map((filter) => filter.minimumClassLevel)).toEqual([
        2, 10, 14,
      ])
      expect(choice?.selectionCountByLevel.slice(0, 4)).toEqual([0, 4, 4, 4])
    },
  )
})
