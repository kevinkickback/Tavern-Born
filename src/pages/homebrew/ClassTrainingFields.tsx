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
import { stripItemTag } from '@/lib/provenance/normalization'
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
    readSingleRecord(value.skills) !== undefined &&
    (Object.keys(skill).length === 0 ||
      (Object.keys(skill).length === 1 &&
        (('any' in skill && (typeof skill.any === 'number' || skill.any === '')) ||
          (isFormRecord(skill.choose) &&
            Object.keys(choose).every((key) => ['from', 'count'].includes(key)) &&
            readStringList(choose.from) !== undefined &&
            (choose.count === undefined ||
              choose.count === '' ||
              typeof choose.count === 'number')))))
  const mode = skill.any !== undefined ? 'any' : skill.choose !== undefined ? 'choose' : ''
  const pool = Array.isArray(choose.from) ? choose.from : []
  const update = (key: string, values: unknown[]) => {
    const mirror = {
      armor: 'armorProficiencies',
      weapons: 'weaponProficiencies',
      tools: 'toolProficiencies',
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
      priorValues.every((name) => priorMirror[stripItemTag(name).trim().toLowerCase()] === true)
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
              textValues.map((name) => [stripItemTag(name).trim().toLowerCase(), true]),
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
                      : current.includes(option)
                  }
                  onChange={(event) =>
                    update(
                      key,
                      event.currentTarget.checked
                        ? [...current, option]
                        : current.filter((entry) =>
                            key === 'weapons'
                              ? homebrewWeaponMirrorKey(str(entry)) !== option
                              : entry !== option,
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
        hint="One weapon name or exact item tag per line. A name applies across printings; an item tag applies to its source."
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
      <LinesField
        label="Fixed tool proficiencies"
        disabled={readStringList(value.tools) === undefined}
        values={Array.isArray(value.tools) ? value.tools.map(str) : []}
        hint="One fixed tool name or item tag per line. Tool choices require separate support."
        onChange={(tools) => update('tools', tools)}
      />
      {!skillEditable ? (
        <JsonFieldNotice label="Skill proficiency choices" />
      ) : (
        <>
          <div className="grid gap-3 @min-[24rem]:grid-cols-2">
            <ChoiceField
              label="Skill proficiency choices"
              value={mode}
              options={[
                ['', 'None'],
                ['choose', 'Choose from a list'],
                ['any', 'Choose any skill'],
              ]}
              onChange={(mode) =>
                onChange({
                  ...value,
                  skills: mode
                    ? [
                        mode === 'any'
                          ? { any: 2 }
                          : { choose: { from: [...ALL_SKILLS], count: 2 } },
                      ]
                    : undefined,
                })
              }
            />
            {mode && (
              <TextField
                label="Number of skill choices"
                numeric
                min={1}
                max={18}
                value={String(mode === 'any' ? skill.any : (choose.count ?? ''))}
                onChange={(count) =>
                  onChange({
                    ...value,
                    skills: [
                      mode === 'any'
                        ? { any: count === '' ? '' : Number(count) }
                        : { choose: { ...choose, count: count === '' ? '' : Number(count) } },
                    ],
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
                      onChange({
                        ...value,
                        skills: [
                          {
                            choose: {
                              ...choose,
                              from: event.currentTarget.checked
                                ? [...pool, name]
                                : pool.filter((entry) => entry !== name),
                            },
                          },
                        ],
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
  const compoundAlternatives =
    requirements.or !== undefined &&
    (!Array.isArray(requirements.or) ||
      requirements.or.some(
        (value) =>
          !isFormRecord(value) ||
          Object.keys(value).length !== 1 ||
          Object.entries(value).some(
            ([key, minimum]) =>
              !abilities.includes(key as (typeof abilities)[number]) ||
              (typeof minimum !== 'number' && minimum !== ''),
          ),
      ))
  const requirementsEditable =
    multiclassing.requirements === undefined || isFormRecord(multiclassing.requirements)
  const updateRequirements = (next: Row) =>
    patch({
      ...row,
      multiclassing: {
        ...multiclassing,
        requirements: Object.keys(next).length ? next : undefined,
      },
    })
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
            {compoundAlternatives && (
              <p className="text-sm text-muted-foreground">
                Compound native alternatives are preserved in JSON and require separate eligibility
                support. Edit them in JSON.
              </p>
            )}
            <div className="grid grid-cols-3 gap-3">
              {abilities.map((ability) => (
                <TextField
                  key={ability}
                  label={`${ability.toUpperCase()} alternative`}
                  disabled={!requirementsEditable || compoundAlternatives}
                  numeric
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
