export function safeFilenameBase(name: string, fallback = 'character'): string {
  const base = Array.from(name.trim(), (char) => (char.charCodeAt(0) < 32 ? '_' : char))
    .join('')
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/[. ]+$/g, '')
  const reserved = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?: *\.|$)/i.test(base)
  return reserved ? `_${base}` : base || fallback
}

export function downloadFile(filename: string, contents: Blob) {
  const url = URL.createObjectURL(contents)
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    link.click()
  } finally {
    URL.revokeObjectURL(url)
  }
}
