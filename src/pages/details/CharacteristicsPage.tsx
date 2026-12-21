import {
  Brain,
  IdentificationCard,
  Scroll,
  Sparkle,
  Star,
  TextAa,
  Upload,
  Users,
} from '@phosphor-icons/react'
import { type ChangeEvent, useEffect, useId, useMemo, useRef, useState } from 'react'
import { IDENTITY_PLACEHOLDERS } from '@/components/character/identityPlaceholders'
import { RichTextArea } from '@/components/editor/RichTextArea'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { WorkspaceBody, WorkspacePage } from '@/components/workspace'
import { useFilteredGameData } from '@/hooks/data/useFilteredGameData'
import { useBackgroundLookup } from '@/hooks/data/useGameData'
import { getBackgroundCharacteristics } from '@/lib/5etools/backgroundCharacteristics'
import { ALIGNMENTS, LIFESTYLES } from '@/lib/5etools/constants'
import { resolveBackgroundReference } from '@/lib/5etools/entityResolvers'
import {
  CUSTOM_ORGANIZATION_KEY,
  getOrganizationKey,
  resolveOrganizationImageSrc,
} from '@/lib/character/organizationConstants'
import { readCharacterImage } from '@/lib/characterImageUpload'
import { runCharacterEdit } from '@/lib/pendingCharacterEdits'
import { cn } from '@/lib/utils'
import { useCharacterStore } from '@/store/characterStore'
import { toast } from '@/store/notificationToast'
import { MAX_CHARACTER_NAME_LENGTH } from '@/types/characterSchema'
import { NoCharCard } from '../_shared'
import {
  CharacteristicsIdentityTile,
  CharacteristicsField as Field,
} from './characteristics/CharacteristicsField'
import { CharacteristicsSectionHeader } from './characteristics/CharacteristicsSectionHeader'
import { CharacteristicsTabs } from './characteristics/CharacteristicsTabs'
import { type CharacteristicsSection, getCharacteristicsFields } from './characteristics/model'
import { OrganizationPreview } from './characteristics/OrganizationPreview'

const EMPTY_ORGANIZATIONS: [] = []
const IDENTITY_SELECT_CLASS =
  'w-full min-w-0 border-border-strong bg-surface-raised/55 dark:bg-surface-raised/55 data-[size=default]:h-[var(--control-height-md)]'

const XP_FORMAT = new Intl.NumberFormat('en-US')
const XP_EDIT_FORMAT = new Intl.NumberFormat('en-US', { useGrouping: false })

