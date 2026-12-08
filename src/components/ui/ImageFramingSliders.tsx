import { Slider } from '@/components/ui/slider'
import { IMAGE_FRAMING_LIMITS } from '@/lib/imageFraming'
import type { PortraitTransform } from '@/types/character'

const framingSliders = [
  { field: 'zoom', label: 'Zoom', unit: '%' },
  { field: 'panX', label: 'Pan X', unit: 'px' },
  { field: 'panY', label: 'Pan Y', unit: 'px' },
] as const

export function ImageFramingSliders({
  value,
  disabled,
  onChange,
  onCommit,
}: {
  value: PortraitTransform
  disabled?: boolean
  onChange: (updates: Partial<PortraitTransform>) => void
  onCommit?: (updates: Partial<PortraitTransform>) => void
}) {
  return (
    <div className="space-y-2.5">
      {framingSliders.map(({ field, label, unit }) => (
        <div key={field} className="flex items-center gap-3">
          <span className="w-10 shrink-0 text-xs text-muted-foreground">{label}</span>
          <Slider
            thumbLabel={label}
            value={[value[field]]}
            onValueChange={(next) => onChange({ [field]: next[0] })}
            onValueCommit={onCommit && ((next) => onCommit({ [field]: next[0] }))}
            {...IMAGE_FRAMING_LIMITS[field]}
            step={5}
            disabled={disabled}
            className="flex-1"
          />
          <span className="w-10 shrink-0 text-right text-xs font-medium tabular-nums">
            {value[field]}
            {unit}
          </span>
        </div>
      ))}
    </div>
  )
}
