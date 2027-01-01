import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { type EditorDraft, readEditorDrafts, saveEditorDraft } from '@/lib/homebrew/editorDraft'

/** Each committed edit queues a durable write; older completions cannot acknowledge newer work. */
export function useHomebrewWork(
  draft: EditorDraft | undefined,
  onSaved: (drafts: EditorDraft[]) => void,
) {
  const [status, setStatus] = useState<'saving' | 'saved' | 'error'>('saved')
  const [retry, setRetry] = useState(0)
  const latest = useRef(draft)
  const savedCallback = useRef(onSaved)
  useLayoutEffect(() => {
    latest.current = draft
    savedCallback.current = onSaved
  }, [draft, onSaved])
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useLayoutEffect(() => {
    void retry
    if (!draft || !Object.values(draft.changed).some((rows) => rows.length)) return
    setStatus('saving')
    void saveEditorDraft(draft)
      .then(async () => {
        if (!mounted.current) return
        const saved = await readEditorDrafts()
        if (!mounted.current) return
        savedCallback.current(saved)
        if (latest.current === draft) setStatus('saved')
      })
      .catch(async () => {
        if (!mounted.current || latest.current !== draft) return
        setStatus('error')
        // Failed writes remain in the local work registry and must remain reachable in the library.
        const saved = await readEditorDrafts().catch(() => undefined)
        if (mounted.current && saved) savedCallback.current(saved)
      })
  }, [draft, retry])
  const acknowledgeReplacement = (expected: EditorDraft, replacement?: EditorDraft) => {
    if (!mounted.current || (latest.current !== expected && latest.current !== replacement)) return
    latest.current = replacement
    setStatus('saved')
  }
  return { status, retry: () => setRetry((value) => value + 1), acknowledgeReplacement }
}
