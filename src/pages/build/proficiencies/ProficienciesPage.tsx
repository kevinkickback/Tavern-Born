import { Certificate } from '@phosphor-icons/react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { SourcesAccordion } from '@/components/provenance/SourcesAccordion'
import { Button } from '@/components/ui/button'
import { type CompactPane, SplitPane } from '@/components/ui/SplitPane'
import { ScrollArea } from '@/components/ui/scroll-area'
import { WorkspaceBody, WorkspacePage, WorkspacePaneHeader } from '@/components/workspace'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useFeatProvenanceMutations } from '@/hooks/character/useFeatProvenanceMutations'
import { useLanguageChoiceMutations } from '@/hooks/character/useLanguageChoiceMutations'
import { useProvenanceLedger } from '@/hooks/character/useProvenanceLedger'
import { useSavingThrows } from '@/hooks/character/useSavingThrows'
import { useSkills } from '@/hooks/character/useSkills'
import { useAvailableProficiencies } from '@/hooks/data/useAvailableProficiencies'
import { useFilteredGameData } from '@/hooks/data/useFilteredGameData'
import { useRouteFocusTarget } from '@/hooks/ui/useRouteFocusTarget'
import { getProficiencyCheckNoteRows } from '@/lib/calculations/proficiencyCheckNotes'
import {
  getCurrentWeaponProficiencies,
  isProficientWithWeapon,
} from '@/lib/calculations/weaponProficiency'
import { PROFICIENCY_REFERENCE_PATH } from '@/lib/character/buildChoices'
import { hasCurrentCharacterSourceContext } from '@/lib/character/characterSourceContext'
import { buildClassChoiceFeatureCatalogs } from '@/lib/character/classChoiceOptions'
import { resolveConcreteToolChoiceCommand } from '@/lib/character/commands/featCommands'
import { applySkillExpertiseActionCommand } from '@/lib/character/commands/skillExpertiseCommands'
import {
  applySkillProficiencyActionCommand,
  removeSavedSkillProficiencyCommand,
} from '@/lib/character/commands/skillProficiencyCommands'
import { getFixedLanguageDetails } from '@/lib/character/fixedProficiencyOwnership'
import { getLanguageChoiceOptions } from '@/lib/character/languageChoices'
import { getSkillExpertiseChoices } from '@/lib/character/skillExpertiseChoices'
import { getSkillProficiencyChoices } from '@/lib/character/skillProficiencyChoices'
import {
  classChoiceReadinessId,
  findFocusedProvenanceChoice,
  getReadinessFocus,
} from '@/lib/navigation/readinessFocus'
import { normalizeKey } from '@/lib/provenance/normalization'
import { cn } from '@/lib/utils'
import { NoCharCard } from '@/pages/_shared'
import { BuildProficienciesDetailsPanel } from '@/pages/build/proficiencies/components/DetailsPanel'
import {
  BuildProficienciesCategorySwitcher,
  BuildProficienciesTabsPanel,
  type ProficiencyTabValue,
} from '@/pages/build/proficiencies/components/TabsPanel'
import {
  buildChoiceCounts,
  buildOptionalToolNamesFromChoices,
  buildSkillDescriptions,
  buildToolChoiceSlots,
  buildToolSubtypeOptionsByKind,
  buildVisibleToolCandidates,
  getSelectedToolNames,
  hasProfInArray,
} from '@/pages/build/proficiencies/model/data'
import type { ProfFocus } from '@/pages/build/proficiencies/model/types'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'

