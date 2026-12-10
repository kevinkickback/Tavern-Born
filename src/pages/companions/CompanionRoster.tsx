import type { Ref } from 'react'
import { Link } from 'react-router-dom'
import { getCompanionOrigin } from '@/components/character/companionOrigin'
import { useCompanionMutations } from '@/hooks/character/useCompanionMutations'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { getSpellNameKey } from '@/lib/calculations/spellIdentity'
import { canCaptureSavedCompanionSubject } from '@/lib/character/characterCompanionSnapshot'
import { canRemoveCompanion } from '@/lib/character/commands/companionCommands'
import {
  canEmpowerFamiliar,
  getBattleFamiliarSetup,
  getCompanionCoverAssignment,
  getEmpoweredFamiliarRow,
  getNewCompanionSpellSheetRoutes,
  needsCompanionSetup,
  type RosterCompanion,
} from '@/lib/character/companionDetails'
import {
  getCompanionSpellSheetOpportunities,
  hasCompanionSpellForm,
} from '@/lib/character/companionSpellSheets'
import { COMPANION_CONTENT_SETTINGS_PATH } from '@/lib/navigation/companionNavigation'
import { COMPANION_PLACEHOLDER_COVER } from '@/lib/schema/companionCoverIds'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Character } from '@/types/character'
import { CompanionCardFrame } from './CompanionCardFrame'
import { CompanionSetupDialog } from './CompanionSetupDialog'
import { RemoveCompanionCardButton } from './CustomCompanionForms'
import { getDefaultCompanionCover, readCompanionCoverAssignment } from './companionCovers'
import { WildCompanionForms } from './WildCompanionForm'

export function CompanionRoster({
  character,
  calculation,
  companions,
  selectedId,
  setupRequest,
  addButton,
  onSelect,
  onCreated,
  onRemoved,
}: {
  character: Character
  calculation: CharacterCalculationContext
  companions: readonly RosterCompanion[]
  selectedId?: string
  setupRequest?: { id: string; claim: () => boolean }
  addButton: Ref<HTMLButtonElement>
  onSelect: (id: string, trigger: HTMLButtonElement) => void
  onCreated: (id: string, focusAdd?: boolean) => void
  onRemoved: (id: string) => void
}) {
  const mutations = useCompanionMutations()
  const savedCharacters = useCharacterStore((state) => state.characters)
  const sourceData = useGameDataStore((state) => state.gameData)
  const opportunities = getCompanionSpellSheetOpportunities(calculation)
  const missingBattleTemplate =
    opportunities.some(
      (route) => route.kind === 'battleFamiliar' && !route.templateForms?.length,
    ) &&
    !opportunities.some((route) => route.kind === 'battleFamiliar' && !!route.templateForms?.length)
  const results = [...companions].sort((left, right) => left.name.localeCompare(right.name))
  const spellCards = new Map<string, ReturnType<typeof getNewCompanionSpellSheetRoutes>>()
  for (const route of getNewCompanionSpellSheetRoutes(calculation, companions, opportunities)) {
    const key = getSpellNameKey(route.spell.name)
    const routes = spellCards.get(key)
    if (routes) routes.push(route)
    else spellCards.set(key, [route])
  }

  return (
    <div className="@container p-4">
      <div className="flex flex-wrap justify-end gap-2 empty:hidden [&:not(:empty)]:mb-3">
        <WildCompanionForms {...{ character, calculation, mutations }} />
      </div>
      <ul aria-label="Companion roster" className="companion-roster-grid">
        <li className="companion-roster-item">
          <CompanionSetupDialog
            character={character}
            calculation={calculation}
            mutations={mutations}
            triggerRef={addButton}
            onCreated={onCreated}
          />
        </li>
        {[...spellCards.entries()]
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([key, routes]) => {
            const available = routes.filter(
              (route) =>
                hasCompanionSpellForm(route, calculation) ||
                (route.kind === 'simulacrum' &&
                  savedCharacters.some((subject) =>
                    canCaptureSavedCompanionSubject(subject, sourceData),
                  )),
            )
            const availableInCatalog =
              !available.length &&
              routes.some((route) =>
                hasCompanionSpellForm(route, calculation, sourceData?.creatures),
              )
            const recoveryLabel = availableInCatalog
              ? 'Manage character sources'
              : 'Manage additional content'
            return (
              <li key={key} className="companion-roster-item">
                {available.length ? (
                  <CompanionSetupDialog
                    character={character}
                    calculation={calculation}
                    mutations={mutations}
                    spellOptions={available}
                    onCreated={onCreated}
                  />
                ) : (
                  <Link
                    to={availableInCatalog ? '/sources' : COMPANION_CONTENT_SETTINGS_PATH}
                    aria-label={`${routes[0].spell.name}: companion forms unavailable. ${recoveryLabel}`}
                    className="companion-roster-card companion-setup-card"
                  >
                    <CompanionCardFrame
                      name={routes[0].spell.name}
                      subtitle={recoveryLabel}
                      manuallyAdded={false}
                      cover={COMPANION_PLACEHOLDER_COVER}
                      sourceUnavailable
                    />
                  </Link>
                )}
              </li>
            )
          })}
        {results.map((companion) => {
          const origin = getCompanionOrigin(companion)
          const pending = needsCompanionSetup(companion)
          const openRequest = setupRequest?.id === companion.id ? setupRequest.claim : undefined
          const automatic = getDefaultCompanionCover(companion)
          const battleSetup = getBattleFamiliarSetup(companion)
          const battle = battleSetup && getEmpoweredFamiliarRow(companion, battleSetup, calculation)
          const { cover, transform } = readCompanionCoverAssignment(
            getCompanionCoverAssignment(character, companion),
          )
          return (
            <li key={companion.id} className="companion-roster-item">
              {pending ? (
                <CompanionSetupDialog
                  {...{ character, companion, calculation, mutations, onCreated, openRequest }}
                />
              ) : (
                <button
                  type="button"
                  aria-pressed={companion.id === selectedId}
                  aria-description={origin.description}
                  className="companion-roster-card"
                  onClick={(event) => onSelect(companion.id, event.currentTarget)}
                >
                  <CompanionCardFrame
                    name={companion.name}
                    subtitle={origin.label}
                    manuallyAdded={origin.manuallyAdded}
                    cover={cover ?? automatic}
                    automatic={automatic}
                    transform={transform}
                    sourceUnavailable={!companion.creature}
                  />
                </button>
              )}
              <div className="companion-roster-tools">
                {missingBattleTemplate && canEmpowerFamiliar(companion) && (
                  <Link to={COMPANION_CONTENT_SETTINGS_PATH} className="text-xs underline">
                    Battle Familiar source unavailable
                  </Link>
                )}
                {!pending && (
                  <CompanionSetupDialog
                    {...{ character, companion, calculation, mutations, onCreated, openRequest }}
                  />
                )}
                {battle && (
                  <CompanionSetupDialog
                    character={character}
                    companion={companion}
                    calculation={calculation}
                    mutations={mutations}
                    battle={battle}
                  />
                )}
                {canRemoveCompanion(companion) && (
                  <RemoveCompanionCardButton
                    character={character}
                    calculation={calculation}
                    companion={companion}
                    mutations={mutations}
                    onRemoved={onRemoved}
                  />
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
