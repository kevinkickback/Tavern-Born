import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { AsiChoice, Feat } from '@/types/character'

export function isClassAsiFeatForSlot(
  feat: Pick<Feat, 'className' | 'classSource' | 'classLevel'>,
  className: string,
  classSource: string | undefined,
  level?: number,
): boolean {
  return (
    normalizeOwnerIdentity(feat.className) === normalizeOwnerIdentity(className) &&
    normalizeOwnerIdentity(feat.classSource) === normalizeOwnerIdentity(classSource) &&
    (level == null || feat.classLevel === level)
  )
}

export function isAsiChoiceForSlot(
  choice: AsiChoice,
  className: string,
  classSource: string,
  level?: number,
): boolean {
  return isClassAsiFeatForSlot(
    { className: choice.className, classSource: choice.classSource, classLevel: choice.level },
    className,
    classSource,
    level,
  )
}

interface ApplyAsiParams {
  currentAsiChoices: AsiChoice[]
  className: string
  classSource: string
  level: number
  abilityChanges: Record<string, 1 | 2>
}

export function applyClassAsiChoice({
  currentAsiChoices,
  className,
  classSource,
  level,
  abilityChanges,
}: ApplyAsiParams): AsiChoice[] {
  return [
    ...currentAsiChoices.filter(
      (choice) => !isAsiChoiceForSlot(choice, className, classSource, level),
    ),
    {
      id: `asi-${className}-${classSource}-${level}`,
      level,
      className,
      classSource,
      abilityChanges,
    },
  ]
}

interface ResetAsiParams {
  currentAsiChoices: AsiChoice[]
  className: string
  classSource: string
  level: number
}

export function resetClassAsiChoice({
  currentAsiChoices,
  className,
  classSource,
  level,
}: ResetAsiParams): AsiChoice[] | null {
  const remaining = currentAsiChoices.filter(
    (choice) => !isAsiChoiceForSlot(choice, className, classSource, level),
  )
  return remaining.length === currentAsiChoices.length ? null : remaining
}