export function BuildProficienciesPage() {
  const [searchParams] = useSearchParams()
  const savedCharacter = useCharacterStore((state) => state.activeCharacter)
  const calculation = useCharacterCalculationContext(savedCharacter)
  const character = calculation?.character ?? savedCharacter
  const data = useFilteredGameData()
  const sourceData = useGameDataStore((state) => state.gameData)
  const { skills: skillDefs, items, itemsBase, languages } = data
  const { skills } = useSkills()
  const { savingThrows } = useSavingThrows()
  const { ledger, getSourcesRowsBySection } = useProvenanceLedger()
  const { resolveChoiceSelection } = useFeatProvenanceMutations()
  const confirmLanguage = useLanguageChoiceMutations()
  const availableProficiencies = useAvailableProficiencies()
  const expertiseAuthority = useMemo(
    () => ({
      classes: data.classes,
      feats: data.feats,
      catalogs: buildClassChoiceFeatureCatalogs(data),
    }),
    [data],
  )
  const expertise = useMemo(
    () => (savedCharacter ? getSkillExpertiseChoices(savedCharacter, expertiseAuthority) : null),
    [savedCharacter, expertiseAuthority],
  )
  const classSkills = useMemo(
    () =>
      savedCharacter
        ? getSkillProficiencyChoices(savedCharacter, expertiseAuthority, ledger)
        : null,
    [savedCharacter, expertiseAuthority, ledger],
  )
  const handleProficiencyAction = useCallback(
    (skill: string, actionId: string) => {
      const current = useCharacterStore.getState().activeCharacter
      if (!current || current.id !== savedCharacter?.id) return
      const currentAuthority = hasCurrentCharacterSourceContext(
        current,
        savedCharacter,
        useGameDataStore.getState().gameData,
        sourceData,
      )
      const result = currentAuthority
        ? applySkillProficiencyActionCommand(
            current,
            current.provenance,
            skill,
            actionId,
            expertiseAuthority,
          )
        : removeSavedSkillProficiencyCommand(current, current.provenance, skill, actionId)
      if (
        !Object.keys(result.characterPatch).length &&
        result.provenanceUpdate === current.provenance
      )
        return
      useCharacterStore.getState().updateCharacter(current.id, {
        ...result.characterPatch,
        provenance: result.provenanceUpdate,
      })
    },
    [savedCharacter, sourceData, expertiseAuthority],
  )
  const handleExpertiseAction = useCallback(
    (skill: string, actionId: string) => {
      const current = useCharacterStore.getState().activeCharacter
      if (!current) return
      const result = applySkillExpertiseActionCommand(current, skill, actionId, expertiseAuthority)
      if (
        !Object.keys(result.characterPatch).length &&
        result.provenanceUpdate === current.provenance
      )
        return
      useCharacterStore.getState().updateCharacter(current.id, {
        ...result.characterPatch,
        provenance: result.provenanceUpdate,
      })
    },
    [expertiseAuthority],
  )

  const [leftCollapsed, setLeftCollapsed] = useState(false)
  const [detailCollapsed, setDetailCollapsed] = useState(false)
  const [compactPane, setCompactPane] = useState<CompactPane>('left')
  const [focused, setFocused] = useState<ProfFocus | null>(null)
  const [activeTab, setActiveTab] = useState<ProficiencyTabValue>('skills')
  const readinessFocus = getReadinessFocus(searchParams)
  const focusedChoice = findFocusedProvenanceChoice(readinessFocus, ledger.choices)
  const focusedClassSkill = classSkills?.classOwners.find(
    (owner) => readinessFocus === classChoiceReadinessId(owner.id),
  )
  const focusProficiencyChoice =
    (!!focusedClassSkill ||
      focusedChoice?.domain === 'skills' ||
      focusedChoice?.domain === 'languages' ||
      focusedChoice?.domain === 'tools' ||
      focusedChoice?.domain === 'armor' ||
      focusedChoice?.domain === 'weapons') ??
    false
  const focusedChoiceTarget =
    focusProficiencyChoice && (focusedChoice || focusedClassSkill)
      ? `${readinessFocus ?? ''}\0${focusedClassSkill ? 'skills' : focusedChoice!.domain}`
      : null
  const { ref: choicePanelRef, highlighted: choicePanelHighlighted } =
    useRouteFocusTarget<HTMLDivElement>(focusProficiencyChoice)

  useEffect(() => {
    if (!focusedChoiceTarget) return
    setActiveTab(focusedChoiceTarget.split('\0')[1] as ProficiencyTabValue)
  }, [focusedChoiceTarget])

  const { itemsByName, weaponInfoMap } = useMemo(() => {
    const byName = new Map<string, (typeof itemsBase)[0]>()
    const weaponInfo = new Map<string, { category?: string; ranged?: boolean }>()
    for (const item of [...itemsBase, ...items]) {
      if (!item.name) continue
      const normalizedName = item.name.toLowerCase()
      byName.set(normalizedName, item)
      const category = item.weaponCategory
      const typeCode = item.type?.split('|')[0]
      const ranged = typeCode === 'R' ? true : typeCode === 'M' ? false : undefined
      if (category || ranged !== undefined) {
        weaponInfo.set(normalizedName, { category, ranged })
      }
    }
    return { itemsByName: byName, weaponInfoMap: weaponInfo }
  }, [itemsBase, items])

  const weaponProficiencies = useMemo(() => {
    if (!character) return []
    const grants = getCurrentWeaponProficiencies(character, data.classes)
    const candidates = new Set(availableProficiencies.weapons.map(normalizeKey))
    const covered = new Map<string, boolean>()
    // Weapon choices store names. Treat a name as covered only if all its enabled printings agree.
    for (const item of [...itemsBase, ...items]) {
      const name = normalizeKey(item.name)
      if (candidates.has(name) && covered.get(name) !== false)
        covered.set(name, !item.sourceIdentityConflict && isProficientWithWeapon(grants, item))
    }
    return [
      ...character.proficiencies.weapons,
      ...[...covered].flatMap(([name, proficient]) => (proficient ? [name] : [])),
    ]
  }, [character, data.classes, availableProficiencies.weapons, itemsBase, items])

  const languagesByName = useMemo(() => {
    const map = new Map<string, (typeof languages)[0]>()
    for (const lang of languages) {
      if (lang.name) map.set(lang.name.toLowerCase(), lang)
    }
    return map
  }, [languages])

  const handleFocusChange = useCallback(
    (focus: ProfFocus) => {
      if (focus.type === 'item' && focus.category.toLowerCase() !== 'languages') {
        const itemData = itemsByName.get(focus.name.toLowerCase()) ?? null
        setFocused({ ...focus, itemData })
      } else {
        setFocused(focus)
      }
    },
    [itemsByName],
  )

  const activeFocused = useMemo(() => {
    if (!focused) return null
    if (focused.type === 'skill') {
      const skill = skills.find((s) => s.name === focused.name)
      if (!skill) return focused
      return {
        ...focused,
        proficient: skill.proficient,
        expertise: skill.expertise,
        modifierString: skill.modifierString,
      }
    }
    if (focused.type === 'save') {
      const save = savingThrows.find((s) => s.ability === focused.ability)
      if (!save) return focused
      return { ...focused, proficient: save.proficient, modifierString: save.modifierString }
    }
    if (focused.type === 'item' && character) {
      const { category, name } = focused
      const norm = normalizeKey(name)
      const ledgerGrants = ledger.proficiencies[category as keyof typeof ledger.proficiencies]
      const hasGrant = ((ledgerGrants as Record<string, unknown[]>)[norm] ?? []).length > 0
      const isProficient =
        hasProfInArray(
          category === 'weapons'
            ? weaponProficiencies
            : (character.proficiencies[
                category as keyof typeof character.proficiencies
              ] as string[]),
          name,
        ) || hasGrant
      const expertise =
        category === 'tools' &&
        character.proficiencies.expertise.some((value) => normalizeKey(value) === norm)
      const languageData =
        category === 'languages'
          ? getFixedLanguageDetails(languages, norm, ledger.proficiencies.languages[norm] ?? [])
          : undefined
      return {
        ...focused,
        isProficient,
        expertise,
        ...(category === 'languages' && {
          languageData:
            languageData === undefined
              ? (languagesByName.get(name.toLowerCase()) ?? null)
              : languageData,
        }),
      }
    }
    return focused
  }, [
    focused,
    skills,
    savingThrows,
    character,
    ledger,
    languages,
    languagesByName,
    weaponProficiencies,
  ])

  const skillDescriptions = useMemo(() => buildSkillDescriptions(skillDefs), [skillDefs])

  const choiceCounts = useMemo(() => {
    const counts = buildChoiceCounts(ledger.choices)
    return { ...counts, skills: counts.skills + (classSkills?.remaining ?? 0) }
  }, [ledger.choices, classSkills?.remaining])
  const expertiseChoiceCount = expertise?.remaining ?? 0

  const toolSubtypeOptionsByKind = useMemo(
    () => buildToolSubtypeOptionsByKind({ itemsBase, items }),
    [items, itemsBase],
  )
  const retainedToolSubtypeOptionsByKind = useMemo(
    () =>
      buildToolSubtypeOptionsByKind({ items: sourceData?.items, itemsBase: sourceData?.itemsBase }),
    [sourceData],
  )
  const handleChoice: typeof resolveChoiceSelection = (domain, name, adding, choiceId) => {
    if (domain === 'languages') {
      const choice = ledger.choices.find(({ id }) => id === choiceId)
      if (!choice || choice.domain !== 'languages') return
      const selected = adding
        ? [...choice.selected, name]
        : choice.selected.filter((item) => normalizeKey(item) !== normalizeKey(name))
      confirmLanguage(choice, choice.selected, selected)
      return
    }
    if (
      domain === 'weapons' &&
      adding &&
      (useCharacterStore.getState().activeCharacter !== savedCharacter ||
        useGameDataStore.getState().gameData !== sourceData ||
        hasProfInArray(weaponProficiencies, name))
    )
      return
    if (domain !== 'tools') {
      resolveChoiceSelection(domain, name, adding, choiceId)
      return
    }
    const requested = ledger.choices.find(
      (choice) => choice.id === choiceId && choice.domain === 'tools',
    )
    const state = useCharacterStore.getState()
    const current = state.activeCharacter
    if (!requested || !current || current.id !== savedCharacter?.id) return
    const hasCurrentCatalog = hasCurrentCharacterSourceContext(
      current,
      savedCharacter,
      useGameDataStore.getState().gameData,
      sourceData,
    )
    const result = resolveConcreteToolChoiceCommand(
      current,
      requested,
      name,
      adding,
      hasCurrentCatalog ? toolSubtypeOptionsByKind : undefined,
      hasCurrentCatalog ? expertiseAuthority.catalogs : undefined,
      retainedToolSubtypeOptionsByKind,
    )
    if (
      result.provenanceUpdate === current.provenance &&
      !Object.keys(result.characterPatch).length
    )
      return
    state.updateCharacter(current.id, {
      ...result.characterPatch,
      provenance: result.provenanceUpdate,
    })
  }

  const languageTypes = useMemo(() => {
    const map = new Map<string, string>()
    for (const lang of languages) {
      if (lang.name && lang.type) map.set(lang.name.toLowerCase(), lang.type)
    }
    return map
  }, [languages])

  const languageChoiceOptions = useMemo(() => {
    const options = new Map<string, string[]>()
    if (savedCharacter)
      for (const choice of savedCharacter.provenance.choices) {
        if (choice.domain !== 'languages') continue
        options.set(
          choice.id,
          getLanguageChoiceOptions(
            savedCharacter,
            choice,
            data,
            character?.proficiencies.languages,
          ),
        )
      }
    return options
  }, [savedCharacter, character, data])
  const availableLanguages = useMemo(() => {
    const names = new Map(
      availableProficiencies.languages.map((name) => [normalizeKey(name), name]),
    )
    for (const choice of ledger.choices) {
      if (choice.domain !== 'languages') continue
      for (const name of [...choice.selected, ...(languageChoiceOptions.get(choice.id) ?? [])])
        if (!names.has(normalizeKey(name))) names.set(normalizeKey(name), name)
    }
    return [...names.values()].sort((a, b) => a.localeCompare(b))
  }, [availableProficiencies.languages, languageChoiceOptions, ledger.choices])

  const toolTypeMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const pools of [retainedToolSubtypeOptionsByKind, toolSubtypeOptionsByKind]) {
      for (const toolName of pools.tool) map.set(normalizeKey(toolName), 'tool')
      for (const [kind, toolNames] of Object.entries(pools)) {
        if (kind === 'tool') continue
        for (const toolName of toolNames) map.set(normalizeKey(toolName), kind)
      }
    }
    return map
  }, [retainedToolSubtypeOptionsByKind, toolSubtypeOptionsByKind])

  const toolChoiceSlots = useMemo(
    () =>
      buildToolChoiceSlots({
        choices: ledger.choices,
        selection: character,
        selectedTools: character?.proficiencies.tools ?? [],
        toolSubtypeOptionsByKind,
        retainedToolSubtypeOptionsByKind,
      }),
    [character, ledger.choices, toolSubtypeOptionsByKind, retainedToolSubtypeOptionsByKind],
  )

  const optionalToolNames = useMemo(
    () => buildOptionalToolNamesFromChoices(ledger.choices, toolSubtypeOptionsByKind),
    [ledger.choices, toolSubtypeOptionsByKind],
  )

  const availableTools = useMemo(
    () => availableProficiencies.tools.filter((t): t is string => typeof t === 'string'),
    [availableProficiencies.tools],
  )

  const selectedToolNames = useMemo(() => getSelectedToolNames(ledger.choices), [ledger.choices])

  const visibleToolCandidates = useMemo(
    () =>
      buildVisibleToolCandidates({
        availableTools,
        optionalToolNames,
        currentTools: character?.proficiencies.tools ?? [],
        selectedToolNames,
      }),
    [availableTools, optionalToolNames, character?.proficiencies.tools, selectedToolNames],
  )

  if (!character) {
    return <NoCharCard icon={<Certificate weight="duotone" />} noun="view proficiencies" />
  }

  return (
    <WorkspacePage className="p-3">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold">Manage Proficiencies</h1>
        <Button asChild size="sm" variant="ghost">
          <Link to={PROFICIENCY_REFERENCE_PATH}>Back to Proficiencies &amp; Languages</Link>
        </Button>
      </div>
      <WorkspaceBody className="flex overflow-hidden">
        <SplitPane
          className="h-full overflow-visible"
          leftCollapsed={leftCollapsed}
          rightCollapsed={detailCollapsed}
          onLeftCollapsedChange={setLeftCollapsed}
          onRightCollapsedChange={setDetailCollapsed}
          compactPane={compactPane}
          onCompactPaneChange={setCompactPane}
          compactLeftLabel="Proficiencies"
          compactRightLabel="Proficiency details"
          rightFixedWidth="var(--workspace-master-width)"
          left={
            <>
              <WorkspacePaneHeader
                ariaLabel="Proficiency category"
                className={detailCollapsed ? 'pr-20' : undefined}
              >
                <BuildProficienciesCategorySwitcher
                  activeTab={activeTab}
                  choiceCounts={choiceCounts}
                  expertiseChoiceCount={expertiseChoiceCount}
                  onActiveTabChange={setActiveTab}
                />
              </WorkspacePaneHeader>
              <ScrollArea className="flex-1 overflow-hidden">
                <div
                  ref={choicePanelRef}
                  className={cn(
                    'mx-auto w-full max-w-5xl rounded-lg p-4',
                    choicePanelHighlighted && 'animate-route-focus',
                  )}
                >
                  <BuildProficienciesTabsPanel
                    skills={skills}
                    savingThrows={savingThrows}
                    availableArmor={availableProficiencies.armor.filter(
                      (armorKey): armorKey is string => typeof armorKey === 'string',
                    )}
                    availableWeapons={availableProficiencies.weapons.filter(
                      (weaponKey): weaponKey is string => typeof weaponKey === 'string',
                    )}
                    availableLanguages={availableLanguages}
                    languageChoiceOptions={languageChoiceOptions}
                    currentProficiencies={{
                      armor: character.proficiencies.armor,
                      weapons: weaponProficiencies,
                      tools: character.proficiencies.tools,
                      expertise: character.proficiencies.expertise,
                      languages: character.proficiencies.languages,
                    }}
                    ledger={ledger}
                    activeTab={activeTab}
                    onActiveTabChange={setActiveTab}
                    toolChoiceSlots={toolChoiceSlots}
                    raceSelection={character}
                    visibleToolCandidates={visibleToolCandidates}
                    languageTypes={languageTypes}
                    toolTypeMap={toolTypeMap}
                    weaponInfoMap={weaponInfoMap}
                    onFocusChange={handleFocusChange}
                    onExpandDetails={(preview) => {
                      if (detailCollapsed) setDetailCollapsed(false)
                      if (!preview) setCompactPane('right')
                    }}
                    onResolveChoiceSelection={handleChoice}
                    expertiseActions={expertise?.actions ?? {}}
                    onExpertiseAction={handleExpertiseAction}
                    proficiencyActions={classSkills?.actions}
                    onProficiencyAction={handleProficiencyAction}
                    classSkillChoicesRemaining={classSkills?.remaining}
                  />
                </div>
              </ScrollArea>
              <div className="border-t border-border px-4 pb-4">
                <SourcesAccordion
                  sectionId="build-proficiencies"
                  title="Sources"
                  rows={[
                    ...getSourcesRowsBySection('build-proficiencies'),
                    ...(expertise?.rows ?? []),
                    ...(classSkills?.rows ?? []),
                    ...getProficiencyCheckNoteRows(
                      calculation?.effects.sourceDeclarations ?? [],
                      calculation?.effects.resolutionContext,
                    ).map((row) => ({
                      itemName: row.text,
                      category: 'Conditional proficiency',
                      attribution: 'Class',
                      sourceTypes: ['class' as const],
                      isPending: false,
                    })),
                  ]}
                />
              </div>
            </>
          }
          right={
            <BuildProficienciesDetailsPanel
              focused={activeFocused}
              skillDescriptions={skillDescriptions}
              weaponItemsBase={itemsBase}
            />
          }
        />
      </WorkspaceBody>
    </WorkspacePage>
  )
}
