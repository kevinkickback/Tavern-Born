/** Group the existing picks first without changing provider order within either group. */
export function savedSelectionsFirst<T>(options: readonly T[], isSaved: (option: T) => boolean) {
  const saved: T[] = []
  const remaining: T[] = []
  for (const option of options) {
    const group = isSaved(option) ? saved : remaining
    group.push(option)
  }
  return [...saved, ...remaining]
}
