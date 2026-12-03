import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { INITIAL_CHARACTER_DATA } from '@/components/character/wizard/constants'
import { BackgroundStep } from '@/components/character/wizard/steps/5-BackgroundStep'
import { buildRecursiveLookup } from '@/lib/renderer/recursiveTooltip'
import type { Background5e } from '@/types/5etools'

describe('BackgroundStep', () => {
  afterEach(() => {
    cleanup()
  })

  test('sorts background rows across sources and defaults from catalog order', async () => {
    const onChange = vi.fn()
    const backgrounds: Background5e[] = [
      {
        name: 'Charlatan',
        source: 'TCE',
        entries: ['You have always had a way with lies.'],
      } as Background5e,
      {
        name: 'Acolyte',
        source: 'TCE',
        entries: ['You have spent your life in service to a temple.'],
      } as Background5e,
      { name: 'Charlatan', source: 'PHB' } as Background5e,
    ]

    const { getAllByRole } = render(
      <BackgroundStep
        recursiveLookup={buildRecursiveLookup({})}
        data={{
          ...INITIAL_CHARACTER_DATA,
          background: '',
          backgroundSource: '',
        }}
        onChange={onChange}
        backgrounds={backgrounds}
      />,
    )

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith({
        background: 'Charlatan',
        backgroundSource: 'TCE',
      })
    })
    expect(
      getAllByRole('button', { name: /^(Acolyte|Charlatan) (PHB|TCE)$/ }).map(
        (button) => button.textContent,
      ),
    ).toEqual(['AcolyteTCE', 'CharlatanPHB', 'CharlatanTCE'])
  })

  test('selecting a background updates background and source', () => {
    const onChange = vi.fn()
    const backgrounds: Background5e[] = [
      { name: 'Acolyte', source: 'PHB', entries: ['Acolyte description.'] } as Background5e,
      { name: 'Sage', source: 'PHB', entries: ['Sage description.'] } as Background5e,
    ]

    const { getByRole } = render(
      <BackgroundStep
        recursiveLookup={buildRecursiveLookup({})}
        data={{
          ...INITIAL_CHARACTER_DATA,
          background: 'Acolyte',
          backgroundSource: 'PHB',
        }}
        onChange={onChange}
        backgrounds={backgrounds}
      />,
    )

    fireEvent.click(getByRole('button', { name: /sage/i }))

    expect(onChange).toHaveBeenCalledWith({
      background: 'Sage',
      backgroundSource: 'PHB',
    })
  })

  test('keeps the authored background feature accessible in compact Details', () => {
    const backgrounds: Background5e[] = [
      {
        name: 'Sage',
        source: 'PHB',
        entries: [
          'You spent years learning the lore of the multiverse.',
          {
            type: 'entries',
            name: 'Feature: Researcher',
            entries: ['When you attempt to learn lore, you usually know where to find it.'],
          },
        ],
      } as Background5e,
    ]

    const { getByRole, queryByText } = render(
      <BackgroundStep
        recursiveLookup={buildRecursiveLookup({})}
        data={{
          ...INITIAL_CHARACTER_DATA,
          background: 'Sage',
          backgroundSource: 'PHB',
        }}
        onChange={vi.fn()}
        backgrounds={backgrounds}
      />,
    )

    expect(getByRole('heading', { name: 'Background Feature' })).toBeTruthy()
    expect(getByRole('button', { name: 'Researcher' })).toBeTruthy()
    expect(queryByText(/spent years learning the lore/i)).toBeNull()
  })
})
