import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import {
  resolveInitialSpellSelectionIds,
  SpellSelectionModal,
} from '@/components/modals/SpellSelectionModal'
import { SourcesAccordion } from '@/components/provenance/SourcesAccordion'
import { addSpellGrant, getSpellRows, makeSourceTag } from '@/lib/provenance'
import type { Spell5e } from '@/types/5etools'
import { makeCharacterFixture } from '../fixtures/characterFixtures'

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.hasAttribute('data-selection-scroll-container') ? 600 : 160
  })
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(800)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function makeSpell(name: string, source: string, overrides: Partial<Spell5e> = {}): Spell5e {
  return {
    name,
    source,
    level: 0,
    school: 'A',
    time: [{ number: 1, unit: 'action' }],
    range: { type: 'point', distance: { type: 'feet', amount: 30 } },
    components: { v: true, s: true },
    duration: [{ type: 'instant' }],
    entries: [],
    ...overrides,
  }
}

describe('SpellSelectionModal identity', () => {
  test('narrows levels like schools within the hard level limits', async () => {
    const onConfirm = vi.fn()
    render(
      <SpellSelectionModal
        open
        onOpenChange={vi.fn()}
        spells={[
          makeSpell('Shield', 'PHB', { level: 1 }),
          makeSpell('Fireball', 'PHB', { level: 3, school: 'V' }),
          makeSpell('Fear', 'PHB', { level: 3 }),
          makeSpell('Ice Storm', 'PHB', { level: 4 }),
        ]}
        allowedLevels={new Set(['1', '3'])}
        onConfirm={onConfirm}
      />,
    )
    await waitFor(() => expect(screen.getByText('Shield')).toBeTruthy())
    expect(screen.getByText('Fireball')).toBeTruthy()
    expect(screen.getByText('Fear')).toBeTruthy()
    expect(screen.queryByText('Ice Storm')).toBeNull()
    const first = screen.getByRole('checkbox', { name: 'Level 1' })
    const third = screen.getByRole('checkbox', { name: 'Level 3' })
    expect(third.getAttribute('aria-checked')).toBe('false')
    expect(screen.getByRole('checkbox', { name: 'Level 4' }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getByText('Shield'))
    fireEvent.click(third)
    await waitFor(() =>
      expect(document.querySelector('[data-selection-list-size="2"]')).toBeTruthy(),
    )
    fireEvent.click(first)
    await waitFor(() =>
      expect(document.querySelector('[data-selection-list-size="3"]')).toBeTruthy(),
    )
    fireEvent.click(first)
    fireEvent.click(third)
    await waitFor(() =>
      expect(document.querySelector('[data-selection-list-size="3"]')).toBeTruthy(),
    )
    fireEvent.click(screen.getByRole('checkbox', { name: 'Evocation' }))
    await waitFor(() =>
      expect(document.querySelector('[data-selection-list-size="1"]')).toBeTruthy(),
    )
    expect(screen.getByText('Fireball')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(onConfirm).toHaveBeenCalledWith(['Shield|PHB'], 'default')
  })

  test('keeps an explicitly empty hard level pool empty', () => {
    render(
      <SpellSelectionModal
        open
        onOpenChange={vi.fn()}
        spells={[makeSpell('Light', 'PHB')]}
        allowedLevels={new Set()}
        onConfirm={vi.fn()}
      />,
    )
    expect(screen.queryByText('Light')).toBeNull()
  })

  test('hides a single eligible level and ignores a stale initial level filter', async () => {
    render(
      <SpellSelectionModal
        open
        onOpenChange={vi.fn()}
        spells={[makeSpell('Light', 'PHB'), makeSpell('Shield', 'PHB', { level: 1 })]}
        allowedLevels={new Set(['0'])}
        initialFilters={{ level: new Set(['1']) }}
        onConfirm={vi.fn()}
      />,
    )
    await waitFor(() => expect(screen.getByText('Light')).toBeTruthy())
    expect(screen.queryByRole('checkbox', { name: /Cantrip|Level 1/ })).toBeNull()
    expect(screen.getByRole('checkbox', { name: 'Abjuration' })).toBeTruthy()
    expect(screen.queryByText('Shield')).toBeNull()
  })

  test('shows remaining levels when refreshing removes the only checked level', async () => {
    const first = makeSpell('Shield', 'PHB', { level: 1 })
    const second = makeSpell('Blur', 'PHB', { level: 2 })
    const third = makeSpell('Fireball', 'PHB', { level: 3 })
    const props = {
      open: true,
      onOpenChange: vi.fn(),
      allowedLevels: new Set(['1', '2', '3']),
      onConfirm: vi.fn(),
    }
    const { rerender } = render(<SpellSelectionModal {...props} spells={[first, second, third]} />)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Level 2' }))
    await waitFor(() => expect(screen.queryByText('Shield')).toBeNull())

    rerender(<SpellSelectionModal {...props} spells={[first, third]} />)
    expect(screen.queryByRole('checkbox', { name: 'Level 2' })).toBeNull()
    await waitFor(() => expect(screen.getByText('Shield')).toBeTruthy())
    expect(screen.getByText('Fireball')).toBeTruthy()
  })

  test('current exact list policy is captured at Confirm while hard targets remain constrained', async () => {
    const onConfirm = vi.fn()
    render(
      <SpellSelectionModal
        open
        onOpenChange={vi.fn()}
        spells={[
          makeSpell('Light', 'PHB'),
          makeSpell('Message', 'PHB'),
          makeSpell('Shield', 'PHB', { level: 1 }),
        ]}
        classListReferences={new Set(['light|phb'])}
        allowedSpellReferences={new Set(['light|phb', 'message|phb'])}
        allowedLevels={new Set(['0'])}
        categories={[{ key: 'choice', label: 'cantrip', max: 1, test: () => true }]}
        onConfirm={onConfirm}
      />,
    )
    await waitFor(() => expect(screen.getByText('Light')).toBeTruthy())
    expect(screen.queryByText('Message')).toBeNull()
    fireEvent.click(screen.getByRole('switch', { name: 'Ignore class restrictions' }))
    await waitFor(() => expect(screen.getByText('Message')).toBeTruthy())
    expect(screen.queryByText('Shield')).toBeNull()
    fireEvent.click(screen.getByText('Message'))
    fireEvent.click(screen.getByRole('switch', { name: 'Ignore class restrictions' }))
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Confirm' }).disabled).toBe(true)
    fireEvent.click(screen.getByRole('switch', { name: 'Ignore class restrictions' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(onConfirm).toHaveBeenCalledWith(['Message|PHB'], 'ignore-class-list')
  })

  test('opening a saved bypass keeps that explicit policy when known spells are hidden', async () => {
    const onConfirm = vi.fn()
    render(
      <SpellSelectionModal
        open
        onOpenChange={vi.fn()}
        spells={[makeSpell('Light', 'PHB'), makeSpell('Message', 'PHB')]}
        classListReferences={new Set()}
        characterSpellNames={new Set(['Light|PHB'])}
        initialSelectedNames={['Message|PHB']}
        initialFilters={{ visibility: new Set(['ignore-class-list']) }}
        onConfirm={onConfirm}
      />,
    )
    await waitFor(() => expect(screen.getAllByText('Message')).toHaveLength(2))
    expect(
      screen
        .getByRole('switch', { name: 'Ignore class restrictions' })
        .getAttribute('aria-checked'),
    ).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(onConfirm).toHaveBeenCalledWith(['Message|PHB'], 'ignore-class-list')
  })

  test('racial choices allow one printing per logical spell within the same choice', async () => {
    const onConfirm = vi.fn()
    render(
      <SpellSelectionModal
        open
        onOpenChange={vi.fn()}
        selectionMode="racial-choice"
        spells={[
          makeSpell('Light', 'PHB'),
          makeSpell('Light', 'TCE'),
          makeSpell('Mage Hand', 'PHB'),
        ]}
        categories={[{ key: 'selection', label: 'cantrips', max: 2, test: () => true }]}
        onConfirm={onConfirm}
      />,
    )
    await waitFor(() => expect(screen.getAllByText('Light')).toHaveLength(2))
    const lights = screen.getAllByText('Light')
    fireEvent.click(lights[1])
    expect(lights[0].closest('button')!.disabled).toBe(true)
    expect(screen.getByText('Mage Hand').closest('button')!.disabled).toBe(false)
    fireEvent.click(screen.getByText('Mage Hand'))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(onConfirm).toHaveBeenCalledWith(['Light|TCE', 'Mage Hand|PHB'], 'default')
  })

  test('catalog choices continue to hide known logical spells across printings', async () => {
    render(
      <SpellSelectionModal
        open
        onOpenChange={vi.fn()}
        spells={[
          makeSpell('Light', 'PHB'),
          makeSpell('Light', 'TCE'),
          makeSpell('Mage Hand', 'PHB'),
        ]}
        characterSpellNames={new Set(['Light|PHB'])}
        onConfirm={vi.fn()}
      />,
    )
    await waitFor(() => expect(screen.getByText('Mage Hand')).toBeTruthy())
    expect(screen.queryByText('Light')).toBeNull()
    fireEvent.click(screen.getByRole('switch', { name: 'Hide already-known spells' }))
    await waitFor(() => expect(screen.getAllByText('Light')).toHaveLength(2))
    for (const label of screen.getAllByText('Light'))
      expect(label.closest('button')!.disabled).toBe(true)
  })

  test('hides a canonical catalog spell when the stored known name is lowercase', async () => {
    render(
      <SpellSelectionModal
        open={true}
        onOpenChange={vi.fn()}
        spells={[makeSpell('Mage Hand', 'PHB'), makeSpell('Fire Bolt', 'PHB')]}
        characterSpellNames={new Set(['mage hand'])}
        onConfirm={vi.fn()}
      />,
    )

    await waitFor(() =>
      expect(document.querySelector('[data-selection-list-size="1"]')).toBeTruthy(),
    )
    expect(screen.queryByText('Mage Hand')).toBeNull()
  })

  test('uses an explicit source when resolving duplicate catalog names', () => {
    const spells = [makeSpell('Mage Hand', 'PHB'), makeSpell('Mage Hand', 'XPHB')]
    expect(resolveInitialSpellSelectionIds(spells, ['mage hand|XPHB'])).toEqual(['mage hand|xphb'])
  })

  test('an unavailable qualified target never highlights another printing', () => {
    expect(
      resolveInitialSpellSelectionIds([makeSpell('Mage Hand', 'PHB')], ['Mage Hand|XPHB']),
    ).toEqual(['mage hand|xphb'])
  })

  test('a withdrawn selection explains availability before a class-list blocker', () => {
    const options = {
      open: true,
      onOpenChange: vi.fn(),
      onConfirm: vi.fn(),
      allowClassListBypass: false,
      initialSelectedNames: ['Mage Hand|PHB'],
    }
    const { rerender } = render(
      <SpellSelectionModal
        {...options}
        spells={[makeSpell('Mage Hand', 'PHB')]}
        classListReferences={new Set(['mage hand|phb'])}
      />,
    )
    rerender(
      <SpellSelectionModal
        {...options}
        spells={[makeSpell('Mage Hand', 'XPHB')]}
        classListReferences={new Set(['mage hand|xphb'])}
      />,
    )
    expect(screen.getByText(/Restore the unavailable spells in Game Data/)).toBeTruthy()
    expect(screen.queryByText(/enable Ignore class restrictions/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Confirm' }).hasAttribute('disabled')).toBe(true)
    expect(options.onConfirm).not.toHaveBeenCalled()
  })

  test('unchanged Confirm retains an unavailable qualified target', async () => {
    const onConfirm = vi.fn()
    render(
      <SpellSelectionModal
        open={true}
        onOpenChange={vi.fn()}
        spells={[makeSpell('Mage Hand', 'PHB')]}
        initialSelectedNames={['Mage Hand|XPHB']}
        selectionMode="racial-choice"
        onConfirm={onConfirm}
      />,
    )
    await waitFor(() =>
      expect(document.querySelector('[data-selection-list-size="1"]')).toBeTruthy(),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(onConfirm).toHaveBeenCalledWith(['Mage Hand|XPHB'], 'default')
  })

  test('an exact target pool excludes a competing printing and unrelated spells', async () => {
    render(
      <SpellSelectionModal
        open={true}
        onOpenChange={vi.fn()}
        spells={[
          makeSpell('Mage Hand', 'PHB'),
          makeSpell('Mage Hand', 'XPHB'),
          makeSpell('Light', 'XPHB'),
        ]}
        allowedSpellReferences={new Set(['mage hand|xphb'])}
        className="Wizard"
        classListOverrides={new Set(['Mage Hand|XPHB'])}
        onConfirm={vi.fn()}
      />,
    )
    await waitFor(() =>
      expect(document.querySelector('[data-selection-list-size="1"]')).toBeTruthy(),
    )
    expect(screen.queryByText('PHB')).toBeNull()
    expect(screen.queryByText('Light')).toBeNull()
    expect(screen.getByText('Mage Hand')).toBeTruthy()
    expect(screen.getByText('XPHB')).toBeTruthy()
    fireEvent.click(screen.getByRole('switch', { name: 'Ignore class restrictions' }))
    expect(document.querySelector('[data-selection-list-size="1"]')).toBeTruthy()
    expect(screen.queryByText('PHB')).toBeNull()
    expect(screen.queryByText('Light')).toBeNull()
  })

  test('replacing an unavailable printing requires explicitly removing its saved selection', async () => {
    const onConfirm = vi.fn()
    render(
      <SpellSelectionModal
        open
        onOpenChange={vi.fn()}
        spells={[makeSpell('Mage Hand', 'PHB')]}
        initialSelectedNames={['Mage Hand|XPHB']}
        selectionMode="racial-choice"
        onConfirm={onConfirm}
      />,
    )
    await waitFor(() => expect(screen.getByText('Mage Hand')).toBeTruthy())
    expect(screen.getByText('Mage Hand').closest('button')?.disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Deselect Mage Hand (XPHB)' }))
    expect(screen.getByText('Mage Hand').closest('button')?.disabled).toBe(false)
    fireEvent.click(screen.getByText('Mage Hand'))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(onConfirm).toHaveBeenCalledWith(['Mage Hand|PHB'], 'default')
  })

  test('a replacement withdrawn while the picker is open cannot clear the saved spell', async () => {
    const options = {
      open: true,
      onOpenChange: vi.fn(),
      onConfirm: vi.fn(),
      initialSelectedNames: ['Light|PHB'],
      replaceSelectedSpell: true,
      selectionMode: 'racial-choice' as const,
    }
    const light = makeSpell('Light', 'PHB')
    const { rerender } = render(
      <SpellSelectionModal {...options} spells={[light, makeSpell('Mage Hand', 'PHB')]} />,
    )
    const confirm = screen.getByRole<HTMLButtonElement>('button', { name: 'Confirm' })
    fireEvent.click(await screen.findByText('Mage Hand'))
    expect(confirm.disabled).toBe(false)
    rerender(<SpellSelectionModal {...options} spells={[light]} />)
    expect(confirm.disabled).toBe(true)
    fireEvent.click(confirm)
    expect(options.onConfirm).not.toHaveBeenCalled()
  })

  test('a single racial swap preserves locked targets and cannot confirm a withdrawn draft pick', async () => {
    const options = {
      open: true,
      onOpenChange: vi.fn(),
      onConfirm: vi.fn(),
      initialSelectedNames: ['Light|PHB'],
      selectionMode: 'racial-choice' as const,
      swapSingleRacialChoice: true,
      categories: [{ key: 'selection', label: 'cantrips', max: 1, test: () => true }],
      lockedNames: new Set(['Dancing Lights|PHB']),
    }
    const light = makeSpell('Light', 'PHB')
    const locked = makeSpell('Dancing Lights', 'PHB')
    const { rerender } = render(
      <SpellSelectionModal {...options} spells={[light, locked, makeSpell('Mage Hand', 'PHB')]} />,
    )
    const replacement = await screen.findByText('Mage Hand')
    expect(screen.getByText('Dancing Lights').closest('button')?.disabled).toBe(true)
    fireEvent.click(replacement)
    expect(replacement.closest('button')?.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText('Light').closest('button')?.getAttribute('aria-pressed')).toBe('false')
    rerender(<SpellSelectionModal {...options} spells={[light, locked]} />)
    const confirm = screen.getByRole<HTMLButtonElement>('button', { name: 'Confirm' })
    expect(confirm.disabled).toBe(true)
    fireEvent.click(confirm)
    expect(options.onConfirm).not.toHaveBeenCalled()
  })

  test.each([
    false,
    true,
  ])('a missing target consumes its slot until explicit removal (remove=%s)', async (remove) => {
    const onConfirm = vi.fn()
    render(
      <SpellSelectionModal
        open
        onOpenChange={vi.fn()}
        spells={[makeSpell('Light', 'PHB'), makeSpell('Dancing Lights', 'PHB')]}
        initialSelectedNames={['Mage Hand|XPHB', 'Light|PHB']}
        selectionMode="racial-choice"
        categories={[{ key: 'selection', label: 'cantrips', max: 2, test: () => true }]}
        onConfirm={onConfirm}
      />,
    )
    await waitFor(() => expect(screen.getByText('Dancing Lights')).toBeTruthy())
    expect(screen.getByText('Dancing Lights').closest('button')?.disabled).toBe(true)
    if (remove) {
      fireEvent.click(screen.getByRole('button', { name: 'Deselect Mage Hand (XPHB)' }))
      expect(screen.getByText('Dancing Lights').closest('button')?.disabled).toBe(false)
      fireEvent.click(screen.getByText('Dancing Lights'))
    }
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(onConfirm.mock.calls[0][0].sort()).toEqual(
      (remove ? ['Light|PHB', 'Dancing Lights|PHB'] : ['Light|PHB', 'Mage Hand|XPHB']).sort(),
    )
  })

  test('persists the selected source-qualified printing', async () => {
    const onConfirm = vi.fn()
    render(
      <SpellSelectionModal
        open={true}
        onOpenChange={vi.fn()}
        spells={[makeSpell('Mage Hand', 'PHB'), makeSpell('Mage Hand', 'XPHB')]}
        initialSelectedNames={['Mage Hand|XPHB']}
        onConfirm={onConfirm}
      />,
    )

    await waitFor(() =>
      expect(document.querySelector('[data-selection-list-size="2"]')).toBeTruthy(),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))

    expect(onConfirm).toHaveBeenCalledWith(['Mage Hand|XPHB'], 'default')
  })

  test('the Sources UI displays the target printing separately from its granting owner', () => {
    const character = makeCharacterFixture()
    let ledger = addSpellGrant(
      character.provenance,
      'Light|XPHB',
      makeSourceTag('race', character.race, 'fixed', character.raceSource),
    )
    ledger = addSpellGrant(ledger, 'Light|PHB', makeSourceTag('manual', 'User Choice', 'choice'))
    render(
      <SourcesAccordion
        sectionId="target-identity"
        rows={getSpellRows(ledger)}
        defaultCollapsed={false}
      />,
    )
    expect(screen.getByText('Light (XPHB)')).toBeTruthy()
    expect(screen.getByText('Light (PHB)')).toBeTruthy()
  })

  test('shows spells granted through the selected subclass list', async () => {
    const spell = makeSpell('Charm Person', 'PHB', {
      level: 1,
      classes: {
        fromSubclass: [
          {
            class: { name: 'Rogue', source: 'PHB' },
            subclass: { name: 'Arcane Trickster', source: 'PHB' },
          },
        ],
      },
    })

    render(
      <SpellSelectionModal
        open={true}
        onOpenChange={vi.fn()}
        spells={[spell]}
        allowedLevels={new Set(['1'])}
        initialFilters={{ level: new Set(['1']) }}
        className="Rogue"
        classSource="PHB"
        subclassName="Arcane Trickster"
        subclassSource="PHB"
        onConfirm={vi.fn()}
      />,
    )

    await waitFor(() =>
      expect(document.querySelector('[data-selection-list-size="1"]')).toBeTruthy(),
    )
  })
})
