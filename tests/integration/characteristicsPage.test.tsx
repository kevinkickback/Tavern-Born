import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { commitTauriExit } from '@/hooks/saveDraftForExit'
import { CUSTOM_ORGANIZATION_KEY } from '@/lib/character/organizationConstants'
import { readCharacterImage } from '@/lib/characterImageUpload'
import { CharacteristicsPage } from '@/pages/details/CharacteristicsPage'
import { useCharacterStore } from '@/store/characterStore'
import { makeCharacterFixture } from '../fixtures/characterFixtures'

vi.mock('@/lib/characterImageUpload', () => ({ readCharacterImage: vi.fn() }))

vi.mock('@/components/ui/select', async () => {
  const React = await vi.importActual<typeof import('react')>('react')
  const SelectContext = React.createContext<(value: string) => void>(() => undefined)

  return {
    Select: ({
      onValueChange,
      children,
    }: {
      onValueChange: (value: string) => void
      children: React.ReactNode
    }) => (
      <SelectContext.Provider value={onValueChange}>
        <div>{children}</div>
      </SelectContext.Provider>
    ),
    SelectTrigger: ({ id, children }: { id?: string; children: React.ReactNode }) => (
      <button id={id} type="button">
        {children}
      </button>
    ),
    SelectValue: ({ placeholder }: { placeholder?: string }) => <span>{placeholder}</span>,
    SelectContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => {
      const onValueChange = React.useContext(SelectContext)
      return (
        <button type="button" role="option" onClick={() => onValueChange(value)}>
          {children}
        </button>
      )
    },
  }
})

vi.mock('@/hooks/data/useFilteredGameData', () => ({
  useFilteredGameData: () => ({
    deities: [],
    organizations: [
      {
        name: 'Harpers',
        source: 'SCAG',
        description: 'A {@b covert network} that opposes tyranny.',
      },
    ],
  }),
}))

function setActiveCharacter(character = makeCharacterFixture()) {
  useCharacterStore.setState({
    characters: [character],
    activeCharacterId: character.id,
    activeCharacter: character,
  })
}

function inputValue(placeholder: string): string {
  return (screen.getByPlaceholderText(placeholder) as HTMLInputElement | HTMLTextAreaElement).value
}

