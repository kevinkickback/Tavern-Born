// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { HomebrewJsonEditor } from '@/components/homebrew/HomebrewJsonEditor'
import {
  newEditorDraft,
  validateEditorDraft,
  writeClassDraft,
  writeEditorRow,
  writeSubclassDraftFeature,
} from '@/lib/homebrew/editorDraft'
import {
  materializeHomebrewEntry,
  serializeHomebrewEntry,
  writeHomebrewEntryJson,
} from '@/lib/homebrew/entryWorkflow'
import { ClassEditorFields } from '@/pages/homebrew/ClassEditorFields'
import { focusHomebrewIssue } from '@/pages/homebrew/HomebrewForm'
import { SubclassEditorFields } from '@/pages/homebrew/SubclassEditorFields'
import { makeClassFixture, makeGameDataFixture } from '../fixtures/gameDataFixtures'

vi.mock('@/hooks/data/useRecursiveLookup', () => ({
  useRawRecursiveLookup: () => new Proxy({}, { get: () => new Map() }),
}))
afterEach(cleanup)

test('JSON focus requests are consumed without replacing unfinished text or replaying on another entry', () => {
  const apply = vi.fn()
  function Json({ entry }: { entry: string }) {
    const [request, setRequest] = useState(0)
    return (
      <>
        <button type="button" onClick={() => setRequest((value) => value + 1)}>
          Issue
        </button>
        <HomebrewJsonEditor
          key={entry}
          json="{}"
          initialText={'{ unfinished'}
          disabled={false}
          apply={apply}
          validate={() => []}
          focusRequest={request}
          onFocusHandled={() => setRequest(0)}
        />
      </>
    )
  }
  const view = render(<Json entry="first" />)
  fireEvent.click(screen.getByRole('button', { name: 'Issue' }))
  expect(document.activeElement).toBe(screen.getByLabelText('Entry JSON text'))
  expect(screen.getByLabelText('Entry JSON text')).toHaveProperty('value', '{ unfinished')
  const issue = screen.getByRole('button', { name: 'Issue' })
  issue.focus()
  view.rerender(<Json entry="second" />)
  expect(document.activeElement).toBe(issue)
  fireEvent.click(issue)
  expect(document.activeElement).toBe(screen.getByLabelText('Entry JSON text'))
  expect(apply).not.toHaveBeenCalled()
})

function form(field: string, value: unknown, locked = false, disabled = false, shifted = false) {
  const owner = { source: 'ReviewHB', className: 'Cleric', classSource: 'PHB' }
  const features = ['First', 'Second'].map((name, index) => ({
    ...owner,
    name,
    subclassShortName: 'Review',
    subclassSource: 'ReviewHB',
    level: index ? 6 : 1,
    entries: [`${name} rules`],
  }))
  const uid = (row: (typeof features)[number]) =>
    [
      row.name,
      row.className,
      row.classSource,
      row.subclassShortName,
      row.subclassSource,
      row.level,
      row.source,
    ].join('|')
  let draft = writeEditorRow(
    newEditorDraft('Review', 'RV', 'ReviewHB', '1', 'classic'),
    'subclass',
    0,
    {
      ...owner,
      name: 'Review Domain',
      shortName: 'Review',
      subclassFeatures: features.map(uid),
    },
  )
  draft.document.subclassFeature = features
  const selected = shifted ? 1 : 0
  if (shifted) {
    draft.document.subclass = [
      { ...owner, name: 'Other Domain', shortName: 'Other', subclassFeatures: [] },
      ...(draft.document.subclass as unknown[]),
    ]
    draft.document.subclassFeature = [
      { ...features[0], name: 'Other', subclassShortName: 'Other' },
      ...features,
    ]
  }
  const raw = JSON.parse(serializeHomebrewEntry(draft, 'subclass', selected))
  raw.subclassFeature[1][field] = value
  raw.subclass[0].subclassFeatures = raw.subclassFeature.map(uid)
  draft = writeHomebrewEntryJson(draft, 'subclass', selected, JSON.stringify(raw))
  const base = makeGameDataFixture({
    classes: [
      makeClassFixture({
        name: 'Cleric',
        classFeatureRefs: [1, 6].map((level) => ({
          name: 'Domain',
          className: 'Cleric',
          ref: `Domain|Cleric|PHB|${level}|PHB`,
          gainSubclassFeature: true,
        })),
      }),
    ],
  })
  const library = { revision: null, packs: [] }
  const isolated = materializeHomebrewEntry(draft, 'subclass', selected, library)
  expect(isolated.index).toBe(0)
  const issue = validateEditorDraft(isolated.draft, base, base, library).issues?.find(({ path }) =>
    path.startsWith(`subclass.${isolated.index}.features.1.${field}`),
  )
  expect(issue).toBeDefined()
  const fallback = vi.fn()
  const writeFeature = vi.fn()
  function Fields() {
    const [editing, setEditing] = useState(draft)
    return (
      <div className="homebrew-form">
        <fieldset disabled={disabled}>
          <SubclassEditorFields
            row={(editing.document.subclass as Record<string, unknown>[])[selected]}
            document={editing.document}
            base={base}
            edition="2014"
            locked={locked}
            patch={vi.fn()}
            writeFeature={(index, patch) => {
              writeFeature(index, patch)
              const next = writeSubclassDraftFeature(editing, selected, index, patch)
              if (next) setEditing(next)
              return !!next
            }}
          />
        </fieldset>
      </div>
    )
  }
  const view = render(<Fields />)
  const navigate = (
    path = issue!.path.replace(`subclass.${isolated.index}.`, `subclass.${selected}.`),
  ) =>
    act(() =>
      focusHomebrewIssue(path, {
        form: view.container.firstElementChild as HTMLElement,
        family: 'subclass',
        index: selected,
        fallback,
      }),
    )
  return { navigate, fallback, writeFeature }
}

