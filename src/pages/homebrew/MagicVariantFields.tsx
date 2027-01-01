import { useMemo, useState } from 'react'
import { GameContent } from '@/components/editor/GameContent'
import {
  GenericRulesPreviewContent,
  rulesPreviewProseClass,
} from '@/components/editor/GenericRulesPreviewContent'
import { rulesPreviewCardClass } from '@/components/editor/RulesPreviewShell'
import { Button } from '@/components/ui/button'
import { useRawRecursiveLookup } from '@/hooks/data/useRecursiveLookup'
import { getHomebrewVariantBases } from '@/lib/5etools/fixedBonusEquipment'
import { getHomebrewVariantDraftBases } from '@/lib/5etools/homebrewPack'
import { asObject } from '@/lib/5etools/parsers/shared'
import { readVariantPrintings } from '@/lib/homebrew/formProjection'
import type { GameData } from '@/types/5etools'
import {
  ChoiceField,
  FieldGroup,
  JsonFieldNotice,
  num,
  RulesText,
  str,
  TextField,
} from './EditorFields'

type Row = Record<string, unknown>
type Printing = { name: string; source: string }
const key = ({ name, source }: Printing) => `${name}|${source}`
const label = ({ name, source }: Printing) => `${name} (${source})`
const rarities = ['common', 'uncommon', 'rare', 'very rare', 'legendary', 'artifact']
const templateFields = [
  'source',
  'namePrefix',
  'nameSuffix',
  'rarity',
  'reqAttune',
  'bonusAc',
  'bonusWeapon',
  'charges',
  'recharge',
  'rechargeAmount',
  'entries',
]
const templateMetadata = [
  'page',
  'srd',
  'srd52',
  'basicRules',
  'basicRules2024',
  'tier',
  'reprintedAs',
]
const printings = (value: unknown): Printing[] =>
  Array.isArray(value)
    ? value.flatMap((input) => {
        const { name, source } = asObject(input)
        return typeof name === 'string' && typeof source === 'string' ? [{ name, source }] : []
      })
    : []

function getStarters(catalog: GameData, bases: Set<string>, edition: '2014' | '2024') {
  const authored = (catalog.magicVariants ?? []).map(asObject)
  return authored.flatMap((template) => {
    const inherits = asObject(template.inherits)
    const { name } = template
    const source = str(template.source ?? inherits.source)
    if (
      typeof name !== 'string' ||
      source !== (edition === '2024' ? 'XDMG' : 'DMG') ||
      !Array.isArray(inherits.entries) ||
      !Object.keys(inherits).every(
        (field) => templateFields.includes(field) || templateMetadata.includes(field),
      )
    )
      return []
    const eligible = new Map<string, Printing>()
    for (const item of catalog.items) {
      const variant = item.magicVariantGenerated
      if (
        variant?.template.name === name &&
        variant.template.source === source &&
        bases.has(key(variant.base))
      )
        eligible.set(key(variant.base), variant.base)
    }
    if (!eligible.size || eligible.size > 64) return []
    return [
      {
        name,
        source,
        requires: [...eligible.values()],
        inherits: Object.fromEntries(
          Object.entries(inherits).filter(([field]) => templateFields.includes(field)),
        ),
      },
    ]
  })
}

