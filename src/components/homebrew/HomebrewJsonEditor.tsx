import { Copy } from '@phosphor-icons/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { toast } from '@/store/notificationToast'

export function HomebrewJsonEditor({
  json,
  initialText,
  unapplied = false,
  disabled,
  apply,
  validate,
  focusRequest = 0,
  onFocusHandled,
}: {
  json: string
  initialText?: string
  unapplied?: boolean
  disabled: boolean
  apply: (text: string) => void
  validate: (text: string) => string[]
  focusRequest?: number
  onFocusHandled?: () => void
}) {
  const [text, setText] = useState(initialText ?? json)
  const [error, setError] = useState('')
  const [result, setResult] = useState<string[]>()
  const applied = useRef(json)
  const input = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (!focusRequest || disabled || !input.current) return
    input.current.focus()
    onFocusHandled?.()
  }, [focusRequest, disabled, onFocusHandled])
  const highlighted = useRef<HTMLPreElement>(null)
  const validateRef = useRef(validate)
  validateRef.current = validate
  const tokens = useMemo(() => {
    const pattern =
      /("(?:[^"\\]|\\.)*")(?=\s*:)|"(?:[^"\\]|\\.)*"|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g
    const parts = []
    let end = 0
    for (const match of text.matchAll(pattern)) {
      parts.push(text.slice(end, match.index))
      const key = !!match[1]
      parts.push(
        <span
          key={match.index}
          className={
            key ? 'text-primary' : match[0].startsWith('"') ? 'text-success' : 'text-warning'
          }
        >
          {match[0]}
        </span>,
      )
      end = match.index + match[0].length
    }
    parts.push(text.slice(end), '\n')
    return parts
  }, [text])
  useEffect(() => {
    if (disabled) return
    const timer = window.setTimeout(() => {
      try {
        JSON.parse(text)
      } catch {
        setResult(undefined)
        return
      }
      try {
        setResult(validateRef.current(text))
      } catch (error) {
        setResult([error instanceof Error ? error.message : 'Homebrew validation failed.'])
      }
    }, 600)
    return () => window.clearTimeout(timer)
  }, [text, disabled])
  useEffect(() => {
    if (json === applied.current) return
    try {
      if (JSON.stringify(JSON.parse(json)) === applied.current) return
    } catch {
      /* The parent always supplies valid serialized JSON. */
    }
    setText(json)
    applied.current = json
    setError('')
    setResult(undefined)
  }, [json])
  return (
    <section aria-label="Entry JSON" className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          JSON syntax and homebrew compatibility are checked as you type.
        </p>
        <div className="flex shrink-0 gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={disabled || !unapplied}
            onClick={() => {
              const field = input.current
              if (!field) return
              field.focus()
              field.select()
              // A native edit retains the exact unfinished buffer in the browser's Undo history.
              if (!document.execCommand('insertText', false, json))
                toast.error('Could not restore form JSON. Your unfinished text is unchanged.')
            }}
          >
            Use form JSON
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => {
              try {
                setResult(validate(text))
                setError('')
              } catch (error) {
                setError(error instanceof Error ? error.message : 'Invalid JSON.')
                setResult(undefined)
              }
            }}
          >
            Validate JSON
          </Button>
          <Button
            size="icon"
            variant="outline"
            aria-label="Copy entry JSON"
            title="Copy entry JSON"
            onClick={() => {
              void navigator.clipboard.writeText(text).then(
                () => toast.success('Entry JSON copied'),
                () => toast.error('Could not copy entry JSON'),
              )
            }}
          >
            <Copy aria-hidden />
          </Button>
        </div>
      </div>
      <div className="relative min-h-80 flex-1 overflow-hidden rounded-md border border-border bg-card">
        <pre
          ref={highlighted}
          aria-hidden
          className="pointer-events-none absolute inset-0 overflow-hidden whitespace-pre p-3 font-mono text-xs leading-5 text-foreground"
        >
          {tokens}
        </pre>
        <textarea
          ref={input}
          aria-label="Entry JSON text"
          spellCheck={false}
          value={text}
          disabled={disabled}
          wrap="off"
          className="absolute inset-0 size-full resize-none rounded-md bg-transparent p-3 font-mono text-xs leading-5 text-transparent caret-foreground outline-none selection:bg-primary/30 focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
          onScroll={(event) => {
            if (!highlighted.current) return
            highlighted.current.scrollTop = event.currentTarget.scrollTop
            highlighted.current.scrollLeft = event.currentTarget.scrollLeft
          }}
          onChange={(event) => {
            const next = event.currentTarget.value
            setText(next)
            setResult(undefined)
            try {
              apply(next)
              applied.current = JSON.stringify(JSON.parse(next))
              setError('')
            } catch (error) {
              setError(error instanceof Error ? error.message : 'Invalid JSON.')
            }
          }}
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error} The form keeps the last valid edit.
        </p>
      )}
      {result && (
        <div role="status" className="space-y-1 text-sm">
          {result.length ? (
            result.map((message) => (
              <p key={message} className="text-warning">
                {message}
              </p>
            ))
          ) : (
            <p className="text-primary">Valid JSON. Tavern Born’s homebrew checks passed.</p>
          )}
        </div>
      )}
    </section>
  )
}
