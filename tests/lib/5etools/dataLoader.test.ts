// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import {
  DATA_FETCH_CONCURRENCY,
  DATA_REQUEST_TIMEOUT_MS,
  FiveEToolsDataLoader,
} from '@/lib/5etools/dataLoader'
import { type JsonResourceReader, ResourceHttpError } from '@/lib/5etools/resourceReader'

function makeJsonResponse(jsonData: unknown, ok = true) {
  return new Response(JSON.stringify(jsonData), {
    status: ok ? 200 : 404,
    headers: { 'content-type': 'application/json' },
  })
}

describe('5etools/dataLoader', () => {
  const originalFetch = globalThis.fetch

  test('lists a source declared only by a playable prerelease subclass', async () => {
    const source = 'XUA2025HorrorSubclasses'
    const payload: Record<string, unknown> = {
      'books.json': {
        book: [{ id: source, source, name: 'Horror Subclasses', group: 'prerelease' }],
      },
      'class/index.json': { artificer: 'class-artificer.json' },
      'class/class-artificer.json': {
        class: [{ name: 'Artificer', source: 'XUA2025EberronUpdates' }],
        subclass: [
          {
            name: 'Reanimator',
            shortName: 'Reanimator',
            className: 'Artificer',
            classSource: 'XUA2025EberronUpdates',
            source,
          },
        ],
      },
    }
    const reader: JsonResourceReader = {
      type: 'local',
      async readJson(path) {
        if (!(path in payload)) throw new ResourceHttpError(404, path)
        return payload[path]
      },
    }
    const loader = new FiveEToolsDataLoader(
      { type: 'local', path: 'unused', isValid: true },
      reader,
    )
    const data = await loader.loadAllData({ strictCandidate: true })
    expect(data.sources).toContainEqual(
      expect.objectContaining({
        abbreviation: source.toUpperCase(),
        group: 'playtest',
        hasCharacterOptions: true,
        minimumRuleset: '2024',
      }),
    )
  })

  test.each([
    'indexed dependency',
    'internal copy',
    'undeclared parent',
    'ambiguous parent',
    'wrong parent printing',
    'wrong subclass parent printing',
    'internal subclass printing mismatch',
    'undeclared local subclass parent',
    'subclass parent identity collision',
    'copied subclass parent',
  ])('qualifies the exact class copy scope: %s', async (scenario) => {
    const base = {
      name: 'Guardian',
      source: 'XPHB',
      edition: 'one',
      page: 23,
      hd: { number: 1, faces: 10 },
      proficiency: ['wis', 'cha'],
      startingProficiencies: { armor: ['heavy'], weapons: ['martial'], tools: ['smith tools'] },
      classFeatures: ['Defend|Guardian|XPHB|1'],
    }
    const subclass = {
      name: 'Sentinel',
      shortName: 'Sentinel',
      className: 'Guardian',
      classSource: 'XPHB',
      source: 'XPHB',
    }
    const parentSubclass = {
      ...subclass,
      ...(scenario === 'subclass parent identity collision'
        ? { shortName: 'Sentinel', className: 'Guard|Guardian' }
        : {}),
      ...(scenario === 'copied subclass parent' ? { _copy: subclass } : {}),
      subclassFeatures: ['Watch|Guardian|XPHB|Sentinel|XPHB|3'],
    }
    const copy = {
      name: 'Outrider',
      source: 'SETTING',
      _copy: {
        name: base.name,
        source: scenario === 'wrong parent printing' ? 'PHB' : base.source,
      },
      classFeatures: ['Scout|Outrider|SETTING|1'],
    }
    const internal = [
      'internal copy',
      'internal subclass printing mismatch',
      'undeclared local subclass parent',
      'subclass parent identity collision',
      'copied subclass parent',
    ].includes(scenario)
    const ambiguous = scenario === 'ambiguous parent'
    const declared = scenario !== 'undeclared parent' && !internal
    const parentIds = ['guardian', 'alias', ...(ambiguous ? ['duplicate'] : [])]
    const child = {
      _meta: {
        ...(internal
          ? {
              internalCopies:
                scenario === 'undeclared local subclass parent' ? ['class'] : ['class', 'subclass'],
            }
          : {}),
        ...(declared ? { dependencies: { class: parentIds, subclass: parentIds } } : {}),
      },
      class: internal ? [base, copy] : [copy],
      subclass: [
        ...(internal ? [parentSubclass] : []),
        {
          ...subclass,
          className: copy.name,
          classSource: copy.source,
          source: copy.source,
          _copy: {
            ...subclass,
            ...(['wrong subclass parent printing', 'internal subclass printing mismatch'].includes(
              scenario,
            )
              ? { source: 'PHB' }
              : {}),
            ...(scenario === 'subclass parent identity collision'
              ? { shortName: 'Sentinel|Guard' }
              : {}),
          },
        },
      ],
    }
    const documents: Record<string, unknown> = {
      'class/index.json': {
        outrider: 'class-outrider.json',
        ...(!internal ? { guardian: 'class-guardian.json', alias: 'class-guardian.json' } : {}),
        ...(ambiguous ? { duplicate: 'class-duplicate.json' } : {}),
      },
      'class/class-outrider.json': child,
      'class/class-guardian.json': { class: [base], subclass: [parentSubclass] },
      'class/class-duplicate.json': { class: [base] },
    }
    const onResourceFailure = vi.fn()
    const readJson = vi.fn(async (file: string) => documents[file] ?? {})
    const data = await new FiveEToolsDataLoader(
      { type: 'local', path: 'C:/data', isValid: true, availableResources: ['class/index.json'] },
      { type: 'local', readJson },
    ).loadAllData({ onResourceFailure })
    const imported = data.classes.find((row) => row.name === copy.name)

    if (scenario === 'indexed dependency' || scenario === 'internal copy') {
      expect(onResourceFailure).not.toHaveBeenCalled()
      expect(imported).toMatchObject({
        name: copy.name,
        source: copy.source,
        edition: 'one',
        hd: base.hd,
        proficiency: base.proficiency,
        startingProficiencies: base.startingProficiencies,
        classFeatures: copy.classFeatures,
        subclasses: [
          {
            className: copy.name,
            classSource: copy.source,
            source: copy.source,
            subclassFeatures: parentSubclass.subclassFeatures,
          },
        ],
      })
      expect(imported).not.toHaveProperty('_copy')
      expect(imported).not.toHaveProperty('page')
    } else {
      expect(imported).toBeUndefined()
      expect(onResourceFailure).toHaveBeenCalledWith('class/class-outrider.json', {
        required: true,
      })
    }
    expect(copy._copy.name).toBe(base.name)
    expect(copy).not.toHaveProperty('proficiency')
  })

  test('audits duplicate spell targets across indexed files before lookups and preserves cached ambiguity', async () => {
    const fixture = JSON.parse(readFileSync('tests/fixtures/spellRouteSources.json', 'utf8'))
    const readJson = vi.fn(async (file: string) =>
      file === 'spells/index.json'
        ? ['one.json', 'two.json']
        : file === 'generated/gendata-spell-source-lookup.json'
          ? fixture.lookup
          : file === 'spells/one.json' || file === 'spells/two.json'
            ? { spell: [fixture.spell[0]] }
            : {},
    )
    const loaded = await new FiveEToolsDataLoader(
      { type: 'local', path: 'fixture:cross-file', isValid: true },
      { type: 'local', readJson },
    ).loadAllData()
    expect(loaded.spells).toHaveLength(2)
    expect(loaded.spells.every((spell) => spell.classSpellRoutes?.length === 0)).toBe(true)
    expect(
      Object.values(loaded.lookups!.spellsByKey)[0].classSpellRouteSource?.diagnostics,
    ).toContainEqual(expect.objectContaining({ code: 'ambiguous-target' }))
    expect(
      readJson.mock.calls.filter(([file]) => file === 'generated/gendata-spell-source-lookup.json'),
    ).toHaveLength(1)
  })

  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  test.each([
    'bundled',
    'old external',
    'confirmed external',
    'wrapped external',
  ] as const)('nested optional book is requested once only for a confirmed external capability: %s', async (mode) => {
    const fixture = JSON.parse(
      readFileSync('tests/fixtures/optionalClassSectionSources.json', 'utf8'),
    )
    const confirmed = mode === 'confirmed external' || mode === 'wrapped external'
    const book =
      mode === 'wrapped external'
        ? { bookData: [{ id: 'TCE', source: 'TCE', data: fixture.book.data }] }
        : fixture.book
    const readJson = vi.fn(async (file: string) =>
      file === 'books.json' ? fixture.books : file === 'book/book-tce.json' ? book : {},
    )
    const config =
      mode === 'bundled'
        ? {
            type: 'bundled' as const,
            path: 'srd/core',
            packId: 'tavern-born-srd-core' as const,
            packVersion: 'test',
            isValid: true,
          }
        : {
            type: 'local' as const,
            path: 'C:\\data',
            isValid: true,
            ...(confirmed ? { availableResources: ['books.json', 'book/book-tce.json'] } : {}),
          }
    const loaded = await new FiveEToolsDataLoader(config, {
      type: config.type,
      readJson,
    }).loadAllData()
    expect(readJson.mock.calls.filter(([file]) => file === 'book/book-tce.json')).toHaveLength(
      confirmed ? 1 : 0,
    )
    expect(loaded.optionalClassSections).toHaveLength(confirmed ? 13 : 0)
    if (confirmed)
      expect(loaded.optionalClassSections!.every((row) => row.input && !row.diagnostic)).toBe(true)
  })

  test.each([
    'declared',
    'undeclared',
    'ambiguous',
    'cycle',
  ] as const)('loads subclass-feature copy parents only from the declared class index scope: %s', async (scenario) => {
    const parent = {
      name: 'Origin',
      className: 'Sorcerer',
      classSource: 'XPHB',
      subclassShortName: 'Draconic',
      subclassSource: 'XPHB',
      level: 3,
      source: 'XPHB',
    }
    const copy = {
      ...parent,
      className: 'Evoker',
      classSource: 'WoW',
      subclassSource: 'WoW',
      source: 'WoW',
    }
    const documents: Record<string, unknown> = {
      'class/index.json': {
        evoker: 'class-evoker.json',
        sorcerer: 'class-sorcerer.json',
        alias: 'class-sorcerer.json',
        ...(scenario === 'ambiguous' ? { second: 'class-other.json' } : {}),
      },
      'class/class-evoker.json': {
        _meta: {
          dependencies: {
            subclassFeature:
              scenario === 'undeclared'
                ? []
                : ['sorcerer', 'alias', ...(scenario === 'ambiguous' ? ['second'] : [])],
          },
        },
        class: [{ name: 'Evoker', source: 'WoW' }],
        subclass: [
          {
            name: 'Draconic',
            shortName: 'Draconic',
            className: 'Evoker',
            classSource: 'WoW',
            source: 'WoW',
            subclassFeatures: ['Origin|Evoker|WoW|Draconic|WoW|3'],
          },
        ],
        subclassFeature: [
          {
            ...copy,
            _copy: { ...parent, _mod: { entries: { mode: 'appendArr', items: ['Evoker rule'] } } },
          },
        ],
      },
      'class/class-sorcerer.json':
        scenario === 'cycle'
          ? {
              _meta: { dependencies: { subclassFeature: ['evoker'] } },
              subclassFeature: [{ ...parent, _copy: copy }],
            }
          : { subclassFeature: [{ ...parent, entries: ['Sorcerer rule'] }] },
      'class/class-other.json': { subclassFeature: [{ ...parent, entries: ['Conflicting rule'] }] },
    }
    const readJson = vi.fn(async (file: string) => documents[file] ?? {})
    const onResourceFailure = vi.fn()
    const data = await new FiveEToolsDataLoader(
      { type: 'local', path: 'C:/data', isValid: true, availableResources: ['class/index.json'] },
      { type: 'local', readJson },
    ).loadAllData({ onResourceFailure })

    expect(
      readJson.mock.calls.filter(([file]) => file === 'class/class-sorcerer.json'),
    ).toHaveLength(1)
    if (scenario === 'declared') {
      expect(onResourceFailure).not.toHaveBeenCalled()
      expect(data.classes[0]?.subclasses?.[0]?.subclassFeatureRefs).toEqual([
        expect.objectContaining({
          feature: expect.objectContaining({
            className: 'Evoker',
            source: 'WoW',
            entries: ['Sorcerer rule', 'Evoker rule'],
          }),
        }),
      ])
      expect(documents['class/class-evoker.json']).toMatchObject({
        subclassFeature: [{ _copy: parent }],
      })
    } else {
      expect(data.classes).toEqual([])
      expect(onResourceFailure).toHaveBeenCalledWith('class/class-evoker.json', { required: true })
    }
  })

  test.each([
    'unreachable',
    'invalid',
  ] as const)('optional book %s records current unavailability without rejecting ordinary content', async (status) => {
    const failure = vi.fn()
    const readJson = vi.fn((file: string) => {
      if (file === 'book/book-tce.json') {
        return status === 'unreachable'
          ? Promise.reject(new Error('Unavailable book'))
          : Promise.resolve({ bookData: [{ id: 'PHB', source: 'PHB', data: [] }] })
      }
      return Promise.resolve({ race: [{ name: 'Human', source: 'PHB' }] })
    })
    const loaded = await new FiveEToolsDataLoader(
      {
        type: 'local',
        path: 'C:\\data',
        isValid: true,
        availableResources: ['races.json', 'book/book-tce.json'],
      },
      { type: 'local', readJson },
    ).loadAllData({ onResourceFailure: failure })
    expect(loaded.races).toHaveLength(1)
    expect(loaded.optionalClassSections).toHaveLength(13)
    expect(loaded.optionalClassSections!.every((row) => !row.input && !!row.diagnostic)).toBe(true)
    if (status === 'unreachable') {
      expect(failure).toHaveBeenCalledWith('book/book-tce.json', { required: false })
    } else {
      expect(failure).not.toHaveBeenCalled()
    }
  })

  test('reads bundled resources through the restricted Electron bridge', async () => {
    const readBundledJson = vi.fn(async (relativePath: string) => ({ relativePath }))
    vi.stubGlobal('electronAPI', { readBundledJson })
    const loader = new FiveEToolsDataLoader({
      type: 'bundled',
      path: 'srd/core',
      packId: 'tavern-born-srd-core',
      packVersion: 'test',
      isValid: true,
    })
    const loadResource = (
      loader as unknown as { loadResource: (filename: string) => Promise<unknown> }
    ).loadResource.bind(loader)

    await expect(loadResource('class/index.json')).resolves.toEqual({
      relativePath: 'class/index.json',
    })
    expect(readBundledJson).toHaveBeenCalledWith('class/index.json')
  })

  test('parses bundled and local readers through the same pipeline with bundled source policy', async () => {
    const createReader = (type: JsonResourceReader['type']): JsonResourceReader => ({
      type,
      readJson: vi.fn((relativePath: string) => {
        if (relativePath === 'races.json') {
          return Promise.resolve({ race: [{ name: 'Human', source: 'PHB' }] })
        }
        if (relativePath === 'items.json') {
          return Promise.resolve({
            item: [
              { name: 'Bag of Holding', source: 'DMG', type: 'W', srd: true },
              { name: 'Revised Bag of Holding', source: 'XDMG', type: 'W', srd52: true },
            ],
          })
        }
        if (relativePath === 'senses.json') {
          return Promise.resolve({ sense: [{ name: 'Tremorsense', source: 'MM' }] })
        }
        return Promise.resolve({})
      }),
    })
    const bundled = new FiveEToolsDataLoader(
      {
        type: 'bundled',
        path: 'srd/core',
        packId: 'tavern-born-srd-core',
        packVersion: 'test',
        isValid: true,
      },
      createReader('bundled'),
    )
    const local = new FiveEToolsDataLoader(
      { type: 'local', path: 'C:\\data', isValid: true },
      createReader('local'),
    )

    const [bundledData, localData] = await Promise.all([bundled.loadAllData(), local.loadAllData()])

    expect(bundledData.races).toEqual([expect.objectContaining({ name: 'Human', source: 'PHB' })])
    expect(bundledData.items).toEqual(localData.items)
    expect(bundledData.senses).toEqual(localData.senses)
    expect(bundledData.sources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ abbreviation: 'PHB', hasCharacterOptions: true }),
        expect.objectContaining({ abbreviation: 'DMG', hasCharacterOptions: false }),
        expect.objectContaining({ abbreviation: 'MM', hasCharacterOptions: false }),
        expect.objectContaining({ abbreviation: 'XDMG', hasCharacterOptions: false }),
      ]),
    )
    expect(localData.sources.find((source) => source.abbreviation === 'DMG')).toEqual(
      expect.objectContaining({ hasCharacterOptions: true }),
    )
  })

  test('resolves cross-file creatures and templates after loading the bestiary index', async () => {
    const payloads: Record<string, unknown> = {
      'bestiary/index.json': { MM: 'bestiary-mm.json', HB: 'bestiary-hb.json' },
      'bestiary/bestiary-mm.json': {
        monster: [{ name: 'Base', source: 'MM', cr: '1/4', ac: [12], hp: { average: 5 } }],
      },
      'bestiary/bestiary-hb.json': {
        monster: [
          {
            name: 'Named',
            source: 'HB',
            _copy: {
              name: 'Base',
              source: 'MM',
              _templates: [{ name: 'Ancestry', source: 'HB' }],
            },
          },
        ],
      },
      'bestiary/template.json': {
        monsterTemplate: [
          { name: 'Ancestry', source: 'HB', apply: { _root: { languages: ['Common'] } } },
        ],
      },
    }
    const readJson = vi.fn(async (path: string) => payloads[path] ?? {})
    const loader = new FiveEToolsDataLoader(
      {
        type: 'local',
        path: 'C:\\data',
        isValid: true,
        availableResources: ['bestiary/index.json'],
      },
      { type: 'local', readJson },
    )
    const data = await loader.loadAllData()
    expect(data.creatures?.find((creature) => creature.name === 'Named')).toMatchObject({
      cr: '1/4',
      ac: [12],
      hp: { average: 5 },
      languages: ['Common'],
    })
    expect(readJson).toHaveBeenCalledWith('bestiary/template.json', undefined)
  })

  test('reports unresolved item copies before returning standalone data', async () => {
    const reader: JsonResourceReader = {
      type: 'local',
      readJson: async () => ({
        item: [
          {
            name: 'Broken Blade',
            source: 'HB',
            type: 'M',
            _copy: { name: 'Missing Blade', source: 'PHB' },
          },
        ],
      }),
    }
    const loader = new FiveEToolsDataLoader(
      { type: 'local', path: 'C:\\data', isValid: true, availableResources: ['items.json'] },
      reader,
    )
    const onResourceFailure = vi.fn()

    await expect(loader.loadAllData({ onResourceFailure })).rejects.toThrow(/Broken Blade\|HB/)
    expect(onResourceFailure).toHaveBeenCalledWith('Copied entity: Broken Blade|HB', {
      required: true,
    })
  })

  test.each([
    ['item', '__proto__'],
    ['item', 'constructor'],
    ['item', 'prototype'],
    ['monster', '__proto__'],
    ['monster', 'constructor'],
    ['monster', 'prototype'],
  ])('rejects schema-valid copied %s content with a %s path', async (kind, reserved) => {
    const prototypeBefore = Object.getOwnPropertyDescriptors(Object.prototype)
    const records = [
      { name: 'Base', source: 'HB' },
      {
        name: 'Unsafe Copy',
        source: 'HB',
        _copy: {
          name: 'Base',
          source: 'HB',
          _mod: {
            _: { mode: 'setProp', prop: `${reserved}.__copySecurityMarker`, value: 'unsafe' },
          },
        },
      },
    ]
    const payloads: Record<string, unknown> =
      kind === 'item'
        ? { 'items.json': { item: records } }
        : {
            'bestiary/index.json': { HB: 'bestiary-hb.json' },
            'bestiary/bestiary-hb.json': { monster: records },
          }
    const loader = new FiveEToolsDataLoader(
      {
        type: 'local',
        path: 'C:\\data',
        isValid: true,
        availableResources: [kind === 'item' ? 'items.json' : 'bestiary/index.json'],
      },
      {
        type: 'local',
        readJson: async (path) => JSON.parse(JSON.stringify(payloads[path] ?? {})),
      },
    )
    const onResourceFailure = vi.fn()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(loader.loadAllData({ onResourceFailure })).rejects.toThrow(/unsafe copy property/)
    expect(onResourceFailure).toHaveBeenCalledWith('Copied entity: Unsafe Copy|HB', {
      required: true,
    })
    expect(Object.getOwnPropertyDescriptors(Object.prototype)).toEqual(prototypeBefore)
    expect(Reflect.get({}, '__copySecurityMarker')).toBeUndefined()
  })

  test('reports unresolved creature copies before returning standalone data', async () => {
    const payloads: Record<string, unknown> = {
      'bestiary/index.json': { HB: 'bestiary-hb.json' },
      'bestiary/bestiary-hb.json': {
        monster: [{ name: 'Broken Beast', source: 'HB', _copy: { name: 'Missing', source: 'MM' } }],
      },
    }
    const reader: JsonResourceReader = {
      type: 'local',
      readJson: async (path) => payloads[path] ?? {},
    }
    const loader = new FiveEToolsDataLoader(
      {
        type: 'local',
        path: 'C:\\data',
        isValid: true,
        availableResources: ['bestiary/index.json'],
      },
      reader,
    )
    const onResourceFailure = vi.fn()

    await expect(loader.loadAllData({ onResourceFailure })).rejects.toThrow(/Broken Beast\|HB/)
    expect(onResourceFailure).toHaveBeenCalledWith('Copied entity: Broken Beast|HB', {
      required: true,
    })
  })

  test('defers missing creature templates until layered copy resolution', async () => {
    const payloads: Record<string, unknown> = {
      'bestiary/index.json': { HB: 'bestiary-hb.json' },
      'bestiary/bestiary-hb.json': {
        monster: [
          {
            name: 'Layered Beast',
            source: 'HB',
            _copy: {
              name: 'Base Beast',
              source: 'MM',
              _templates: [{ name: 'Base Template', source: 'MM' }],
            },
          },
        ],
      },
    }
    const reader: JsonResourceReader = {
      type: 'local',
      readJson: (path) =>
        path === 'bestiary/template.json'
          ? Promise.reject(new Error('Missing in this layer'))
          : Promise.resolve(payloads[path] ?? {}),
    }
    const loader = new FiveEToolsDataLoader(
      {
        type: 'local',
        path: 'C:\\data',
        isValid: true,
        availableResources: ['bestiary/index.json'],
      },
      reader,
    )
    const onResourceFailure = vi.fn()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const data = await loader.loadAllData({ deferCopyResolutionErrors: true, onResourceFailure })
      expect(data.creatures?.[0]).toHaveProperty('_copy')
      expect(onResourceFailure).not.toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })

  test('times out a stalled remote request', async () => {
    vi.useFakeTimers()
    globalThis.fetch = vi.fn((_input, init) => {
      const signal = init?.signal
      return new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
    }) as unknown as typeof fetch
    const loader = new FiveEToolsDataLoader({
      type: 'remote',
      path: 'https://example.com/5etools-src/main',
      isValid: true,
    })
    const loadResource = (
      loader as unknown as { loadResource: (filename: string) => Promise<unknown> }
    ).loadResource.bind(loader)

    const request = expect(loadResource('books.json')).rejects.toMatchObject({
      name: 'TimeoutError',
    })
    await vi.advanceTimersByTimeAsync(DATA_REQUEST_TIMEOUT_MS)

    await request
  })

  test('propagates caller cancellation to a remote request', async () => {
    globalThis.fetch = vi.fn((_input, init) => {
      const signal = init?.signal
      return new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
    }) as unknown as typeof fetch
    const loader = new FiveEToolsDataLoader({
      type: 'remote',
      path: 'https://example.com/5etools-src/main',
      isValid: true,
    })
    const controller = new AbortController()
    const loadResource = (
      loader as unknown as {
        loadResource: (filename: string, signal: AbortSignal) => Promise<unknown>
      }
    ).loadResource.bind(loader)

    const request = expect(loadResource('books.json', controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    })
    controller.abort()

    await request
  })

  test('bounds concurrent remote resource requests', async () => {
    let activeRequests = 0
    let maximumActiveRequests = 0
    globalThis.fetch = vi.fn(async () => {
      activeRequests += 1
      maximumActiveRequests = Math.max(maximumActiveRequests, activeRequests)
      await new Promise((resolve) => setTimeout(resolve, 2))
      activeRequests -= 1
      return makeJsonResponse({})
    }) as unknown as typeof fetch
    const loader = new FiveEToolsDataLoader({
      type: 'remote',
      path: 'https://example.com/5etools-src/main',
      isValid: true,
    })

    await loader.loadAllData()

    expect(maximumActiveRequests).toBe(DATA_FETCH_CONCURRENCY)
  })

  test('loads classes from class files and filters spells by index source while enriching lookup data', async () => {
    const payloadByFile: Record<string, unknown> = {
      'books.json': {
        book: [{ id: 'PHB', name: 'Players Handbook', group: 'core' }],
      },
      'adventures.json': { adventure: [] },
      'races.json': { race: [{ name: 'Human', source: 'PHB' }] },
      'fluff-backgrounds.json': {
        backgroundFluff: [
          {
            name: 'Acolyte',
            source: 'XPHB',
            entries: ['Source-qualified background description.'],
          },
        ],
      },
      'class/index.json': {
        PHB: 'class-phb.json',
      },
      'class/class-phb.json': {
        class: [
          { name: 'Wizard', source: 'PHB' },
          { name: 'Wrong Source Class', source: 'XPHB' },
        ],
        classFeature: [
          {
            name: 'Spellcasting',
            source: 'PHB',
            className: 'Wizard',
            classSource: 'PHB',
            level: 1,
          },
          {
            name: 'Wrong Feature',
            source: 'XPHB',
            className: 'Wrong Source Class',
            classSource: 'XPHB',
            level: 1,
          },
        ],
      },
      'backgrounds.json': {
        background: [
          { name: 'Acolyte', source: 'PHB' },
          { name: 'Acolyte', source: 'XPHB', edition: 'one' },
        ],
      },
      'spells/index.json': {
        PHB: 'spells-phb.json',
      },
      'bestiary/index.json': {
        MM: 'bestiary-mm.json',
      },
      'bestiary/bestiary-mm.json': {
        monster: [
          { name: 'Wolf', source: 'MM', size: ['M'], type: 'beast', cr: '1/4' },
          { name: 'Wrong Source Beast', source: 'XMM', size: ['M'], type: 'beast', cr: '1/4' },
        ],
      },
      'spells/spells-phb.json': {
        spell: [
          { name: 'Magic Missile', source: 'PHB', level: 1, school: 'E' },
          { name: 'Wrong Spell', source: 'XPHB', level: 1, school: 'E' },
        ],
      },
      'generated/gendata-spell-source-lookup.json': {
        phb: {
          'magic missile': {
            class: {
              PHB: { Wizard: true },
            },
            subclass: {
              PHB: {
                Wizard: {
                  PHB: {
                    Evoker: { name: 'School of Evocation' },
                  },
                },
              },
            },
          },
        },
      },
      'feats.json': { feat: [{ name: 'Alert', source: 'PHB' }] },
      'items.json': { item: [{ name: 'Rope', source: 'PHB', type: 'G' }] },
      'items-base.json': {
        baseitem: [{ name: 'Longsword', source: 'PHB', type: 'M' }],
      },
      'actions.json': { action: [{ name: 'Attack', source: 'PHB' }] },
      'conditionsdiseases.json': {
        condition: [{ name: 'Blinded', source: 'PHB' }],
        disease: [{ name: 'Sight Rot', source: 'DMG' }],
        status: [{ name: 'Concentration', source: 'XPHB' }],
      },
      'trapshazards.json': {
        trap: [{ name: 'Pit', source: 'DMG' }],
        hazard: [{ name: 'Storm', source: 'TCE' }],
      },
      'deities.json': { deity: [{ name: 'Pelor', source: 'PHB' }] },
      'skills.json': { skill: [{ name: 'Arcana', source: 'PHB' }] },
      'senses.json': { sense: [{ name: 'Darkvision', source: 'PHB' }] },
      'languages.json': { language: [{ name: 'Common', source: 'PHB' }] },
      'magicvariants.json': { magicvariant: [] },
      'optionalfeatures.json': { optionalfeature: [] },
      'variantrules.json': { variantrule: [] },
    }

    globalThis.fetch = vi.fn((input: string | URL | Request) => {
      const url = String(input)
      const entry = Object.entries(payloadByFile).find(([name]) => url.endsWith(`/data/${name}`))
      if (!entry) return makeJsonResponse({}, false)
      return makeJsonResponse(entry[1], true)
    }) as unknown as typeof fetch

    const loader = new FiveEToolsDataLoader({
      type: 'remote',
      path: 'https://example.com/5etools-src/main',
      isValid: true,
    })
    const onResourceFailure = vi.fn()

    const gameData = await loader.loadAllData({ onResourceFailure })

    expect(gameData.classes.map((it) => it.name)).toEqual(['Wizard', 'Wrong Source Class'])
    expect(gameData.conditions).toEqual([
      { name: 'Blinded', source: 'PHB', _sourceType: 'condition' },
      { name: 'Sight Rot', source: 'DMG', _sourceType: 'disease' },
      { name: 'Concentration', source: 'XPHB', _sourceType: 'status' },
    ])
    expect(gameData.trapHazards).toEqual([
      { name: 'Pit', source: 'DMG', _sourceType: 'trap' },
      { name: 'Storm', source: 'TCE', _sourceType: 'hazard' },
    ])
    expect(gameData.sources.map((source) => source.abbreviation)).toContain('TCE')
    expect(gameData.lookups?.conditionNames).toEqual(['Blinded'])
    expect(
      gameData.backgrounds.find((background) => background.source === 'PHB')?.fluffEntries,
    ).toBe(undefined)
    expect(
      gameData.backgrounds.find((background) => background.source === 'XPHB')?.fluffEntries,
    ).toEqual(['Source-qualified background description.'])
    expect(gameData.classFeatures.map((it) => it.name)).toEqual(['Spellcasting', 'Wrong Feature'])

    expect(gameData.spells.map((it) => it.name)).toEqual(['Magic Missile'])
    expect(gameData.creatures?.map((it) => it.name)).toEqual(['Wolf'])
    expect(gameData.lookups?.creaturesByKey?.['Wolf|MM']?.name).toBe('Wolf')
    expect(gameData.spells[0]?.classes?.fromClassList).toEqual(
      expect.arrayContaining([{ name: 'Wizard', source: 'PHB' }]),
    )
    expect(gameData.spells[0]?.classes?.fromSubclass).toEqual(
      expect.arrayContaining([
        {
          class: { name: 'Wizard', source: 'PHB' },
          subclass: {
            name: 'School of Evocation',
            shortName: 'Evoker',
            source: 'PHB',
          },
        },
      ]),
    )
    expect(onResourceFailure).toHaveBeenCalledWith('fluff-races.json', { required: false })
    expect(onResourceFailure).toHaveBeenCalledWith('class/fluff-class-phb.json', {
      required: false,
    })
  })

  test('loads classes from slug-keyed class index entries without source filtering them out', async () => {
    const payloadByFile: Record<string, unknown> = {
      'books.json': {
        book: [{ id: 'PHB', name: 'Players Handbook', group: 'core' }],
      },
      'adventures.json': { adventure: [] },
      'races.json': { race: [] },
      'class/index.json': {
        wizard: 'class-wizard.json',
        fighter: 'class-fighter.json',
      },
      'class/class-wizard.json': {
        class: [{ name: 'Wizard', source: 'PHB' }],
        classFeature: [
          {
            name: 'Spellcasting',
            source: 'PHB',
            className: 'Wizard',
            classSource: 'PHB',
            level: 1,
          },
        ],
      },
      'class/class-fighter.json': {
        class: [{ name: 'Fighter', source: 'PHB' }],
        classFeature: [
          {
            name: 'Fighting Style',
            source: 'PHB',
            className: 'Fighter',
            classSource: 'PHB',
            level: 1,
          },
        ],
      },
      'backgrounds.json': { background: [] },
      'spells/index.json': {},
      'generated/gendata-spell-source-lookup.json': {},
      'feats.json': { feat: [] },
      'items.json': { item: [] },
      'items-base.json': {
        baseitem: [],
        itemMastery: [{ name: 'Sap', source: 'XPHB', entries: ['Sap details'] }],
      },
      'actions.json': { action: [] },
      'conditionsdiseases.json': { condition: [] },
      'deities.json': { deity: [] },
      'skills.json': { skill: [] },
      'senses.json': { sense: [] },
      'languages.json': { language: [] },
      'magicvariants.json': { magicvariant: [] },
      'optionalfeatures.json': { optionalfeature: [] },
      'variantrules.json': { variantrule: [] },
    }

    globalThis.fetch = vi.fn((input: string | URL | Request) => {
      const url = String(input)
      const entry = Object.entries(payloadByFile).find(([name]) => url.endsWith(`/data/${name}`))
      if (!entry) return makeJsonResponse({}, false)
      return makeJsonResponse(entry[1], true)
    }) as unknown as typeof fetch

    const loader = new FiveEToolsDataLoader({
      type: 'remote',
      path: 'https://example.com/5etools-src/main',
      isValid: true,
    })

    const gameData = await loader.loadAllData()

    expect(gameData.classes.map((it) => it.name)).toEqual(['Wizard', 'Fighter'])
    expect(gameData.classFeatures.map((it) => it.name)).toEqual(['Spellcasting', 'Fighting Style'])
    expect(gameData.itemMasteries).toEqual([
      { name: 'Sap', source: 'XPHB', entries: ['Sap details'] },
    ])
  })

  test('reports an unresolved subclass-feature copy as a required class-file failure', async () => {
    const onResourceFailure = vi.fn()
    const payloads: Record<string, unknown> = {
      'class/index.json': { cleric: 'class-cleric.json' },
      'class/class-cleric.json': {
        class: [{ name: 'Cleric', source: 'XPHB' }],
        subclassFeature: [
          {
            name: 'Copied',
            source: 'PHB',
            className: 'Cleric',
            classSource: 'XPHB',
            subclassShortName: 'Nature',
            subclassSource: 'PHB',
            level: 3,
            _copy: {
              name: 'Absent',
              source: 'PHB',
              className: 'Cleric',
              classSource: 'PHB',
              subclassShortName: 'Nature',
              subclassSource: 'PHB',
              level: 1,
            },
          },
        ],
      },
    }
    const reader: JsonResourceReader = {
      type: 'local',
      readJson: (file) => Promise.resolve(payloads[file] ?? {}),
    }
    const loader = new FiveEToolsDataLoader(
      { type: 'local', path: 'C:/data', isValid: true },
      reader,
    )
    const data = await loader.loadAllData({ onResourceFailure })
    expect(data.classes).toEqual([])
    expect(data.classFeatures).toEqual([])
    expect(onResourceFailure).toHaveBeenCalledWith('class/class-cleric.json', { required: true })
  })

  test('continues ingestion when an indexed class file is missing', async () => {
    const payloadByFile: Record<string, unknown> = {
      'books.json': {
        book: [{ id: 'PHB', name: 'Players Handbook', group: 'core' }],
      },
      'adventures.json': { adventure: [] },
      'races.json': { race: [] },
      'class/index.json': {
        wizard: 'class-wizard.json',
        missing: 'class-missing.json',
      },
      'class/class-wizard.json': {
        class: [{ name: 'Wizard', source: 'PHB' }],
        classFeature: [
          {
            name: 'Spellcasting',
            source: 'PHB',
            className: 'Wizard',
            classSource: 'PHB',
            level: 1,
          },
        ],
      },
      'backgrounds.json': { background: [] },
      'spells/index.json': {},
      'generated/gendata-spell-source-lookup.json': {},
      'feats.json': { feat: [] },
      'items.json': { item: [] },
      'items-base.json': { baseitem: [] },
      'actions.json': { action: [] },
      'conditionsdiseases.json': { condition: [] },
      'deities.json': { deity: [] },
      'skills.json': { skill: [] },
      'senses.json': { sense: [] },
      'languages.json': { language: [] },
      'magicvariants.json': { magicvariant: [] },
      'optionalfeatures.json': { optionalfeature: [] },
      'variantrules.json': { variantrule: [] },
    }

    globalThis.fetch = vi.fn((input: string | URL | Request) => {
      const url = String(input)
      const entry = Object.entries(payloadByFile).find(([name]) => url.endsWith(`/data/${name}`))
      if (!entry) return makeJsonResponse({}, false)
      return makeJsonResponse(entry[1], true)
    }) as unknown as typeof fetch

    const loader = new FiveEToolsDataLoader({
      type: 'remote',
      path: 'https://example.com/5etools-src/main',
      isValid: true,
    })

    const gameData = await loader.loadAllData()

    expect(gameData.classes.map((it) => it.name)).toEqual(['Wizard'])
    expect(gameData.classFeatures.map((it) => it.name)).toEqual(['Spellcasting'])
  })

  test('drops malformed non-array payloads without failing ingestion', async () => {
    const payloadByFile: Record<string, unknown> = {
      'books.json': {
        book: [{ id: 'PHB', name: 'Players Handbook', group: 'core' }],
      },
      'adventures.json': { adventure: [] },
      'races.json': { race: [] },
      'class/index.json': {
        wizard: 'class-wizard.json',
      },
      'class/class-wizard.json': {
        class: [{ name: 'Wizard', source: 'PHB' }],
        classFeature: [
          {
            name: 'Spellcasting',
            source: 'PHB',
            className: 'Wizard',
            classSource: 'PHB',
            level: 1,
          },
        ],
      },
      'backgrounds.json': { background: { name: 'Acolyte', source: 'PHB' } },
      'spells/index.json': {},
      'generated/gendata-spell-source-lookup.json': {},
      'feats.json': { feat: { name: 'Alert', source: 'PHB' } },
      'items.json': { item: { name: 'Rope', source: 'PHB' } },
      'items-base.json': { baseitem: { name: 'Longsword', source: 'PHB' } },
      'actions.json': { action: { name: 'Attack', source: 'PHB' } },
      'conditionsdiseases.json': { condition: { name: 'Blinded', source: 'PHB' } },
      'deities.json': { deity: { name: 'Pelor', source: 'PHB' } },
      'skills.json': { skill: { name: 'Arcana', source: 'PHB' } },
      'senses.json': { sense: { name: 'Darkvision', source: 'PHB' } },
      'languages.json': { language: { name: 'Common', source: 'PHB' } },
      'magicvariants.json': { magicvariant: {} },
      'optionalfeatures.json': { optionalfeature: {} },
      'variantrules.json': { variantrule: {} },
    }

    globalThis.fetch = vi.fn((input: string | URL | Request) => {
      const url = String(input)
      const entry = Object.entries(payloadByFile).find(([name]) => url.endsWith(`/data/${name}`))
      if (!entry) return makeJsonResponse({}, false)
      return makeJsonResponse(entry[1], true)
    }) as unknown as typeof fetch

    const loader = new FiveEToolsDataLoader({
      type: 'remote',
      path: 'https://example.com/5etools-src/main',
      isValid: true,
    })

    const gameData = await loader.loadAllData()

    // Valid class resources still parse normally.
    expect(gameData.classes.map((it) => it.name)).toEqual(['Wizard'])

    // Malformed non-array resources are dropped to empty collections.
    expect(gameData.backgrounds).toEqual([])
    expect(gameData.feats).toEqual([])
    expect(gameData.items).toEqual([])
    expect(gameData.itemsBase).toEqual([])
    expect(gameData.actions).toEqual([])
    expect(gameData.conditions).toEqual([])
    expect(gameData.deities).toEqual([])
    expect(gameData.skills).toEqual([])
    expect(gameData.senses).toEqual([])
    expect(gameData.languages).toEqual([])
    expect(gameData.optionalfeatures).toEqual([])
    expect(gameData.variantrules).toEqual([])
  })

  test('treats completely absent entity keys as empty collections', async () => {
    // Resources return `{}` — no entity key at all (different from the
    // non-array test which returns e.g. `{ background: { … } }`).
    const payloadByFile: Record<string, unknown> = {
      'books.json': {},
      'adventures.json': {},
      'races.json': {},
      'fluff-races.json': {},
      'class/index.json': { wizard: 'class-wizard.json' },
      'class/class-wizard.json': {},
      'backgrounds.json': {},
      'spells/index.json': {},
      'generated/gendata-spell-source-lookup.json': {},
      'feats.json': {},
      'items.json': {},
      'items-base.json': {},
      'actions.json': {},
      'conditionsdiseases.json': {},
      'deities.json': {},
      'skills.json': {},
      'senses.json': {},
      'languages.json': {},
      'magicvariants.json': {},
      'optionalfeatures.json': {},
      'variantrules.json': {},
    }

    globalThis.fetch = vi.fn((input: string | URL | Request) => {
      const url = String(input)
      const entry = Object.entries(payloadByFile).find(([name]) => url.endsWith(`/data/${name}`))
      if (!entry) return makeJsonResponse({}, false)
      return makeJsonResponse(entry[1], true)
    }) as unknown as typeof fetch

    const loader = new FiveEToolsDataLoader({
      type: 'remote',
      path: 'https://example.com/5etools-src/main',
      isValid: true,
    })

    const gameData = await loader.loadAllData()

    expect(gameData.classes).toEqual([])
    expect(gameData.classFeatures).toEqual([])
    expect(gameData.races).toEqual([])
    expect(gameData.backgrounds).toEqual([])
    expect(gameData.spells).toEqual([])
    expect(gameData.feats).toEqual([])
    expect(gameData.items).toEqual([])
    expect(gameData.itemsBase).toEqual([])
    expect(gameData.actions).toEqual([])
    expect(gameData.conditions).toEqual([])
    expect(gameData.deities).toEqual([])
    expect(gameData.skills).toEqual([])
    expect(gameData.senses).toEqual([])
    expect(gameData.languages).toEqual([])
    expect(gameData.optionalfeatures).toEqual([])
    expect(gameData.variantrules).toEqual([])
  })

  test('loads valid spell files when some indexed spell files are malformed', async () => {
    const payloadByFile: Record<string, unknown> = {
      'books.json': { book: [{ id: 'PHB', name: 'Players Handbook', group: 'core' }] },
      'adventures.json': { adventure: [] },
      'races.json': { race: [] },
      'fluff-races.json': { raceFluff: [] },
      'class/index.json': {},
      'backgrounds.json': { background: [] },
      'spells/index.json': {
        PHB: 'spells-phb.json',
        XPHB: 'spells-xphb.json',
      },
      // Valid spell file
      'spells/spells-phb.json': {
        spell: [{ name: 'Magic Missile', source: 'PHB', level: 1, school: 'E' }],
      },
      // Malformed spell file — object instead of array
      'spells/spells-xphb.json': { spell: { name: 'Chromatic Orb', source: 'XPHB', level: 1 } },
      'generated/gendata-spell-source-lookup.json': {},
      'feats.json': { feat: [] },
      'items.json': { item: [] },
      'items-base.json': { baseitem: [] },
      'actions.json': { action: [] },
      'conditionsdiseases.json': { condition: [] },
      'deities.json': { deity: [] },
      'skills.json': { skill: [] },
      'senses.json': { sense: [] },
      'languages.json': { language: [] },
      'magicvariants.json': { magicvariant: [] },
      'optionalfeatures.json': { optionalfeature: [] },
      'variantrules.json': { variantrule: [] },
    }

    globalThis.fetch = vi.fn((input: string | URL | Request) => {
      const url = String(input)
      const entry = Object.entries(payloadByFile).find(([name]) => url.endsWith(`/data/${name}`))
      if (!entry) return makeJsonResponse({}, false)
      return makeJsonResponse(entry[1], true)
    }) as unknown as typeof fetch

    const loader = new FiveEToolsDataLoader({
      type: 'remote',
      path: 'https://example.com/5etools-src/main',
      isValid: true,
    })

    const gameData = await loader.loadAllData()

    // Valid file loaded; malformed file contributes nothing.
    expect(gameData.spells.map((s) => s.name)).toEqual(['Magic Missile'])
  })

  test('handles class file with null entity arrays without throwing', async () => {
    const payloadByFile: Record<string, unknown> = {
      'books.json': { book: [{ id: 'PHB', name: 'Players Handbook', group: 'core' }] },
      'adventures.json': { adventure: [] },
      'races.json': { race: [] },
      'fluff-races.json': { raceFluff: [] },
      'class/index.json': { wizard: 'class-wizard.json' },
      // Null values for entity arrays — parsers must handle gracefully.
      'class/class-wizard.json': { class: null, classFeature: null },
      'backgrounds.json': { background: [] },
      'spells/index.json': {},
      'generated/gendata-spell-source-lookup.json': {},
      'feats.json': { feat: [] },
      'items.json': { item: [] },
      'items-base.json': { baseitem: [] },
      'actions.json': { action: [] },
      'conditionsdiseases.json': { condition: [] },
      'deities.json': { deity: [] },
      'skills.json': { skill: [] },
      'senses.json': { sense: [] },
      'languages.json': { language: [] },
      'magicvariants.json': { magicvariant: [] },
      'optionalfeatures.json': { optionalfeature: [] },
      'variantrules.json': { variantrule: [] },
    }

    globalThis.fetch = vi.fn((input: string | URL | Request) => {
      const url = String(input)
      const entry = Object.entries(payloadByFile).find(([name]) => url.endsWith(`/data/${name}`))
      if (!entry) return makeJsonResponse({}, false)
      return makeJsonResponse(entry[1], true)
    }) as unknown as typeof fetch

    const loader = new FiveEToolsDataLoader({
      type: 'remote',
      path: 'https://example.com/5etools-src/main',
      isValid: true,
    })

    const gameData = await loader.loadAllData()

    expect(gameData.classes).toEqual([])
    expect(gameData.classFeatures).toEqual([])
  })

  test('drops malformed spell payloads while preserving other resources', async () => {
    const payloadByFile: Record<string, unknown> = {
      'books.json': {
        book: [{ id: 'PHB', name: 'Players Handbook', group: 'core' }],
      },
      'adventures.json': { adventure: [] },
      'races.json': { race: [] },
      'class/index.json': {
        wizard: 'class-wizard.json',
      },
      'class/class-wizard.json': {
        class: [{ name: 'Wizard', source: 'PHB' }],
        classFeature: [
          {
            name: 'Spellcasting',
            source: 'PHB',
            className: 'Wizard',
            classSource: 'PHB',
            level: 1,
          },
        ],
      },
      'backgrounds.json': { background: [] },
      'spells/index.json': {
        PHB: 'spells-phb.json',
      },
      // Invalid shape: parser expects { spell: [] } or []
      'spells/spells-phb.json': { spell: { name: 'Magic Missile', source: 'PHB', level: 1 } },
      'generated/gendata-spell-source-lookup.json': {
        phb: {
          'magic missile': {
            class: {
              PHB: { Wizard: true },
            },
          },
        },
      },
      'feats.json': { feat: [] },
      'items.json': { item: [] },
      'items-base.json': { baseitem: [] },
      'actions.json': { action: [] },
      'conditionsdiseases.json': { condition: [] },
      'deities.json': { deity: [] },
      'skills.json': { skill: [] },
      'senses.json': { sense: [] },
      'languages.json': { language: [] },
      'magicvariants.json': { magicvariant: [] },
      'optionalfeatures.json': { optionalfeature: [] },
      'variantrules.json': { variantrule: [] },
    }

    globalThis.fetch = vi.fn((input: string | URL | Request) => {
      const url = String(input)
      const entry = Object.entries(payloadByFile).find(([name]) => url.endsWith(`/data/${name}`))
      if (!entry) return makeJsonResponse({}, false)
      return makeJsonResponse(entry[1], true)
    }) as unknown as typeof fetch

    const loader = new FiveEToolsDataLoader({
      type: 'remote',
      path: 'https://example.com/5etools-src/main',
      isValid: true,
    })

    const gameData = await loader.loadAllData()

    expect(gameData.classes.map((it) => it.name)).toEqual(['Wizard'])
    expect(gameData.classFeatures.map((it) => it.name)).toEqual(['Spellcasting'])
    expect(gameData.spells).toEqual([])
  })

  test('throws when remote source cannot load any top-level resource', async () => {
    globalThis.fetch = vi.fn(() => {
      throw new TypeError('Failed to fetch')
    }) as unknown as typeof fetch

    const loader = new FiveEToolsDataLoader({
      type: 'remote',
      path: 'https://example.com/5etools-src/main',
      isValid: true,
    })
    const onResourceFailure = vi.fn()

    await expect(loader.loadAllData({ onResourceFailure })).rejects.toThrow(
      'Unable to load additional content. Check internet connectivity and the source address.',
    )
    expect(onResourceFailure).toHaveBeenCalledWith('books.json', { required: true })
    expect(onResourceFailure).toHaveBeenCalledWith('fluff-races.json', { required: false })
    expect(onResourceFailure).toHaveBeenCalledWith('generated/gendata-spell-source-lookup.json', {
      required: true,
    })
  })

  test('loads an inventoried partial external source without reporting absent families', async () => {
    const reader: JsonResourceReader = {
      type: 'local',
      readJson: vi.fn((relativePath: string) => {
        if (relativePath === 'feats.json') {
          return Promise.resolve({ feat: [{ name: 'Focused', source: 'TEST' }] })
        }
        return Promise.reject(new Error('missing'))
      }),
    }
    const loader = new FiveEToolsDataLoader(
      {
        type: 'local',
        path: 'C:partial-data',
        isValid: true,
        availableResources: ['feats.json'],
      },
      reader,
    )
    const onResourceFailure = vi.fn()

    const gameData = await loader.loadAllData({ onResourceFailure })

    expect(gameData.feats).toEqual([expect.objectContaining({ name: 'Focused', source: 'TEST' })])
    expect(onResourceFailure).not.toHaveBeenCalled()
  })

  test('rejects a refresh when an inventoried partial-source family disappears', async () => {
    const reader: JsonResourceReader = {
      type: 'local',
      readJson: vi.fn(() => Promise.reject(new Error('missing'))),
    }
    const loader = new FiveEToolsDataLoader(
      {
        type: 'local',
        path: 'C:partial-data',
        isValid: true,
        availableResources: ['feats.json'],
      },
      reader,
    )
    const onResourceFailure = vi.fn()

    await expect(loader.loadAllData({ onResourceFailure })).rejects.toThrow(
      'Unable to load additional content from the selected folder.',
    )
    expect(onResourceFailure).toHaveBeenCalledWith('feats.json', { required: true })
    expect(onResourceFailure).not.toHaveBeenCalledWith('books.json', expect.anything())
  })
})
