export function sameWizardValue(left: unknown, right: unknown, sourceSelection = false): boolean {
  if (left === right) return true
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false
  if (Array.isArray(left) !== Array.isArray(right)) return false
  if (sourceSelection && Array.isArray(left) && Array.isArray(right)) {
    return sameWizardValue([...left].sort(), [...right].sort())
  }
  const keys = Object.keys(left)
  const otherKeys = Object.keys(right)
  return (
    keys.length === otherKeys.length &&
    keys.every(
      (key) =>
        otherKeys.includes(key) &&
        sameWizardValue(
          (left as Record<string, unknown>)[key],
          (right as Record<string, unknown>)[key],
        ),
    )
  )
}
