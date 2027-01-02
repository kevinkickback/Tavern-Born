import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  homebrewWeaponMirrorKey,
  readHomebrewWeaponTraining,
} from '@/lib/5etools/homebrewClassProficiencies'
import { asObject } from '@/lib/5etools/parsers/shared'
import { ALL_SKILLS } from '@/lib/calculations/skillNames'
import {
  isFormRecord,
  readFormArray,
  readSingleRecord,
  readStringList,
} from '@/lib/homebrew/formProjection'
import { normalizeArmorProficiencyCategory, stripItemTag } from '@/lib/provenance/normalization'
import { ClassToolFields } from './ClassToolFields'
import {
  ChoiceField,
  FieldGroup,
  JsonFieldNotice,
  LinesField,
  str,
  TextField,
} from './EditorFields'

type Row = Record<string, unknown>
const abilities = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const
const categories = {
  armor: ['light', 'medium', 'heavy', 'shield'],
  weapons: ['simple', 'martial'],
} as const

function Training({
  value,
  onChange,
  label,
}: {
  value: Row
  onChange: (value: Row) => void
  label: 'Starting' | 'Multiclass'
}) {
  const skill = readSingleRecord(value.skills) ?? {}
  const choose = asObject(skill.choose)
  const skillEditable =
    value.skills === undefined ||
    (Array.isArray(value.skills) &&
      value.skills.length === 1 &&
      value.skills[0] !== null &&
      typeof value.skills[0] === 'object' &&
      !Array.isArray(value.skills[0]) &&
      Object.entries(skill).every(([name, flag]) =>
        name === 'any'
          ? typeof flag === 'number' || flag === ''
          : name === 'choose'
            ? isFormRecord(skill.choose) &&
              (choose.count === undefined ||
                choose.count === '' ||
                typeof choose.count === 'number') &&
              Object.keys(choose).every((key) => key === 'from' || key === 'count') &&
              Array.isArray(choose.from) &&
              choose.from.every((name) => ALL_SKILLS.includes(name))
            : ALL_SKILLS.includes(name) && flag === true,
      ) &&
      !(skill.any !== undefined && skill.choose !== undefined))
  const updateSkills = (next: Row) =>
    onChange({ ...value, skills: Object.keys(next).length ? [next] : undefined })
  const mode = skill.any !== undefined ? 'any' : skill.choose !== undefined ? 'choose' : ''
  const pool = Array.isArray(choose.from) ? choose.from : []
  const update = (key: string, values: unknown[]) => {
    const mirror = {
      armor: 'armorProficiencies',
      weapons: 'weaponProficiencies',
    }[key]
    const weaponMirror = value.weaponProficiencies
    const priorWeapons = readStringList(value.weapons)
    const priorWeaponKeys = priorWeapons?.map(homebrewWeaponMirrorKey)
    const knownWeaponMirror =
      Array.isArray(weaponMirror) &&
      weaponMirror.length === 1 &&
      weaponMirror[0] !== null &&
      typeof weaponMirror[0] === 'object' &&
      !Array.isArray(weaponMirror[0]) &&
      Object.entries(asObject(weaponMirror[0])).every(
        ([name, flag]) => flag === true && readHomebrewWeaponTraining(name, true),
      ) &&
      priorWeaponKeys !== undefined &&
      priorWeaponKeys.every(
        (key) => key !== undefined && asObject(weaponMirror[0])[key] === true,
      ) &&
      Object.keys(asObject(weaponMirror[0])).length === priorWeaponKeys.length
    const weaponKeys = values.map((value) =>
      typeof value === 'string' ? homebrewWeaponMirrorKey(value) : undefined,
    )
    const textValues = readStringList(values)
    const priorMirror = mirror && readSingleRecord(value[mirror])
    const priorValues = readStringList(value[key])
    const alignedMirror =
      priorMirror &&
      priorValues &&
      Object.keys(priorMirror).length === priorValues.length &&
      priorValues.every(
        (name) =>
          priorMirror[
            normalizeArmorProficiencyCategory(name) ?? stripItemTag(name).trim().toLowerCase()
          ] === true,
      )
    onChange({
      ...value,
      [key]: values,
      ...(key === 'weapons' &&
        knownWeaponMirror && {
          weaponProficiencies: weaponKeys.every((key) => key !== undefined)
            ? [Object.fromEntries(weaponKeys.map((key) => [key, true]))]
            : undefined,
        }),
      ...(key !== 'weapons' &&
        mirror &&
        value[mirror] !== undefined &&
        alignedMirror &&
        textValues && {
          [mirror]: [
            Object.fromEntries(
              textValues.map((name) => [normalizeArmorProficiencyCategory(name) ?? name, true]),
            ),
          ],
        }),
    })
  }
  return (
    <>
      {Object.entries(categories).map(([key, options]) => (
        <div key={key} className="flex flex-wrap gap-3">
          {readFormArray(value[key]) === undefined && (
            <JsonFieldNotice label={`${label} ${key} proficiencies`} />
          )}
          {options.map((option) => {
            const current = Array.isArray(value[key]) ? value[key] : []
            return (
              <label key={option} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  disabled={readFormArray(value[key]) === undefined}
                  checked={
                    key === 'weapons'
                      ? current.some((entry) => homebrewWeaponMirrorKey(str(entry)) === option)
                      : current.some(
                          (entry) =>
                            typeof entry === 'string' &&
                            normalizeArmorProficiencyCategory(entry) === option,
                        )
                  }
                  onChange={(event) =>
                    update(
                      key,
                      event.currentTarget.checked
                        ? [...current, option]
                        : current.filter((entry) =>
                            key === 'weapons'
                              ? homebrewWeaponMirrorKey(str(entry)) !== option
                              : typeof entry !== 'string' ||
                                normalizeArmorProficiencyCategory(entry) !== option,
                          ),
                    )
                  }
                />
                {option === 'shield'
                  ? 'Shields'
                  : `${option[0].toUpperCase()}${option.slice(1)} ${key === 'armor' ? 'armor' : 'weapons'}`}
              </label>
            )
          })}
        </div>
      ))}
      <LinesField
        label="Fixed weapon proficiencies"
        disabled={readStringList(value.weapons) === undefined}
        values={
          Array.isArray(value.weapons)
            ? value.weapons
                .filter((entry) => readHomebrewWeaponTraining(str(entry))?.kind !== 'category')
                .map(str)
            : []
        }
        hint="One weapon name, exact Name|Source reference, item tag, or melee/ranged category per line. Names apply across printings; qualified references apply to their source."
        onChange={(weapons) =>
          update('weapons', [
            ...(Array.isArray(value.weapons)
              ? value.weapons.filter(
                  (entry) => readHomebrewWeaponTraining(str(entry))?.kind === 'category',
                )
              : []),
            ...weapons,
          ])
        }
      />
      <ClassToolFields value={value} onChange={onChange} />
      {!skillEditable ? (
        <JsonFieldNotice label="Skill proficiency choices" />
      ) : (
        <>
          <fieldset className="grid gap-2 @min-[24rem]:grid-cols-2">
            <legend className="mb-2 text-sm font-medium">Fixed skill proficiencies</legend>
            {ALL_SKILLS.map((name) => (
              <label key={name} className="flex items-center gap-2 text-sm capitalize">
                <input
                  type="checkbox"
                  checked={skill[name] === true}
                  onChange={(event) => {
                    const next = { ...skill }
                    if (event.currentTarget.checked) next[name] = true
                    else delete next[name]
                    updateSkills(next)
                  }}
                />
                {name}
              </label>
            ))}
          </fieldset>
          <div className="grid gap-3 @min-[24rem]:grid-cols-2">
            <ChoiceField
              label="Skill proficiency choices"
              value={mode}
              options={[
                ['', 'None'],
                ['choose', 'Choose from a list'],
                ['any', 'Choose any skill'],
              ]}
              onChange={(mode) => {
                const { choose: _choose, any: _any, ...fixed } = skill
                updateSkills({
                  ...fixed,
                  ...(mode === 'any'
                    ? { any: 2 }
                    : mode === 'choose'
                      ? { choose: { from: [...ALL_SKILLS], count: 2 } }
                      : {}),
                })
              }}
            />
            {mode && (
              <TextField
                label="Number of skill choices"
                numeric
                min={1}
                max={18}
                value={String(mode === 'any' ? skill.any : (choose.count ?? 1))}
                onChange={(count) =>
                  updateSkills({
                    ...skill,
                    ...(mode === 'any'
                      ? { any: count === '' ? '' : Number(count) }
                      : { choose: { ...choose, count: count === '' ? '' : Number(count) } }),
                  })
                }
              />
            )}
          </div>
          {mode === 'choose' && (
            <fieldset className="grid gap-2 @min-[24rem]:grid-cols-2">
              <legend className="mb-2 text-sm font-medium">Eligible skills</legend>
              {ALL_SKILLS.map((name) => (
                <label key={name} className="flex items-center gap-2 text-sm capitalize">
                  <input
                    type="checkbox"
                    checked={pool.includes(name)}
                    onChange={(event) =>
                      updateSkills({
                        ...skill,
                        choose: {
                          ...choose,
                          from: event.currentTarget.checked
                            ? [...pool, name]
                            : pool.filter((entry) => entry !== name),
                        },
                      })
                    }
                  />
                  {name}
                </label>
              ))}
            </fieldset>
          )}
        </>
      )}
    </>
  )
}