test('noncurrent metadata issue opens the exact feature dialog, supports cancel and repeated focus', async () => {
  const { navigate, fallback, writeFeature } = form('level', 21, false, false, true)
  navigate()
  const level = await screen.findByRole('combobox', { name: 'Feature level' })
  expect(screen.getByLabelText('Feature name')).toHaveProperty('value', 'Second')
  expect(document.activeElement).toBe(level)
  fireEvent.keyDown(level, { key: 'Escape' })
  await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await vi.waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Edit feature details' }),
    ),
  )
  navigate('subclass.1.features.1.name')
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Feature name')))
  expect(fallback).not.toHaveBeenCalled()
  expect(writeFeature).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('Feature name'), { target: { value: 'Renamed' } })
  // The invalid level is retained until corrected through the same details form.
  fireEvent.submit(screen.getByRole('button', { name: 'Save feature' }).closest('form')!)
  expect(screen.getByRole('alert')).toBeDefined()
  fireEvent.keyDown(screen.getByLabelText('Feature name'), { key: 'Escape' })
  await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  navigate('subclass.1.features.1.entries')
  expect(screen.getByLabelText('Feature rules text')).toHaveProperty('value', 'Second rules')
})

test('JSON-only field preserves exact feature context and metadata save restores connected focus', async () => {
  const { navigate, fallback, writeFeature } = form('header', 5)
  navigate()
  expect(screen.getByLabelText('Feature rules text')).toHaveProperty('value', 'Second rules')
  expect(fallback).toHaveBeenCalledOnce()
  expect(writeFeature).not.toHaveBeenCalled()
  navigate('subclass.0.features.1.name')
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Feature name')))
  fireEvent.change(screen.getByLabelText('Feature name'), { target: { value: 'Renamed' } })
  fireEvent.submit(screen.getByRole('button', { name: 'Save feature' }).closest('form')!)
  await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await vi.waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Edit feature details' }),
    ),
  )
  expect(screen.getByRole('combobox', { name: /^Feature$/ }).textContent).toContain('Renamed')
  expect(screen.getByLabelText('Feature rules text')).toHaveProperty('value', 'Second rules')
  expect(writeFeature).toHaveBeenCalledOnce()
})

test('opaque entries fall back when the selected feature has no rules textarea', () => {
  const { navigate, fallback } = form('entries', [{ type: 'unsupported' }])
  navigate()
  expect(screen.queryByLabelText('Feature rules text')).toBeNull()
  expect(fallback).toHaveBeenCalledOnce()
})

test('locked metadata never opens an edit dialog', () => {
  const { navigate, fallback } = form('level', 21, true)
  navigate()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(fallback).toHaveBeenCalledOnce()
})

test('an effectively disabled feature control falls back instead of consuming focus', () => {
  const { navigate, fallback } = form('entries', [], false, true)
  navigate()
  navigate('subclass.0.features.1.name')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(fallback).toHaveBeenCalledTimes(2)
})

test('ordinary field and repeated plain entries focus remain reachable; foreign owners are ignored', () => {
  const { navigate, fallback } = form('entries', [])
  navigate('subclass.0.name')
  expect(document.activeElement).toBe(screen.getByRole('textbox', { name: /^Name$/ }))
  navigate()
  expect(document.activeElement).toBe(screen.getByLabelText('Feature rules text'))
  screen.getByRole('textbox', { name: /^Name$/ }).focus()
  navigate()
  expect(document.activeElement).toBe(screen.getByLabelText('Feature rules text'))
  navigate('subclass.1.features.0.entries')
  expect(document.activeElement).toBe(screen.getByLabelText('Feature rules text'))
  expect(fallback).not.toHaveBeenCalled()
  navigate('subclass.0.features.999.entries')
  expect(fallback).toHaveBeenCalledOnce()
  navigate('subclass.0.subclassFeatures.0')
  expect(fallback).toHaveBeenCalledTimes(2)
})

