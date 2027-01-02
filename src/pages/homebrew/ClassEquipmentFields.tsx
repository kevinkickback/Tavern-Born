import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { homebrewEquipmentChoiceTypes } from '@/lib/5etools/homebrewOrigins'
import { asObject } from '@/lib/5etools/parsers/shared'
import { formatEquipmentChoiceLabel } from '@/lib/5etools/startingEquipment'
import { isFormRecord, readStringList } from '@/lib/homebrew/formProjection'
import {
  ChoiceField,
  FieldGroup,
  JsonFieldNotice,
  LinesField,
  str,
  TextField,
} from './EditorFields'

type Row = Record<string, unknown>
function equipmentEntryKind(item: unknown) {
  if (typeof item === 'string') return 'item'
  const value = asObject(item)
  if (typeof value.value === 'number' || value.value === '') return 'money'
  if (typeof value.item === 'string') return 'item'
  if (
    typeof value.equipmentType === 'string' &&
    homebrewEquipmentChoiceTypes.some((type) => type === value.equipmentType) &&
    value.item === undefined &&
    value.value === undefined &&
    value.special === undefined
  )
    return 'generic'
  return undefined
}
export function ClassEquipmentFields({ row, patch }: { row: Row; patch: (row: Row) => void }) {
  const equipment = asObject(row.startingEquipment)
  const blocks = Array.isArray(equipment.defaultData) ? equipment.defaultData.map(asObject) : []
  const manual =
    row.startingEquipment !== undefined && !Object.keys(equipment).includes('defaultData')
  const descriptions = Array.isArray(equipment.default) ? equipment.default.map(str) : undefined
  const [selectedBlock, setSelectedBlock] = useState(0)
  const [selectedOption, setSelectedOption] = useState('')
  const [advanced, setAdvanced] = useState(false)
  const representable =
    (row.startingEquipment === undefined || isFormRecord(row.startingEquipment)) &&
    (equipment.defaultData === undefined ||
      (Array.isArray(equipment.defaultData) &&
        equipment.defaultData.every(
          (block) =>
            isFormRecord(block) &&
            Object.entries(block).every(
              ([key, values]) => /^[_a-z]$/iu.test(key) && Array.isArray(values),
            ),
        ))) &&
    (equipment.default === undefined || readStringList(equipment.default) !== undefined)
  if (!representable)
    return (
      <FieldGroup label="Starting equipment">
        <JsonFieldNotice label="Starting equipment" />
      </FieldGroup>
    )
  const blockIndex = Math.min(selectedBlock, Math.max(0, blocks.length - 1))
  const block = blocks[blockIndex] ?? {}
  const options = Object.keys(block)
  const option = selectedOption in block ? selectedOption : (options[0] ?? '_')
  const items = Array.isArray(block[option]) ? block[option] : []
  const simple =
    blocks.length <= 1 &&
    (options.length === 0 || (options.length === 1 && options[0] === '_')) &&
    items.every(
      (item) =>
        typeof item === 'string' ||
        (typeof asObject(item).value === 'number' && Object.keys(asObject(item)).length === 1),
    ) &&
    items.filter((item) => typeof asObject(item).value === 'number').length <= 1
  const save = (next: Row[], nextDescriptions = descriptions) => {
    const changed = {
      ...equipment,
      defaultData: next,
      ...(nextDescriptions !== undefined && { default: nextDescriptions }),
    }
    patch({
      ...row,
      startingEquipment: Object.values(changed).some((value) => value !== undefined)
        ? changed
        : undefined,
    })
  }
  const saveBlock = (next: Row) =>
    save(
      blocks.length ? blocks.map((value, index) => (index === blockIndex ? next : value)) : [next],
    )
  const saveItems = (next: unknown[]) =>
    !next.length && simple && !advanced ? save([]) : saveBlock({ ...block, [option]: next })
  const updateItem = (index: number, next: unknown) =>
    saveItems(items.map((item, position) => (position === index ? next : item)))
  const gear = items.filter((item): item is string => typeof item === 'string')
  const money = items.find((item) => typeof asObject(item).value === 'number')
  return (
    <FieldGroup label="Starting equipment">
      {items.some((item) => equipmentEntryKind(item) === undefined) && (
        <JsonFieldNotice label="Structured starting equipment" />
      )}
      <ChoiceField
        label="Equipment setup"
        value={manual ? 'manual' : 'packages'}
        options={[
          ['packages', 'Automatic packages'],
          ['manual', 'Manual setup'],
        ]}
        onChange={(mode) => {
          if (mode === 'manual') {
            const { defaultData: _packages, ...rules } = equipment
            patch({ ...row, startingEquipment: rules })
          } else {
            setAdvanced(false)
            patch({ ...row, startingEquipment: { ...equipment, defaultData: blocks } })
          }
        }}
      />
      {manual ? (
        <>
          <p className="text-sm text-muted-foreground">
            Describe the equipment to choose and add manually in Inventory.
          </p>
          <LinesField
            label="Starting equipment rules"
            hint="One rule or equipment instruction per line. These are added manually in Inventory."
            values={descriptions ?? []}
            onChange={(values) =>
              patch({ ...row, startingEquipment: { ...equipment, default: values } })
            }
          />
          <LinesField
            label="Additional equipment rules"
            hint="Keep any extra equipment instructions here."
            disabled={readStringList(equipment.entries) === undefined}
            values={readStringList(equipment.entries) ?? []}
            onChange={(values) =>
              patch({ ...row, startingEquipment: { ...equipment, entries: values } })
            }
          />
          <TextField
            label="Starting gold alternative"
            disabled={
              equipment.goldAlternative !== undefined &&
              typeof equipment.goldAlternative !== 'string'
            }
            value={str(equipment.goldAlternative)}
            maxLength={8192}
            onChange={(value) =>
              patch({
                ...row,
                startingEquipment: { ...equipment, goldAlternative: value || undefined },
              })
            }
          />
        </>
      ) : simple && !advanced ? (
        <>
          <LinesField
            label="Starting items"
            values={gear}
            hint="Enter one item per line with its exact source, such as Rope|PHB."
            onChange={(values) =>
              saveItems(typeof asObject(money).value === 'number' ? [...values, money] : values)
            }
          />
          <TextField
            label="Starting money (cp)"
            numeric
            min={0}
            max={1000000}
            value={String(asObject(money).value ?? '')}
            onChange={(value) =>
              saveItems(value === '' ? gear : [...gear, { value: Number(value) }])
            }
          />
          <Button type="button" size="sm" variant="outline" onClick={() => setAdvanced(true)}>
            Configure equipment packages
          </Button>
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Fixed equipment is always included, plus one lettered option in each block. Item
            printings, money and item choices use the normal starting-equipment workflow. Choices
            need matching eligibility filters in the block rules.
          </p>
          <div className="grid gap-3 @min-[24rem]:grid-cols-2">
            <ChoiceField
              label="Equipment block"
              value={String(blockIndex)}
              options={(blocks.length ? blocks : [{}]).map((_, index) => [
                String(index),
                `Block ${index + 1}`,
              ])}
              onChange={(value) => {
                setSelectedBlock(Number(value))
                setSelectedOption('')
              }}
            />
            <ChoiceField
              label="Equipment option"
              value={option}
              options={(options.length ? options : ['_']).map((key) => [
                key,
                key === '_' ? 'Fixed equipment' : `Option ${key.toUpperCase()}`,
              ])}
              onChange={setSelectedOption}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={blocks.length >= 16}
              onClick={() => {
                save(
                  [...blocks, { _: [] }],
                  descriptions && [
                    ...Array.from(
                      { length: blocks.length },
                      (_, index) => descriptions[index] ?? '',
                    ),
                    '',
                    ...descriptions.slice(blocks.length),
                  ],
                )
                setSelectedBlock(blocks.length)
                setSelectedOption('_')
              }}
            >
              Add block
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={options.length >= 26}
              onClick={() => {
                const current = block
                const key = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
                  .split('')
                  .find((key) => !(key in current) && !(key.toLowerCase() in current))
                if (key) {
                  saveBlock({ ...current, [key]: [] })
                  setSelectedOption(key)
                }
              }}
            >
              Add option
            </Button>
            {blocks.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  save(
                    blocks.filter((_, index) => index !== blockIndex),
                    blocks.length === 1
                      ? descriptions
                      : descriptions?.filter((_, index) => index !== blockIndex),
                  )
                  setSelectedBlock(0)
                  setSelectedOption('')
                }}
              >
                {blocks.length === 1 ? 'Remove automatic packages' : 'Remove block'}
              </Button>
            )}
            {options.length > 1 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  const next = { ...block }
                  delete next[option]
                  saveBlock(next)
                  setSelectedOption('')
                }}
              >
                Remove option
              </Button>
            )}
          </div>
          {blocks.length > 0 && (
            <LinesField
              label="Equipment block rules"
              values={descriptions?.[blockIndex] ? [descriptions[blockIndex]] : []}
              hint="For a group, put Name|Source in the item printing field and a matching tag here, for example {@item Arcane Focus|PHB}; players choose a member. Match any limits in these rules. For a category choice, use an item filter such as {@filter simple weapon|items|source=PHB|category=basic|type=simple weapon}. Imported rules are preserved until edited."
              onChange={(values) => {
                const next = Array.from(
                  { length: Math.max(blocks.length, descriptions?.length ?? 0) },
                  (_, index) => descriptions?.[index] ?? '',
                )
                next[blockIndex] = values.join('\n')
                save(blocks, next)
              }}
            />
          )}
          {items.map((item, index) => {
            const value = asObject(item)
            const uid = typeof item === 'string' ? item : str(value.item)
            const kind = equipmentEntryKind(item)
            const money = kind === 'money'
            const generic = kind === 'generic'
            const supported = kind !== undefined
            return (
              <fieldset
                key={JSON.stringify([row.name, row.source, blockIndex, option, index])}
                className="space-y-3 rounded-md border p-3"
              >
                <legend className="px-1 text-sm">Entry {index + 1}</legend>
                {!supported ? (
                  <p className="text-sm text-muted-foreground">
                    This declaration is preserved in JSON. Use the JSON editor to change it.
                  </p>
                ) : generic ? (
                  <div className="grid gap-3 @min-[24rem]:grid-cols-2">
                    <ChoiceField
                      label={`Entry ${index + 1} choice category`}
                      value={str(value.equipmentType)}
                      options={homebrewEquipmentChoiceTypes.map(
                        (type) => [type, formatEquipmentChoiceLabel(type)] as const,
                      )}
                      onChange={(equipmentType) => updateItem(index, { ...value, equipmentType })}
                    />
                    <TextField
                      label={`Entry ${index + 1} quantity`}
                      numeric
                      min={1}
                      max={100}
                      value={String(value.quantity ?? 1)}
                      disabled={
                        value.quantity !== undefined &&
                        value.quantity !== '' &&
                        typeof value.quantity !== 'number'
                      }
                      onChange={(next) =>
                        updateItem(index, { ...value, quantity: next === '' ? '' : Number(next) })
                      }
                    />
                  </div>
                ) : money ? (
                  <TextField
                    label={`Entry ${index + 1} money (cp)`}
                    numeric
                    min={0}
                    max={1000000}
                    value={String(value.value)}
                    onChange={(next) =>
                      updateItem(index, { ...value, value: next === '' ? '' : Number(next) })
                    }
                  />
                ) : (
                  <div className="grid gap-3 @min-[24rem]:grid-cols-2">
                    <TextField
                      label={`Entry ${index + 1} item printing`}
                      value={uid}
                      onChange={(next) =>
                        updateItem(
                          index,
                          typeof item === 'string' ? next : { ...value, item: next },
                        )
                      }
                    />
                    <TextField
                      label={`Entry ${index + 1} quantity`}
                      numeric
                      min={1}
                      max={100}
                      value={String(value.quantity ?? 1)}
                      disabled={
                        value.quantity !== undefined &&
                        value.quantity !== '' &&
                        typeof value.quantity !== 'number'
                      }
                      onChange={(next) =>
                        updateItem(index, {
                          ...value,
                          item: uid,
                          quantity: next === '' ? '' : Number(next),
                        })
                      }
                    />
                  </div>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => saveItems(items.filter((_, position) => position !== index))}
                >
                  Remove entry {index + 1}
                </Button>
              </fieldset>
            )
          })}
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={items.length >= 32}
              onClick={() => saveItems([...items, ''])}
            >
              Add item
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={items.length >= 32}
              onClick={() => saveItems([...items, { equipmentType: 'weaponSimple', quantity: 1 }])}
            >
              Add item choice
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={items.length >= 32}
              onClick={() => saveItems([...items, { value: 0 }])}
            >
              Add money
            </Button>
          </div>
        </>
      )}
      {row.startingEquipment !== undefined && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => patch({ ...row, startingEquipment: undefined })}
        >
          Remove starting equipment
        </Button>
      )}
    </FieldGroup>
  )
}