export function CharacteristicsPage() {
  const [activeSection, setActiveSection] = useState<CharacteristicsSection>('identity')
  const [editingXp, setEditingXp] = useState(false)
  const activeCharacter = useCharacterStore((state) => state.activeCharacter)
  const updateCharacter = useCharacterStore((state) => state.updateCharacter)
  const updateActiveCharacterDetails = useCharacterStore(
    (state) => state.updateActiveCharacterDetails,
  )
  const gameData = useFilteredGameData()
  const backgroundsByKey = useBackgroundLookup()
  const background = resolveBackgroundReference(
    { name: activeCharacter?.background, source: activeCharacter?.backgroundSource },
    { backgroundsByKey },
  )
  const personalitySuggestions = useMemo(
    () => getBackgroundCharacteristics(background),
    [background],
  )

  const editSession = useCharacterStore((state) => state.editSession)
  const [blankName, setBlankName] = useState<{
    session: symbol
    characterName: string
    value: string
  }>()
  const charName = activeCharacter?.name ?? ''
  const xp = activeCharacter?.experiencePoints ?? 0
  const {
    playerName,
    gender,
    faith,
    alignment,
    lifestyle,
    age,
    height,
    weight,
    eyes,
    hair,
    skin,
    personalityTraits,
    ideals,
    bonds,
    flaws,
    goals,
    fears,
    backstory,
    appearance,
    organizationSelectionKey,
    organizationCustomName,
    organizationCustomDescription,
    organizationCustomImage,
  } = getCharacteristicsFields(activeCharacter)
  const [failedOrganizationPreviewImagePath, setFailedOrganizationPreviewImagePath] = useState('')
  const customImageInputRef = useRef<HTMLInputElement>(null)
  const emblemRequest = useRef(0)
  const characterId = activeCharacter?.id

  const charNameId = useId()
  const playerNameId = useId()
  const genderId = useId()
  const deityId = useId()
  const deityListId = useId()
  const alignmentId = useId()
  const xpId = useId()
  const lifestyleId = useId()
  const ageId = useId()
  const heightId = useId()
  const weightId = useId()
  const eyesId = useId()
  const hairId = useId()
  const skinId = useId()
  const personalityTraitsId = useId()
  const idealsId = useId()
  const bondsId = useId()
  const flawsId = useId()
  const goalsId = useId()
  const fearsId = useId()
  const backstoryId = useId()
  const appearanceId = useId()
  const organizationSelectId = useId()
  const organizationCustomNameId = useId()
  const organizationCustomDescriptionId = useId()
  const characteristicsTabsId = useId()

  const organizationOptions = useMemo(() => {
    return (gameData.organizations ?? EMPTY_ORGANIZATIONS).map((organization) => ({
      key: getOrganizationKey(organization.name, organization.source),
      organization,
    }))
  }, [gameData.organizations])

  const selectedOrganization = useMemo(() => {
    return organizationOptions.find((option) => option.key === organizationSelectionKey)
      ?.organization
  }, [organizationOptions, organizationSelectionKey])

  const deityNames = useMemo(() => {
    if (!gameData.deities) return []
    const names = new Set<string>()
    for (const d of gameData.deities) {
      const name = (d as { name?: string }).name
      if (name) names.add(name)
    }
    return [...names].sort((a, b) => a.localeCompare(b))
  }, [gameData.deities])

  useEffect(() => {
    if (!characterId) return
    return () => {
      emblemRequest.current += 1
    }
  }, [characterId])

  const handleOrganizationSelect = (value: string) => {
    emblemRequest.current += 1

    if (value === CUSTOM_ORGANIZATION_KEY) {
      updateActiveCharacterDetails({
        organizationSelectionKey: value,
      })
      return
    }

    updateActiveCharacterDetails({
      organizationSelectionKey: value,
      organizationCustomName: '',
      organizationCustomDescription: '',
      organizationCustomImage: '',
    })
  }

  const handleOrganizationImageUpload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]
    if (!file) return
    event.currentTarget.value = ''
    runCharacterEdit(async () => {
      const request = ++emblemRequest.current
      const isCurrent = () => {
        const current = useCharacterStore.getState().activeCharacter
        return (
          request === emblemRequest.current &&
          current?.id === characterId &&
          current?.details.organizationSelectionKey === CUSTOM_ORGANIZATION_KEY
        )
      }
      try {
        const image = await readCharacterImage(file, 'emblem')
        if (isCurrent()) updateActiveCharacterDetails({ organizationCustomImage: image })
      } catch (error: unknown) {
        if (isCurrent())
          toast.error(error instanceof Error ? error.message : 'The emblem could not be read.', {
            history: { title: 'The emblem could not be read.' },
          })
      }
    })
  }

  const handleClearCustomImage = () => {
    emblemRequest.current += 1

    updateActiveCharacterDetails({ organizationCustomImage: '' })
    if (customImageInputRef.current) {
      customImageInputRef.current.value = ''
    }
  }

  const previewTitle =
    organizationSelectionKey === CUSTOM_ORGANIZATION_KEY
      ? organizationCustomName || 'Custom Organization'
      : selectedOrganization?.name || ''

  const previewDescription =
    organizationSelectionKey === CUSTOM_ORGANIZATION_KEY
      ? organizationCustomDescription || ''
      : selectedOrganization?.description || ''

  const previewImage = resolveOrganizationImageSrc(
    organizationSelectionKey === CUSTOM_ORGANIZATION_KEY
      ? organizationCustomImage || ''
      : selectedOrganization?.imagePath || '',
  )

  const showPreviewImage =
    Boolean(previewImage) && failedOrganizationPreviewImagePath !== previewImage

  if (!activeCharacter) {
    return <NoCharCard icon={<Sparkle weight="duotone" />} noun="edit characteristics" />
  }

  return (
    <WorkspacePage>
      <WorkspaceBody className="flex flex-col overflow-hidden">
        <CharacteristicsTabs
          activeSection={activeSection}
          idPrefix={characteristicsTabsId}
          onChange={setActiveSection}
        />

        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="@container mx-auto w-full max-w-7xl px-6 py-5">
            {/* Top input tiles */}
            <div
              className={cn(
                'mb-4 grid grid-cols-1 gap-3 @min-[32rem]:grid-cols-3',
                activeSection !== 'identity' && 'hidden',
              )}
            >
              <CharacteristicsIdentityTile id={charNameId} label="Character Name" icon={TextAa}>
                <Input
                  id={charNameId}
                  maxLength={MAX_CHARACTER_NAME_LENGTH}
                  value={
                    blankName?.session === editSession && blankName.characterName === charName
                      ? blankName.value
                      : charName
                  }
                  onChange={({ target: { value } }) => {
                    if (value.trim()) {
                      setBlankName(undefined)
                      updateCharacter(activeCharacter.id, { name: value })
                    } else {
                      setBlankName({ session: editSession, characterName: charName, value })
                    }
                  }}
                  placeholder="Character name"
                  className="h-8 border-border bg-workspace-detail px-2 text-sm font-semibold shadow-sm transition-colors hover:border-muted-foreground/60 focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20"
                />
              </CharacteristicsIdentityTile>

              <CharacteristicsIdentityTile id={playerNameId} label="Player Name" icon={TextAa}>
                <Input
                  id={playerNameId}
                  value={playerName}
                  onChange={(e) => updateActiveCharacterDetails({ playerName: e.target.value })}
                  placeholder="Player name"
                  className="h-8 border-border bg-workspace-detail px-2 text-sm font-semibold shadow-sm transition-colors hover:border-muted-foreground/60 focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20"
                />
              </CharacteristicsIdentityTile>

              <CharacteristicsIdentityTile id={xpId} label="Experience Points" icon={Star}>
                <Input
                  id={xpId}
                  inputMode="numeric"
                  value={xp ? (editingXp ? XP_EDIT_FORMAT : XP_FORMAT).format(xp) : ''}
                  onFocus={() => setEditingXp(true)}
                  onBlur={() => setEditingXp(false)}
                  onChange={({ target: { value } }) => {
                    const digits = value.replace(/[,\s]/g, '')
                    const experiencePoints = Number(digits)
                    if (/^\d*$/.test(digits) && Number.isInteger(experiencePoints))
                      updateCharacter(activeCharacter.id, { experiencePoints })
                  }}
                  placeholder="0"
                  className="h-8 border-border bg-workspace-detail px-2 text-sm font-semibold shadow-sm transition-colors hover:border-muted-foreground/60 focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20"
                />
              </CharacteristicsIdentityTile>
            </div>

            {/* Cards */}
            <div className="w-full">
              {/* ── Identity ── */}
              <section
                id={`${characteristicsTabsId}-panel-identity`}
                role="tabpanel"
                aria-labelledby={`${characteristicsTabsId}-tab-identity`}
                hidden={activeSection !== 'identity'}
                className={cn(
                  'w-full overflow-hidden rounded-md border border-border bg-workspace-pane',
                  activeSection !== 'identity' && 'hidden',
                )}
              >
                <CharacteristicsSectionHeader
                  icon={IdentificationCard}
                  iconClassName="text-indigo-600 dark:text-indigo-400"
                  title="Identity"
                />
                <div className="@container space-y-4 p-4">
                  <div className="grid grid-cols-2 gap-4 @min-[43rem]:grid-cols-5">
                    <Field id={genderId} label="Gender">
                      <Select
                        value={gender}
                        onValueChange={(value) => updateActiveCharacterDetails({ gender: value })}
                      >
                        <SelectTrigger id={genderId} className={IDENTITY_SELECT_CLASS}>
                          <SelectValue placeholder={IDENTITY_PLACEHOLDERS.gender} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="Male">Male</SelectItem>
                          <SelectItem value="Female">Female</SelectItem>
                          <SelectItem value="Non-binary">Non-binary</SelectItem>
                          <SelectItem value="Other">Other</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>

                    <Field id={alignmentId} label="Alignment">
                      <Select
                        value={alignment}
                        onValueChange={(value) =>
                          updateActiveCharacterDetails({ alignment: value })
                        }
                      >
                        <SelectTrigger id={alignmentId} className={IDENTITY_SELECT_CLASS}>
                          <SelectValue placeholder="Choose alignment" />
                        </SelectTrigger>
                        <SelectContent>
                          {ALIGNMENTS.map((align) => (
                            <SelectItem key={align} value={align.toLowerCase().replace(' ', '-')}>
                              {align}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>

                    <Field id={lifestyleId} label="Lifestyle">
                      <Select
                        value={lifestyle}
                        onValueChange={(value) =>
                          updateActiveCharacterDetails({ lifestyle: value })
                        }
                      >
                        <SelectTrigger id={lifestyleId} className={IDENTITY_SELECT_CLASS}>
                          <SelectValue placeholder="Choose lifestyle" />
                        </SelectTrigger>
                        <SelectContent>
                          {LIFESTYLES.map((ls) => (
                            <SelectItem key={ls} value={ls.toLowerCase()}>
                              {ls}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>

                    <Field id={deityId} label="Deity">
                      <Input
                        id={deityId}
                        list={deityListId}
                        value={faith}
                        onChange={(e) => updateActiveCharacterDetails({ faith: e.target.value })}
                        placeholder="Enter or select deity"
                      />
                      <datalist id={deityListId}>
                        {deityNames.map((name) => (
                          <option key={name} value={name} />
                        ))}
                      </datalist>
                    </Field>
                    <Field id={ageId} label="Age">
                      <Input
                        id={ageId}
                        type="number"
                        min={0}
                        value={age}
                        onChange={(e) => {
                          updateActiveCharacterDetails({
                            age: e.target.value ? Number.parseInt(e.target.value, 10) : undefined,
                          })
                        }}
                        placeholder={IDENTITY_PLACEHOLDERS.age}
                      />
                    </Field>
                    <Field id={heightId} label="Height">
                      <Input
                        id={heightId}
                        value={height}
                        onChange={(e) => updateActiveCharacterDetails({ height: e.target.value })}
                        placeholder={IDENTITY_PLACEHOLDERS.height}
                      />
                    </Field>
                    <Field id={weightId} label="Weight">
                      <Input
                        id={weightId}
                        value={weight}
                        onChange={(e) => updateActiveCharacterDetails({ weight: e.target.value })}
                        placeholder={IDENTITY_PLACEHOLDERS.weight}
                      />
                    </Field>
                    <Field id={eyesId} label="Eyes">
                      <Input
                        id={eyesId}
                        value={eyes}
                        onChange={(e) => updateActiveCharacterDetails({ eyes: e.target.value })}
                        placeholder={IDENTITY_PLACEHOLDERS.eyes}
                      />
                    </Field>
                    <Field id={hairId} label="Hair">
                      <Input
                        id={hairId}
                        value={hair}
                        onChange={(e) => updateActiveCharacterDetails({ hair: e.target.value })}
                        placeholder={IDENTITY_PLACEHOLDERS.hair}
                      />
                    </Field>
                    <Field id={skinId} label="Skin">
                      <Input
                        id={skinId}
                        value={skin}
                        onChange={(e) => updateActiveCharacterDetails({ skin: e.target.value })}
                        placeholder="Tan"
                      />
                    </Field>
                  </div>
                  <RichTextArea
                    id={appearanceId}
                    label="Appearance"
                    value={appearance}
                    onChange={(value) => updateActiveCharacterDetails({ appearance: value })}
                    placeholder="Add details not captured above — unique scars, tattoos, distinctive features, build, posture, or anything else that defines how your character looks."
                    rows={8}
                  />
                </div>
              </section>

              {/* ── Personality ── */}
              <section
                id={`${characteristicsTabsId}-panel-personality`}
                role="tabpanel"
                aria-labelledby={`${characteristicsTabsId}-tab-personality`}
                hidden={activeSection !== 'personality'}
                className={cn(
                  'w-full overflow-hidden rounded-md border border-border bg-workspace-pane',
                  activeSection !== 'personality' && 'hidden',
                )}
              >
                <CharacteristicsSectionHeader
                  icon={Brain}
                  iconClassName="text-violet-600 dark:text-violet-400"
                  title="Personality"
                />
                <div className="p-4 space-y-4">
                  <div className="grid md:grid-cols-2 gap-4">
                    {(
                      [
                        [
                          'personalityTraits',
                          personalityTraitsId,
                          'Personality Traits',
                          personalityTraits,
                          "Describe your character's personality traits.",
                        ],
                        [
                          'ideals',
                          idealsId,
                          'Ideals',
                          ideals,
                          'What does your character believe in?',
                        ],
                        [
                          'bonds',
                          bondsId,
                          'Bonds',
                          bonds,
                          'What ties bind your character to the world?',
                        ],
                        [
                          'flaws',
                          flawsId,
                          'Flaws',
                          flaws,
                          'What weaknesses does your character have?',
                        ],
                      ] as const
                    ).map(([field, id, label, value, placeholder]) => {
                      const suggestions = personalitySuggestions[field]
                      return (
                        <div key={field} className="min-w-0 space-y-2">
                          <RichTextArea
                            id={id}
                            label={label}
                            value={value}
                            onChange={(text) => updateActiveCharacterDetails({ [field]: text })}
                            placeholder={placeholder}
                            rows={5}
                          />
                          {suggestions?.length ? (
                            <Select
                              value=""
                              onValueChange={(suggestion) => {
                                if (!value.split('\n').includes(suggestion)) {
                                  updateActiveCharacterDetails({
                                    [field]: value ? `${value}\n${suggestion}` : suggestion,
                                  })
                                }
                              }}
                            >
                              <SelectTrigger
                                size="sm"
                                aria-label={`Add a background suggestion for ${label}`}
                              >
                                <SelectValue placeholder="Add a background suggestion" />
                              </SelectTrigger>
                              <SelectContent className="max-w-[min(28rem,var(--radix-select-content-available-width))]">
                                {suggestions.map((suggestion) => (
                                  <SelectItem
                                    key={suggestion}
                                    value={suggestion}
                                    className="whitespace-normal"
                                  >
                                    {suggestion}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          ) : null}
                        </div>
                      )
                    })}
                  </div>

                  <div className="grid md:grid-cols-2 gap-4 pt-2 border-t border-border/40">
                    <RichTextArea
                      id={goalsId}
                      label="Goals"
                      value={goals}
                      onChange={(value) => updateActiveCharacterDetails({ goals: value })}
                      placeholder="What does your character strive toward?"
                      rows={4}
                    />
                    <RichTextArea
                      id={fearsId}
                      label="Fears"
                      value={fears}
                      onChange={(value) => updateActiveCharacterDetails({ fears: value })}
                      placeholder="What does your character dread?"
                      rows={4}
                    />
                  </div>
                </div>
              </section>

              {/* ── Backstory ── */}
              <section
                id={`${characteristicsTabsId}-panel-story`}
                role="tabpanel"
                aria-labelledby={`${characteristicsTabsId}-tab-story`}
                hidden={activeSection !== 'story'}
                className={cn(
                  'w-full overflow-hidden rounded-md border border-border bg-workspace-pane',
                  activeSection !== 'story' && 'hidden',
                )}
              >
                <CharacteristicsSectionHeader
                  icon={Scroll}
                  iconClassName="text-amber-600 dark:text-amber-400"
                  title="Backstory"
                />
                <div className="p-4 space-y-4">
                  <RichTextArea
                    id={backstoryId}
                    ariaLabelledBy={characteristicsTabsId + '-tab-story'}
                    value={backstory}
                    onChange={(value) => updateActiveCharacterDetails({ backstory: value })}
                    placeholder="Your character's history, background, and how they came to be where they are."
                    rows={10}
                  />
                </div>
              </section>

              {/* ── Connections ── */}
              <section
                id={`${characteristicsTabsId}-panel-connections`}
                role="tabpanel"
                aria-labelledby={`${characteristicsTabsId}-tab-connections`}
                hidden={activeSection !== 'connections'}
                className={cn(
                  'w-full overflow-hidden rounded-md border border-border bg-workspace-pane',
                  activeSection !== 'connections' && 'hidden',
                )}
              >
                <CharacteristicsSectionHeader
                  icon={Users}
                  iconClassName="text-teal-400"
                  title="Connections"
                />
                <div className="p-4 space-y-4">
                  {/* Dropdown — always its own row */}
                  <Field id={organizationSelectId} label="Allies & Organizations">
                    <Select
                      value={organizationSelectionKey}
                      onValueChange={handleOrganizationSelect}
                    >
                      <SelectTrigger id={organizationSelectId}>
                        <SelectValue placeholder="Choose organization" />
                      </SelectTrigger>
                      <SelectContent>
                        {organizationOptions.map((option) => (
                          <SelectItem key={option.key} value={option.key}>
                            {option.organization.name}
                          </SelectItem>
                        ))}
                        <SelectItem value={CUSTOM_ORGANIZATION_KEY}>Custom</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>

                  {organizationSelectionKey === CUSTOM_ORGANIZATION_KEY && (
                    <div className="flex flex-wrap items-end gap-4">
                      <div className="flex-1 min-w-[160px]">
                        <Field id={organizationCustomNameId} label="Name">
                          <Input
                            id={organizationCustomNameId}
                            value={organizationCustomName}
                            onChange={(event) => {
                              const value = event.target.value
                              updateActiveCharacterDetails({ organizationCustomName: value })
                            }}
                            placeholder="Organization name"
                          />
                        </Field>
                      </div>

                      <div className="hidden sm:block self-stretch w-px bg-border/50 mx-2" />

                      <div className="shrink-0 space-y-1.5">
                        <Label className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                          Image
                        </Label>
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => customImageInputRef.current?.click()}
                          >
                            <Upload className="h-4 w-4 mr-1.5" />
                            Upload
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={handleClearCustomImage}
                            disabled={!organizationCustomImage}
                          >
                            Clear
                          </Button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Description — custom only, always its own row */}
                  {organizationSelectionKey === CUSTOM_ORGANIZATION_KEY && (
                    <div className="space-y-1.5">
                      <Label
                        htmlFor={organizationCustomDescriptionId}
                        className="text-xs font-medium text-muted-foreground uppercase tracking-wide"
                      >
                        Description
                      </Label>
                      <Textarea
                        id={organizationCustomDescriptionId}
                        value={organizationCustomDescription}
                        onChange={(event) => {
                          const value = event.target.value
                          updateActiveCharacterDetails({
                            organizationCustomDescription: value,
                          })
                        }}
                        placeholder="Describe the custom ally or organization."
                        rows={4}
                      />
                    </div>
                  )}

                  <OrganizationPreview
                    custom={organizationSelectionKey === CUSTOM_ORGANIZATION_KEY}
                    description={previewDescription}
                    hasSelection={Boolean(organizationSelectionKey)}
                    image={previewImage}
                    showImage={showPreviewImage}
                    title={previewTitle}
                    onImageError={() => setFailedOrganizationPreviewImagePath(previewImage)}
                  />
                </div>

                <input
                  ref={customImageInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleOrganizationImageUpload}
                  className="hidden"
                />
              </section>
            </div>
          </div>
        </div>
      </WorkspaceBody>
    </WorkspacePage>
  )
}