function featureControls(family: 'class' | 'subclass', count: number, parentAvailable = true) {
  const row = {
    name: 'Review',
    source: 'ReviewHB',
    ...(family === 'class'
      ? { hd: { number: 1, faces: 8 } }
      : {
          shortName: 'Review',
          className: 'Cleric',
          classSource: 'PHB',
          subclassFeatures: [],
        }),
  }
  let latest = writeEditorRow(
    newEditorDraft('Review', 'RV', 'ReviewHB', '1', 'classic'),
    family,
    0,
    row,
  )
  const features = Array.from({ length: count }, (_, index) => ({
    name: `Feature ${index + 1}`,
    level: 1,
    entries: [`Rules ${index + 1}`],
  }))
  if (family === 'class') latest = writeClassDraft(latest, 0, row, features)!
  else
    for (const feature of features)
      latest = writeSubclassDraftFeature(latest, 0, undefined, feature)!
  const base = makeGameDataFixture({
    classes: parentAvailable
      ? [
          makeClassFixture({
            name: 'Cleric',
            classFeatureRefs: [
              {
                name: 'Domain',
                className: 'Cleric',
                ref: 'Domain|Cleric|PHB|1|PHB',
                gainSubclassFeature: true,
              },
            ],
          }),
        ]
      : [],
  })
  function Host() {
    const [draft, setDraft] = useState(latest)
    const accept = (next: typeof draft | undefined) => {
      if (!next) throw new Error('Expected exact feature write')
      latest = next
      setDraft(next)
    }
    const current = (draft.document[family] as Record<string, unknown>[])[0]
    return family === 'class' ? (
      <ClassEditorFields
        row={current}
        document={draft.document}
        edition="2014"
        locked={false}
        patch={(row, features) => accept(writeClassDraft(draft, 0, row, features))}
      />
    ) : (
      <SubclassEditorFields
        row={current}
        document={draft.document}
        base={base}
        edition="2014"
        locked={false}
        patch={vi.fn()}
        writeFeature={(index, patch) => {
          const next = writeSubclassDraftFeature(draft, 0, index, patch)
          if (!next) return false
          accept(next)
          return true
        }}
      />
    )
  }
  render(<Host />)
  return () =>
    latest.document[family === 'class' ? 'classFeature' : 'subclassFeature'] as Record<
      string,
      unknown
    >[]
}

test.each([
  { family: 'class', limit: 64 },
  { family: 'subclass', limit: 32 },
] as const)('$family feature limit keeps enabled focus through Add, cancel, Remove and re-add', async ({
  family,
  limit,
}) => {
  const features = featureControls(family, limit - 1)
  const add = screen.getByRole('button', { name: 'Add feature' })
  add.focus()
  fireEvent.click(add)
  fireEvent.keyDown(await screen.findByLabelText('Feature name'), { key: 'Escape' })
  await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await vi.waitFor(() => expect(document.activeElement).toBe(add))
  expect(features()).toHaveLength(limit - 1)
  const saveLast = async (name: string) => {
    add.focus()
    fireEvent.click(add)
    fireEvent.change(await screen.findByLabelText('Feature name'), { target: { value: name } })
    fireEvent.submit(screen.getByRole('button', { name: 'Save feature' }).closest('form')!)
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(add).toHaveProperty('disabled', true)
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', {
          name: family === 'class' ? 'Edit feature' : 'Edit feature details',
        }),
      ),
    )
    expect(screen.getByRole('combobox', { name: /^Feature$/ }).textContent).toContain(name)
    expect(features()).toHaveLength(limit)
    expect(features()[0].entries).toEqual(['Rules 1'])
  }
  await saveLast(`Feature ${limit}`)
  const remove = screen.getByRole('button', { name: 'Remove feature' })
  remove.focus()
  fireEvent.click(remove)
  expect(add).toHaveProperty('disabled', false)
  expect(features()).toHaveLength(limit - 1)
  await vi.waitFor(() => expect(document.activeElement).toBe(family === 'subclass' ? add : remove))
  await saveLast(`Replacement ${limit}`)
})

test.each([
  true,
  false,
])('removing the last subclass feature focuses a stable control (parent available: %s)', async (parentAvailable) => {
  const features = featureControls('subclass', 1, parentAvailable)
  const remove = screen.getByRole('button', { name: 'Remove feature' })
  remove.focus()
  fireEvent.click(remove)
  expect(features()).toEqual([])
  expect(remove.isConnected).toBe(false)
  await vi.waitFor(() =>
    expect(document.activeElement).toBe(
      parentAvailable
        ? screen.getByRole('button', { name: 'Add feature' })
        : screen.getByRole('textbox', { name: /^Name$/ }),
    ),
  )
})