export function ClassTrainingFields({ row, patch }: { row: Row; patch: (row: Row) => void }) {
  const multiclassing = asObject(row.multiclassing)
  const requirements = asObject(multiclassing.requirements)
  const alternatives = Array.isArray(requirements.or) ? requirements.or.map(asObject) : []
  const [editGroups, setEditGroups] = useState(false)
  const invalidAlternatives =
    requirements.or !== undefined &&
    (!Array.isArray(requirements.or) ||
      requirements.or.some(
        (value) =>
          !isFormRecord(value) ||
          Object.entries(value).some(
            ([key, minimum]) =>
              !abilities.includes(key as (typeof abilities)[number]) ||
              (typeof minimum !== 'number' && minimum !== ''),
          ),
      ))
  const compoundAlternatives =
    editGroups ||
    alternatives.some((group) => Object.keys(group).length !== 1) ||
    new Set(alternatives.map((group) => Object.keys(group)[0])).size !== alternatives.length
  const updateAlternatives = (or: Row[]) => {
    const next = { ...requirements }
    if (or.length) next.or = or
    else delete next.or
    updateRequirements(next)
  }
  const requirementsEditable =
    multiclassing.requirements === undefined || isFormRecord(multiclassing.requirements)
  const updateRequirements = (next: Row) => {
    if (!requirementsEditable) return
    patch({
      ...row,
      multiclassing: {
        ...multiclassing,
        requirements: Object.keys(next).length ? next : undefined,
      },
    })
  }
  return (
    <>
      <FieldGroup label="Starting proficiencies">
        {row.startingProficiencies !== undefined && !isFormRecord(row.startingProficiencies) ? (
          <JsonFieldNotice label="Starting proficiencies" />
        ) : (
          <Training
            label="Starting"
            value={asObject(row.startingProficiencies)}
            onChange={(startingProficiencies) => patch({ ...row, startingProficiencies })}
          />
        )}
      </FieldGroup>
      <FieldGroup label="Multiclass rules" defaultOpen={row.multiclassing !== undefined}>
        {row.multiclassing === undefined ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => patch({ ...row, multiclassing: {} })}
          >
            Add multiclass rules
          </Button>
        ) : !isFormRecord(row.multiclassing) ? (
          <JsonFieldNotice label="Multiclass rules" />
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              Only these proficiencies are gained when adding this class. Starting saving throws and
              equipment are not granted again. Empty ability requirements use the class's primary
              abilities.
            </p>
            <p className="text-sm font-medium">Required ability minimums — meet all</p>
            {!requirementsEditable && <JsonFieldNotice label="Multiclass requirements" />}
            <div className="grid grid-cols-3 gap-3">
              {abilities.map((ability) => (
                <TextField
                  key={ability}
                  label={`${ability.toUpperCase()} minimum`}
                  numeric
                  disabled={
                    !requirementsEditable ||
                    (requirements[ability] !== undefined &&
                      requirements[ability] !== '' &&
                      typeof requirements[ability] !== 'number')
                  }
                  min={1}
                  max={30}
                  value={String(requirements[ability] ?? '')}
                  onChange={(value) => {
                    const next = { ...requirements }
                    if (value) next[ability] = Number(value)
                    else delete next[ability]
                    updateRequirements(next)
                  }}
                />
              ))}
            </div>
            <p className="text-sm font-medium">Alternative ability minimums — meet one</p>
            {invalidAlternatives ? (
              <JsonFieldNotice label="Alternative ability minimums" />
            ) : compoundAlternatives ? (
              <div className="space-y-3">
                {alternatives.map((group, index) => (
                  <fieldset
                    key={JSON.stringify([row.name, row.source, index])}
                    className="space-y-3 rounded-md border p-3"
                  >
                    <legend className="px-1 text-sm">Alternative {index + 1} — meet all</legend>
                    <div className="grid grid-cols-3 gap-3">
                      {abilities.map((ability) => (
                        <TextField
                          key={ability}
                          label={`Alternative ${index + 1} ${ability.toUpperCase()} minimum`}
                          numeric
                          disabled={!requirementsEditable}
                          min={1}
                          max={30}
                          value={String(group[ability] ?? '')}
                          onChange={(value) => {
                            setEditGroups(true)
                            const next = { ...group }
                            if (value) next[ability] = Number(value)
                            else delete next[ability]
                            updateAlternatives(
                              alternatives.map((old, position) =>
                                position === index ? next : old,
                              ),
                            )
                          }}
                        />
                      ))}
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        updateAlternatives(alternatives.filter((_, position) => position !== index))
                      }
                    >
                      Remove alternative {index + 1}
                    </Button>
                  </fieldset>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-3">
                {abilities.map((ability) => (
                  <TextField
                    key={ability}
                    label={`${ability.toUpperCase()} alternative`}
                    numeric
                    disabled={!requirementsEditable}
                    min={1}
                    max={30}
                    value={String(alternatives.find((row) => ability in row)?.[ability] ?? '')}
                    onChange={(value) => {
                      const or = alternatives.filter((row) => !(ability in row))
                      if (value) or.push({ [ability]: Number(value) })
                      const next = { ...requirements }
                      if (or.length) next.or = or
                      else delete next.or
                      updateRequirements(next)
                    }}
                  />
                ))}
              </div>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!requirementsEditable || invalidAlternatives || alternatives.length >= 6}
              onClick={() => {
                setEditGroups(true)
                updateAlternatives([...alternatives, { str: 13 }])
              }}
            >
              Add alternative group
            </Button>
            <fieldset className="space-y-3">
              <legend className="mb-2 text-sm font-medium">Multiclass proficiencies</legend>
              {multiclassing.proficienciesGained !== undefined &&
              !isFormRecord(multiclassing.proficienciesGained) ? (
                <JsonFieldNotice label="Multiclass proficiencies" />
              ) : (
                <Training
                  label="Multiclass"
                  value={asObject(multiclassing.proficienciesGained)}
                  onChange={(proficienciesGained) =>
                    patch({ ...row, multiclassing: { ...multiclassing, proficienciesGained } })
                  }
                />
              )}
            </fieldset>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => patch({ ...row, multiclassing: undefined })}
            >
              Remove multiclass rules
            </Button>
          </>
        )}
      </FieldGroup>
    </>
  )
}
