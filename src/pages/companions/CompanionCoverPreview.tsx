import { Button } from '@/components/ui/button'
import { ImageFramingSliders } from '@/components/ui/ImageFramingSliders'
import type { CompanionCover, CompanionCoverId } from '@/lib/schema/companionCoverIds'
import type { PortraitTransform } from '@/types/character'
import { CompanionCardFrame } from './CompanionCardFrame'
import { DEFAULT_COMPANION_COVER_TRANSFORM } from './companionCovers'

export function CompanionCoverPreview({
  name,
  subtitle,
  manuallyAdded,
  cover,
  automatic,
  transform,
  uploading,
  onTransformChange,
}: {
  name: string
  subtitle: string
  manuallyAdded: boolean
  cover?: CompanionCover
  automatic?: CompanionCoverId
  transform: PortraitTransform
  uploading: boolean
  onTransformChange: (transform: PortraitTransform) => void
}) {
  const effectiveCover = cover ?? automatic
  return (
    <div className="companion-cover-controls">
      <div className="companion-roster-card companion-preview-card">
        <CompanionCardFrame
          name={name}
          subtitle={subtitle}
          manuallyAdded={manuallyAdded}
          cover={effectiveCover}
          automatic={automatic}
          transform={transform}
          imageAlt="Selected companion cover"
        />
      </div>
      <ImageFramingSliders
        value={transform}
        disabled={uploading || !effectiveCover}
        onChange={(updates) => onTransformChange({ ...transform, ...updates })}
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="w-full"
        disabled={!effectiveCover}
        onClick={() => onTransformChange(DEFAULT_COMPANION_COVER_TRANSFORM)}
      >
        Reset view
      </Button>
    </div>
  )
}
