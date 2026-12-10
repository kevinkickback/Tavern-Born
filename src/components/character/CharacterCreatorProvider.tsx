import {
  createContext,
  type Dispatch,
  type ReactNode,
  type RefObject,
  type SetStateAction,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { createProgressiveChunk } from '@/hooks/ui/createProgressiveChunk'
import { desktopShortcutAriaKey, useDesktopShortcut } from '@/hooks/ui/useDesktopShortcut'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import { CharacterDraftPrompt } from './CharacterDraftPrompt'

const useCreatorWizard = createProgressiveChunk(() => import('./wizard/CharacterCreationWizard'))

export const preloadCharacterCreator = useCreatorWizard.preload

type CreatorStage = { kind: 'draft'; editSession: symbol } | { kind: 'creator' }

interface LibraryCreatorState {
  busy: boolean
  search: RefObject<HTMLInputElement | null>
}

const CharacterCreatorContext = createContext<{
  requestCreate: (trigger: Element | null) => void
  available: boolean
  setLibraryState: Dispatch<SetStateAction<LibraryCreatorState | null>>
  shortcut: string | undefined
} | null>(null)

export function useCharacterCreator() {
  const creator = useContext(CharacterCreatorContext)
  if (!creator) throw new Error('CharacterCreatorProvider is missing.')
  return creator
}

export function CharacterCreatorProvider({
  children,
  fallbackFocusRef,
}: {
  children: ReactNode
  fallbackFocusRef?: RefObject<HTMLElement | null>
}) {
  const [stage, setStage] = useState<CreatorStage | null>(null)
  const [libraryState, setLibraryState] = useState<LibraryCreatorState | null>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  const protectCatalog = useGameDataStore((state) => state.protectCatalog)
  const activatingCatalog = useGameDataStore((state) => state.isCatalogActivating)
  const open = stage !== null
  const available = !open && !libraryState?.busy && !activatingCatalog

  useLayoutEffect(() => {
    if (open) return protectCatalog()
  }, [open, protectCatalog])

  const getReturnFocusTarget = () => {
    const origin = returnFocus.current
    return origin?.isConnected && !origin.matches('body, :disabled')
      ? origin
      : (libraryState?.search.current ?? fallbackFocusRef?.current ?? null)
  }

  const requestCreate = useCallback(
    (trigger: Element | null) => {
      if (!available || useGameDataStore.getState().isCatalogActivating) return
      returnFocus.current = trigger instanceof HTMLElement ? trigger : null
      const state = useCharacterStore.getState()
      setStage(
        state.hasUnsavedChanges()
          ? { kind: 'draft', editSession: state.editSession }
          : { kind: 'creator' },
      )
    },
    [available],
  )

  useDesktopShortcut('n', available, () => requestCreate(document.activeElement))

  return (
    <CharacterCreatorContext.Provider
      value={{
        requestCreate,
        available,
        setLibraryState,
        shortcut: available ? desktopShortcutAriaKey('n') : undefined,
      }}
    >
      {children}
      <CharacterDraftPrompt
        editSession={stage?.kind === 'draft' ? stage.editSession : null}
        intent="create"
        onCancel={() => setStage(null)}
        onContinue={() => setStage({ kind: 'creator' })}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (stage?.kind !== 'creator') getReturnFocusTarget()?.focus({ preventScroll: true })
        }}
      />
      {stage?.kind === 'creator' && (
        <CreatorDialog onClose={() => setStage(null)} getReturnFocusTarget={getReturnFocusTarget} />
      )}
    </CharacterCreatorContext.Provider>
  )
}

function CreatorDialog({
  onClose,
  getReturnFocusTarget,
}: {
  onClose: () => void
  getReturnFocusTarget: () => HTMLElement | null
}) {
  const wizard = useCreatorWizard()
  const title = useRef<HTMLHeadingElement>(null)
  const dismissed = useRef(false)

  if (wizard && 'module' in wizard) {
    return (
      <wizard.module.CharacterCreationWizard
        open
        onOpenChange={(open) => {
          if (!open) onClose()
        }}
        getReturnFocusTarget={getReturnFocusTarget}
      />
    )
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open) return
        dismissed.current = true
        onClose()
      }}
    >
      <DialogContent
        initialFocusRef={title}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (dismissed.current) getReturnFocusTarget()?.focus({ preventScroll: true })
        }}
        aria-describedby={undefined}
        className="sm:max-w-sm"
      >
        <DialogTitle ref={title} tabIndex={-1} className="outline-none">
          {wizard ? 'Character Creator couldn’t load' : 'Opening Character Creator…'}
        </DialogTitle>
      </DialogContent>
    </Dialog>
  )
}