export function MagicVariantFields({
  row,
  patch,
  catalog,
  draftItems,
  edition,
  locked,
}: {
  row: Row
  patch: (row: Row) => void
  catalog?: GameData
  draftItems: readonly unknown[]
  edition: '2014' | '2024'
  locked: boolean
}) {
  const [templateKey, setTemplateKey] = useState('')
  const [baseKey, setBaseKey] = useState('')
  const requiredProjection = readVariantPrintings(row.requires)
  const requires = requiredProjection ?? []
  const inherits = asObject(row.inherits)
  const ownerSource = str(row.source ?? inherits.source)
  const onInherits = (change: Row) =>
    patch({
      inherits: {
        rarity: 'uncommon',
        ...inherits,
        ...change,
        source: row.source ?? inherits.source,
      },
    })
  const bases = useMemo(
    () =>
      [
        ...(catalog
          ? getHomebrewVariantBases(catalog)
              .map(({ item }) => item)
              .filter(({ source }) => edition === '2024' || source !== 'XPHB')
          : []),
        ...getHomebrewVariantDraftBases(draftItems, ownerSource),
      ].sort((a, b) => label(a).localeCompare(label(b))),
    [catalog, edition, draftItems, ownerSource],
  )
  const starters = useMemo(
    () => (catalog && !locked ? getStarters(catalog, new Set(bases.map(key)), edition) : []),
    [catalog, bases, edition, locked],
  )
  const template = starters.find((entry) => key(entry) === templateKey)
  const base = bases.find((entry) => key(entry) === baseKey)
  return (
    <div className="space-y-4">
      <TextField
        label="Variant name"
        value={str(row.name)}
        disabled={locked}
        onChange={(name) => {
          patch({
            name,
            inherits: { rarity: 'uncommon', ...inherits, source: row.source ?? inherits.source },
          })
        }}
      />
      {!locked && starters.length > 0 && (
        <FieldGroup label="Start from an existing recipe">
          <ChoiceField
            label="Variant template"
            value={templateKey}
            options={[
              ['', 'Select a variant template'],
              ...starters.map((entry) => [key(entry), label(entry)] as const),
            ]}
            onChange={setTemplateKey}
          />
          <Button
            type="button"
            variant="outline"
            disabled={!template}
            onClick={() => {
              if (template)
                patch({
                  name: template.name,
                  requires: template.requires,
                  inherits: { ...template.inherits, source: row.source ?? inherits.source },
                })
            }}
          >
            Use variant template
          </Button>
        </FieldGroup>
      )}
      <FieldGroup label="Eligible base equipment">
        {!requiredProjection && <JsonFieldNotice label="Base equipment requirements" />}
        <fieldset disabled={!requiredProjection} className="min-w-0 space-y-3">
          {!locked && (
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-44 flex-1">
                <ChoiceField
                  label="Base item printing"
                  value={baseKey}
                  options={[
                    ['', 'Select base equipment'],
                    ...bases
                      .filter((item) => !requires.some((base) => key(base) === key(item)))
                      .map((item) => [key(item), label(item)] as const),
                  ]}
                  onChange={setBaseKey}
                />
              </div>
              <Button
                type="button"
                variant="outline"
                disabled={!base || requires.length >= 64}
                onClick={() => {
                  if (
                    !requiredProjection ||
                    !base ||
                    requires.some((entry) => key(entry) === key(base))
                  )
                    return
                  patch({ requires: [...requires, { name: base.name, source: base.source }] })
                  setBaseKey('')
                }}
              >
                Add base item
              </Button>
            </div>
          )}
          <ul className="space-y-1">
            {requires.map((item, index) => (
              <li key={key(item)} className="flex items-center justify-between gap-2">
                <span>{label(item)}</span>
                {!locked && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`Remove ${label(item)}`}
                    onClick={() =>
                      requiredProjection &&
                      patch({ requires: requires.filter((_, position) => position !== index) })
                    }
                  >
                    Remove
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </fieldset>
      </FieldGroup>
      {!locked && (
        <FieldGroup label="Generated item properties">
          <div className="grid gap-3">
            <TextField
              label="Name prefix"
              value={str(inherits.namePrefix)}
              maxLength={64}
              onChange={(namePrefix) => onInherits({ namePrefix: namePrefix || undefined })}
            />
            <TextField
              label="Name suffix"
              value={str(inherits.nameSuffix)}
              maxLength={64}
              onChange={(nameSuffix) => onInherits({ nameSuffix: nameSuffix || undefined })}
            />
            <ChoiceField
              label="Rarity"
              options={rarities}
              value={str(inherits.rarity) || 'uncommon'}
              onChange={(rarity) => onInherits({ rarity })}
            />
            <TextField
              label="Weapon attack and damage bonus"
              value={str(inherits.bonusWeapon) || num(inherits.bonusWeapon)}
              numeric
              min={-10}
              max={10}
              onChange={(value) => onInherits({ bonusWeapon: value ? Number(value) : undefined })}
            />
            <TextField
              label="Armor Class bonus"
              value={str(inherits.bonusAc) || num(inherits.bonusAc)}
              numeric
              min={-10}
              max={10}
              onChange={(value) => onInherits({ bonusAc: value ? Number(value) : undefined })}
            />
          </div>
          <label className="flex min-h-8 items-center gap-2">
            <input
              type="checkbox"
              checked={inherits.reqAttune === true}
              onChange={(event) => onInherits({ reqAttune: event.target.checked })}
            />
            Requires attunement
          </label>
        </FieldGroup>
      )}
      <FieldGroup label="Description">
        <RulesText row={inherits} patch={onInherits} edition={edition} />
      </FieldGroup>
    </div>
  )
}

export function DraftMagicVariantPreview({ row }: { row: Row }) {
  const lookup = useRawRecursiveLookup()
  const inherits = asObject(row.inherits)
  const requires = printings(row.requires)
  return (
    <article className={rulesPreviewCardClass}>
      <GenericRulesPreviewContent
        title={str(row.name) || 'Untitled magic variant'}
        subtitle={`${requires.length} eligible base ${requires.length === 1 ? 'printing' : 'printings'}`}
        scrollable={false}
      >
        <GameContent
          entry={inherits.entries}
          recursiveLookup={lookup}
          className={rulesPreviewProseClass}
        />
        {requires.length > 0 && (
          <ul className="space-y-1">
            {requires.map((item) => (
              <li key={key(item)}>
                {`${str(inherits.namePrefix)}${item.name}${str(inherits.nameSuffix)}`.trim()} · base{' '}
                {item.source}
              </li>
            ))}
          </ul>
        )}
      </GenericRulesPreviewContent>
    </article>
  )
}
