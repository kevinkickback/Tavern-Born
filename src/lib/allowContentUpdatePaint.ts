/** Let the shared content-update indicator paint before synchronous catalog preparation. */
export function allowContentUpdatePaint(): Promise<void> {
  if (
    typeof document === 'undefined' ||
    document.hidden ||
    typeof requestAnimationFrame !== 'function'
  )
    return Promise.resolve()
  return new Promise((resolve) => {
    let frame: number | undefined
    const finish = () => {
      clearTimeout(deadline)
      if (frame !== undefined) cancelAnimationFrame(frame)
      resolve()
    }
    const deadline = setTimeout(finish, 50)
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(finish)
    })
  })
}
