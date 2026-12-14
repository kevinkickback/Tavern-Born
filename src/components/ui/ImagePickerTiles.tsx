import { Upload } from '@phosphor-icons/react'
import { type ComponentProps, useRef } from 'react'
import { cn } from '@/lib/utils'

export function ImageUploadTile({
  accept,
  label,
  inputLabel,
  className,
  disabled,
  busy,
  onFile,
}: {
  accept: string
  label: string
  inputLabel?: string
  className?: string
  disabled?: boolean
  busy?: boolean
  onFile: (file: File) => void
}) {
  const input = useRef<HTMLInputElement>(null)

  return (
    <>
      <button
        type="button"
        className={cn(
          'relative flex cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border text-muted-foreground transition-colors hover:border-accent/60 hover:bg-surface-hover hover:text-primary',
          className,
        )}
        disabled={disabled}
        aria-disabled={busy || undefined}
        onClick={() => {
          if (!busy) input.current?.click()
        }}
      >
        <Upload className="h-5 w-5" aria-hidden />
        <span className="text-xs leading-tight">{label}</span>
      </button>
      <span role="status" aria-atomic="true" className="sr-only">
        {busy ? 'Uploading image' : ''}
      </span>
      <input
        ref={input}
        type="file"
        accept={accept}
        aria-label={inputLabel}
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) onFile(file)
        }}
      />
    </>
  )
}

export function ImageChoiceTile({
  src,
  imageAlt = '',
  imageLoading,
  children,
  className,
  ...props
}: ComponentProps<'button'> & {
  src: string
  imageAlt?: string
  imageLoading?: 'eager' | 'lazy'
}) {
  return (
    <button type="button" className={cn('relative', className)} {...props}>
      <img
        src={src}
        alt={imageAlt}
        className="absolute inset-0 size-full object-cover"
        loading={imageLoading}
      />
      {children}
    </button>
  )
}
