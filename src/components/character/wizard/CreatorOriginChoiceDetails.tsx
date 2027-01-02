import { type ReactNode, useMemo, useState } from 'react'
import { StartingEquipmentOffers } from '@/components/character/StartingEquipmentOffers'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useFilteredGameData } from '@/hooks/data/useFilteredGameData'
import { useItemLookup, useRetainedToolProficiencyPools } from '@/hooks/data/useGameData'
import { useStartingEquipmentPolicy } from '@/hooks/data/useStartingEquipment'
import {
  resolveBackgroundEquipmentBlocks,
  resolveClassEquipmentBlocks,
} from '@/lib/5etools/startingEquipment'
import {
  CharacterEditingContext,
  type createCharacterEditingDraft,
  useEditingCharacter,
} from '@/store/characterEditingContext'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Background5e, Class5e } from '@/types/5etools'
import { CreatorChoiceDetails } from './CreatorChoiceDetails'
import { CreatorChoices } from './CreatorChoices'
import { CreatorClassChoices } from './CreatorClassChoices'
import { CreatorStartingEquipment } from './CreatorStartingEquipment'
import { getCreatorChoiceGroups } from './creatorChoiceGroups'

export interface CreatorOriginChoiceProps {
  originDraftStore?: ReturnType<typeof createCharacterEditingDraft>
}

type OriginChoiceDetailsContent = {
  description: ReactNode
  abilityChoices?: ReactNode
} & ({ kind: 'Class'; entity?: Class5e } | { kind: 'Background'; entity?: Background5e })
type OriginChoiceDetailsProps = OriginChoiceDetailsContent & CreatorOriginChoiceProps

export function CreatorOriginChoiceDetails(props: OriginChoiceDetailsProps) {
  const { originDraftStore, ...details } = props
  if (!originDraftStore) return <CreatorChoiceDetails {...details} />
  return (
    <CharacterEditingContext.Provider value={originDraftStore}>
      <OriginChoiceDetails {...details} />
    </CharacterEditingContext.Provider>
  )
}

function OriginChoiceDetails({ abilityChoices, ...details }: OriginChoiceDetailsContent) {
  const character = useEditingCharacter()
  const scope = details.kind === 'Class' ? 'class' : 'background'
  const itemLookup = useItemLookup()
  const equipmentPolicy = useStartingEquipmentPolicy(scope, details.entity)
  const declaredEquipment = details.entity?.startingEquipment
  const equipmentOffers = useMemo(() => {
    const resolve =
      scope === 'class' ? resolveClassEquipmentBlocks : resolveBackgroundEquipmentBlocks
    return resolve(declaredEquipment, itemLookup, {}, equipmentPolicy)
  }, [scope, declaredEquipment, itemLookup, equipmentPolicy])
  const calculation = useCharacterCalculationContext(character)
  const rules = useFilteredGameData()
  const retainedToolPools = useRetainedToolProficiencyPools()
  const [features, setFeatures] = useState(false)
  const [equipment, setEquipment] = useState(false)
  if (!character || !calculation) return <CreatorChoiceDetails {...details} />
  const groups = getCreatorChoiceGroups(character, rules, scope, {
    lookups: calculation.lookups.primary,
    effectiveAbilityScores: calculation.abilityScores.total,
    effective: calculation.effectiveCharacter,
    authority: useGameDataStore.getState().gameData ?? undefined,
    retainedToolPools,
  })
  const initialClass = scope === 'class' ? character.classProgression[0] : undefined
  return (
    <CreatorChoiceDetails
      {...details}
      layoutKey={
        initialClass && JSON.stringify([initialClass.subclass, initialClass.subclassSource])
      }
      description={
        <>
          {details.description}
          <StartingEquipmentOffers equipmentBlocks={equipmentOffers} />
        </>
      }
      hasChoices={
        !!(
          abilityChoices ||
          groups.choices.length ||
          groups.fixedFeatOwners.length ||
          features ||
          equipment
        )
      }
      choices={
        <div className="min-w-0">
          {abilityChoices}
          <CreatorChoices scope={scope} groups={groups} hideSpellTagRemoval />
          {details.kind === 'Class' && (
            <CreatorClassChoices
              character={character}
              context={calculation}
              classes={rules.classes}
              onAvailabilityChange={setFeatures}
            />
          )}
          <CreatorStartingEquipment
            character={character}
            rules={details.kind === 'Class' ? details.entity : undefined}
            background={details.kind === 'Background' ? details.entity : undefined}
            onAvailabilityChange={setEquipment}
          />
        </div>
      }
    />
  )
}
