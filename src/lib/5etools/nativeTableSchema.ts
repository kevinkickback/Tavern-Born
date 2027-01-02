import { z } from 'zod'
import { formatNativeDisplayValue, type NativeDisplayValue } from './nativeDisplayValue'

const nativeDisplay = z.custom<NativeDisplayValue>(
  (value) => formatNativeDisplayValue(value) !== undefined,
  'Use a supported native dice, bonus, or speed-bonus value.',
)

/** Shared entry/display-table grammar; slot progressions retain their separate numeric contract. */
export function createNativeTableSchemas(prose: z.ZodType<string>) {
  const scalar = z.union([prose, z.literal(''), z.number(), nativeDisplay])
  const rollValue = z.number().int().nonnegative()
  const roll = z.union([
    z.strictObject({ exact: rollValue, pad: z.boolean().optional() }),
    z
      .strictObject({ min: rollValue, max: rollValue, pad: z.boolean().optional() })
      .refine(({ min, max }) => min <= max),
  ])
  const cell = z.union([
    scalar,
    z
      .strictObject({ type: z.literal('cell'), entry: scalar.optional(), roll: roll.optional() })
      .refine((value) => value.entry !== undefined || value.roll !== undefined),
  ])
  const table = z
    .strictObject({
      type: z.literal('table'),
      caption: z.union([prose, z.literal('')]).optional(),
      colLabels: z
        .array(z.union([prose, z.literal('')]))
        .min(1)
        .max(12)
        .optional(),
      colStyles: z.array(z.string().max(128)).max(12).optional(),
      rows: z.array(z.array(cell).min(1).max(12)).min(1).max(32),
      footnotes: z.array(prose).max(16).optional(),
    })
    .refine(
      ({ colLabels, colStyles, rows }) => {
        const width = colLabels?.length ?? rows[0]?.length ?? 0
        return (
          rows.every((row) => row.length === width) && (!colStyles || colStyles.length <= width)
        )
      },
      { path: ['rows'], message: 'Every row must match the table columns.' },
    )
  return { scalar, table }
}
