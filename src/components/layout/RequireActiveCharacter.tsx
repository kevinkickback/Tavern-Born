import { useLayoutEffect } from 'react'
import { Navigate, Outlet, useMatch } from 'react-router-dom'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'

export function RequireActiveCharacter() {
  const hasCharacter = useCharacterStore((state) => !!state.activeCharacter)
  const activating = useGameDataStore((state) => state.isCatalogActivating)
  const homebrewActivating = useGameDataStore((state) => state.isHomebrewActivating)
  const isAdditionalContent = useMatch('/sources')
  const recovering = useGameDataStore((state) => state.isStartupRecovering)
  const hasGameData = useGameDataStore((state) => state.gameData !== null)
  const protectCatalog = useGameDataStore((state) => state.protectCatalog)
  useLayoutEffect(() => {
    if (hasCharacter && hasGameData && !activating && !recovering)
      return protectCatalog('character-workspace')
  }, [hasCharacter, hasGameData, activating, recovering, protectCatalog])
  if (recovering) return null
  if (hasCharacter && activating && !(homebrewActivating && isAdditionalContent))
    return <p role="status">Applying game data…</p>
  return hasCharacter ? <Outlet /> : <Navigate to="/" replace />
}
