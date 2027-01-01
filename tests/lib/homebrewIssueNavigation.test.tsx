// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { HomebrewJsonEditor } from '@/components/homebrew/HomebrewJsonEditor'
import {
  newEditorDraft,
  validateEditorDraft,
  writeEditorRow,
  writeSubclassDraftFeature,
} from '@/lib/homebrew/editorDraft'
import {
  materializeHomebrewEntry,
  serializeHomebrewEntry,
  writeHomebrewEntryJson,
} from '@/lib/homebrew/entryWorkflow'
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
