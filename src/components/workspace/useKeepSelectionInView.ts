import { type RefObject, useLayoutEffect } from 'react'

export function useKeepSelectionInView(
  list: RefObject<HTMLElement | null>,
  selected: RefObject<HTMLElement | null>,
  selectedKey: string | null,
) {
  useLayoutEffect(() => {
    if (!selectedKey) return
    const viewport = list.current?.closest<HTMLElement>('[data-slot="scroll-area-viewport"]')
    if (!viewport) return

    const reveal = () => {
      const row = selected.current
      if (!row || !viewport.clientHeight || !viewport.contains(row)) return

      const rowBounds = row.getBoundingClientRect()
      const viewportTop = viewport.getBoundingClientRect().top
      const rowTop = rowBounds.top - viewportTop
      const rowBottom = rowBounds.bottom - viewportTop
      if (rowTop < 0) viewport.scrollTop += rowTop
      else if (rowBottom > viewport.clientHeight)
        viewport.scrollTop += Math.min(rowTop, rowBottom - viewport.clientHeight)
    }

    reveal()
    let height = viewport.clientHeight
    const observer =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(() => {
            if (height === viewport.clientHeight) return
            height = viewport.clientHeight
            reveal()
          })
    observer?.observe(viewport)
    return () => observer?.disconnect()
  }, [list, selected, selectedKey])
}
