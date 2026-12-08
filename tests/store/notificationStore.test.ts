import { beforeEach, expect, test, vi } from 'vitest'
import { useNotificationStore } from '@/store/notificationStore'

beforeEach(() => {
  useNotificationStore.getState().clear()
})

test('retains exact totals and bounded display text without raw import diagnostics', () => {
  const entries = useNotificationStore.getState
  const longLabel = `invalid-${'x'.repeat(5_000)}`
  const failures = [
    { label: longLabel, reason: 'Unrecognized key: private-data', kind: 'validation' as const },
    { label: 'hero.tbc', reason: 'EACCES: C:\\private\\library.json', kind: 'storage' as const },
    { label: 'bad-json.tbc', reason: 'Unexpected token: secret text', kind: 'parse' as const },
    ...Array.from({ length: 50 }, (_, index) => ({
      label: `invalid-${index}.tbc`,
      reason: 'Invalid record',
      kind: 'validation' as const,
    })),
  ]
  entries().recordImport({ imported: [], failures })

  const [saved] = entries().entries
  expect(saved.kind).toBe('character-import')
  if (saved.kind !== 'character-import') throw new Error('Expected an import report')
  expect(saved.result.failedCount).toBe(53)
  expect(saved.result.report.failures).toHaveLength(40)
  expect(saved.result.report.failures[0].label).toMatch(/^invalid-x{291}…$/)
  expect(saved.result.report.failures[0].reason).toBe('Invalid character structure.')
  expect(saved.result.report.failures[1].reason).toBe('Could not read or save this entry.')
  expect(saved.result.report.failures[2].reason).toBe('Could not parse JSON.')
  expect(saved.result.shortened).toBe(true)
})

test('keeps separate imports but consolidates the same update failure in a bounded history', () => {
  const state = useNotificationStore.getState
  for (let index = 1; index <= 31; index++) {
    state().recordImport({
      imported: [{ name: `Hero ${index}`, renamed: false, idChanged: false }],
      failures: [],
    })
  }
  const importReport = {
    imported: [{ name: 'Hero 31', renamed: false, idChanged: false }],
    failures: [],
  }
  state().recordImport(importReport)
  state().recordScheduledUpdateFailure('1.2.3:package', 'The installer is missing.')
  state().recordScheduledUpdateFailure('1.2.3:package', 'The installer is missing.')

  const { entries } = state()
  expect(entries).toHaveLength(30)
  expect(entries.filter((entry) => entry.kind === 'scheduled-update-failure')).toHaveLength(1)
  expect(entries[0].kind).toBe('scheduled-update-failure')
  const imports = entries.flatMap((entry) =>
    entry.kind === 'character-import' ? entry.result.report.imported.map(({ name }) => name) : [],
  )
  expect(imports.slice(0, 2)).toEqual(['Hero 31', 'Hero 31'])
  expect(imports[imports.length - 1]).toBe('Hero 4')
})

test('groups consecutive level gains across elapsed time and keeps every result', () => {
  let now = 10_000
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
  try {
    const state = useNotificationStore.getState
    const levels = { key: 'class-level-up:hero', title: 'Class level gains' }
    for (let level = 1; level <= 20; level++) {
      state().recordToast({ title: `Fighter level ${level}`, severity: 'success', group: levels })
      now += 300
    }
    const burst = state().entries.filter((entry) => entry.kind === 'toast')
    expect(new Set(burst.map(({ groupId }) => groupId)).size).toBe(1)
    expect(burst.map(({ title }) => title)).toEqual(
      Array.from({ length: 20 }, (_, index) => `Fighter level ${20 - index}`),
    )

    state().remove([burst[0].id])
    expect(state().entries.some(({ id }) => id === burst[0].id)).toBe(false)
    expect(
      state().entries.filter(
        (entry) => entry.kind === 'toast' && entry.groupId === burst[0].groupId,
      ),
    ).toHaveLength(19)
    state().clear()
    expect(state().entries).toEqual([])
  } finally {
    clock.mockRestore()
  }
})

test('an intervening notification closes the group even if the notice is subsequently deleted', () => {
  const state = useNotificationStore.getState
  const group = { key: 'class-level-up:hero', title: 'Class level gains' }
  state().recordToast({ title: 'Fighter level 2', severity: 'success', group })
  state().recordImport({ imported: [], failures: [] })
  state().remove([state().entries[0].id])
  state().recordToast({ title: 'Fighter level 3', severity: 'success', group })
  state().recordToast({
    title: 'Another Fighter level 2',
    severity: 'success',
    group: { ...group, key: 'class-level-up:other' },
  })
  state().recordToast({ title: 'Fighter level 4', severity: 'success', group })

  for (const entry of state().entries) {
    expect(entry).toMatchObject({ kind: 'toast', groupId: entry.id })
  }
})