describe('CharacteristicsPage', () => {
  beforeEach(() => {
    setActiveCharacter(
      makeCharacterFixture({
        id: 'character-one',
        name: 'First Character',
        details: { playerName: 'First Player', age: 32 },
      }),
    )
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  test('populates fields and refreshes them when the active character changes', async () => {
    render(<CharacteristicsPage />)

    expect(inputValue('Character name')).toBe('First Character')
    expect(inputValue('Player name')).toBe('First Player')
    expect(inputValue('25')).toBe('32')

    const secondCharacter = makeCharacterFixture({
      id: 'character-two',
      name: 'Second Character',
      details: { playerName: 'Second Player', age: 44 },
    })
    act(() => {
      useCharacterStore.setState({
        characters: [secondCharacter],
        activeCharacterId: secondCharacter.id,
        activeCharacter: secondCharacter,
      })
    })

    await waitFor(() => {
      expect(inputValue('Character name')).toBe('Second Character')
      expect(inputValue('Player name')).toBe('Second Player')
      expect(inputValue('25')).toBe('44')
    })
  })

  test('persists detail edits immediately through the character store', async () => {
    const user = userEvent.setup()
    render(<CharacteristicsPage />)

    const playerName = screen.getByPlaceholderText('Player name')
    await user.clear(playerName)
    await user.type(playerName, 'Updated Player')

    expect(useCharacterStore.getState().activeCharacter?.details.playerName).toBe('Updated Player')

    const experience = screen.getByRole<HTMLInputElement>('textbox', { name: 'Experience Points' })
    await user.click(experience)
    await user.paste('12,345')
    expect(useCharacterStore.getState().activeCharacter?.experiencePoints).toBe(12345)
    expect(experience.value).toBe('12345')
    await user.tab()
    expect(experience.value).toBe('12,345')
    await user.clear(experience)
    expect(useCharacterStore.getState().activeCharacter?.experiencePoints).toBe(0)
    await user.paste('9,007,199,254,740,992')
    expect(useCharacterStore.getState().activeCharacter?.experiencePoints).toBe(9007199254740992)
  })

  test('allows clearing and replacing the name while keeping the character valid', async () => {
    const user = userEvent.setup()
    render(<CharacteristicsPage />)

    const name = screen.getByPlaceholderText('Character name')
    await user.clear(name)
    fireEvent.change(screen.getByPlaceholderText('Player name'), { target: { value: 'Editor' } })

    expect((name as HTMLInputElement).value).toBe('')
    expect(useCharacterStore.getState().activeCharacter?.name).toBe('First Character')

    await user.type(name, 'Replacement')
    expect(useCharacterStore.getState().activeCharacter?.name).toBe('Replacement')
  })

  test('a custom organization ignores its legacy tint and changing to a preset clears editable fields', async () => {
    const customCharacter = makeCharacterFixture({
      details: {
        organizationSelectionKey: CUSTOM_ORGANIZATION_KEY,
        organizationCustomName: 'Custom Group',
        organizationCustomDescription: 'Send <warning> to {@b allies} & wait.',
        organizationCustomImage: 'data:image/png;base64,image',
        organizationCustomGradient: 'rose',
      },
    })
    setActiveCharacter(customCharacter)
    const user = userEvent.setup()
    render(<CharacteristicsPage />)

    await user.click(screen.getByRole('tab', { name: 'Connections' }))
    expect(screen.queryByRole('button', { name: /organization background/i })).toBeNull()
    expect(
      screen
        .getByRole('heading', { name: 'Custom Group' })
        .parentElement?.parentElement?.classList.contains('bg-surface-raised'),
    ).toBe(true)
    expect(screen.getByRole('img', { name: 'Custom Group' })).toBeTruthy()
    expect(screen.getByText('allies').parentElement?.textContent).toBe(
      'Send <warning> to allies & wait.',
    )
    fireEvent.click(await screen.findByRole('option', { name: 'Harpers' }))

    await waitFor(() => {
      expect(useCharacterStore.getState().activeCharacter?.details).toMatchObject({
        organizationSelectionKey: 'Harpers|SCAG',
        organizationCustomName: '',
        organizationCustomDescription: '',
        organizationCustomImage: '',
        organizationCustomGradient: 'rose',
      })
    })
    expect(screen.getByText('covert network').tagName).toBe('STRONG')
  })

  test('an emblem picked after exit begins cannot cancel an earlier admitted upload', async () => {
    setActiveCharacter(
      makeCharacterFixture({ details: { organizationSelectionKey: CUSTOM_ORGANIZATION_KEY } }),
    )
    let finishUpload!: (image: string) => void
    const upload = new Promise<string>((resolve) => {
      finishUpload = resolve
    })
    vi.mocked(readCharacterImage).mockReturnValueOnce(upload)
    const { container } = render(<CharacteristicsPage />)
    await userEvent.click(screen.getByRole('tab', { name: 'Connections' }))
    const input = container.querySelector('input[type="file"]')!
    fireEvent.change(input, {
      target: { files: [new File(['first'], 'first.png', { type: 'image/png' })] },
    })

    const emblem = () =>
      useCharacterStore.getState().activeCharacter?.details.organizationCustomImage
    const exit = vi.fn(() => Promise.reject(new Error('Unexpected native exit')))
    const closing = commitTauriExit(() => !emblem(), exit).catch((error: unknown) => error)
    fireEvent.change(input, {
      target: { files: [new File(['later'], 'later.png', { type: 'image/png' })] },
    })
    await act(() => {
      finishUpload('data:image/png;base64,c2F2ZWQ=')
      return upload
    })

    await expect(closing).resolves.toBe(false)
    expect(emblem()).toBe('data:image/png;base64,c2F2ZWQ=')
    expect(readCharacterImage).toHaveBeenCalledOnce()
    expect(exit).not.toHaveBeenCalled()
  })

  test('a pending emblem upload cannot replace the image on another character', async () => {
    setActiveCharacter(
      makeCharacterFixture({
        id: 'first',
        details: { organizationSelectionKey: CUSTOM_ORGANIZATION_KEY },
      }),
    )
    let finishUpload!: (image: string) => void
    vi.mocked(readCharacterImage).mockReturnValueOnce(
      new Promise((resolve) => {
        finishUpload = resolve
      }),
    )
    const { container } = render(<CharacteristicsPage />)
    await userEvent.click(screen.getByRole('tab', { name: 'Connections' }))
    fireEvent.change(container.querySelector('input[type="file"]')!, {
      target: { files: [new File(['art'], 'emblem.png', { type: 'image/png' })] },
    })
    const savedImage = 'data:image/png;base64,existing'
    act(() => {
      setActiveCharacter(
        makeCharacterFixture({
          id: 'second',
          details: {
            organizationSelectionKey: CUSTOM_ORGANIZATION_KEY,
            organizationCustomImage: savedImage,
          },
        }),
      )
    })
    await act(async () => finishUpload('data:image/png;base64,replacement'))
    expect(useCharacterStore.getState().activeCharacter?.details.organizationCustomImage).toBe(
      savedImage,
    )
  })
})
