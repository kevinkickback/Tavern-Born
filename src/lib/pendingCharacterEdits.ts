const pendingEdits = new Set<Promise<void>>()
let exiting = false

export function runCharacterEdit(edit: () => Promise<void>): void {
  if (exiting) return
  const pending = edit()
  pendingEdits.add(pending)
  const settled = () => pendingEdits.delete(pending)
  void pending.then(settled, settled)
}

export async function waitForCharacterEdits(): Promise<void> {
  while (pendingEdits.size > 0) await Promise.allSettled(pendingEdits)
}

export function reserveCharacterEdits() {
  exiting = true
  return {
    drained: waitForCharacterEdits(),
    release: () => {
      exiting = false
    },
  }
}
