import { Button } from '@/components/ui/button'
import { ImageFramingSliders } from '@/components/ui/ImageFramingSliders'
import { WorkspacePaneHeader } from '@/components/workspace/WorkspacePaneHeader'
import type { CompanionCover, CompanionCoverId } from '@/lib/schema/companionCoverIds'
import type { PortraitTransform } from '@/types/character'
import { CompanionCardFrame } from './CompanionCardFrame'
import { DEFAULT_COMPANION_COVER_TRANSFORM } from './companionCovers'

export function CompanionCoverPreview({
  name,
  subtitle,
  cover,
  automatic,
  transform,
  uploading,
  onTransformChange,
}: {
  name: string
  subtitle: string
  cover?: CompanionCover
  automatic: CompanionCoverId
  transform: PortraitTransform
  uploading: boolean
  onTransformChange: (transform: PortraitTransform) => void
}) {
  return (
    <aside className="companion-add-preview">
      <WorkspacePaneHeader title="Cover preview" className="companion-add-pane-heading" />
      <div className="companion-roster-card companion-preview-card">
        <CompanionCardFrame
          name={name}
          subtitle={subtitle}
          cover={cover ?? automatic}
          automatic={automatic}
          transform={transform}
          imageAlt="Selected companion cover"
        />
      </div>
      <WorkspacePaneHeader title="Adjust cover" className="companion-add-pane-heading" />
      <ImageFramingSliders
        value={transform}
        disabled={uploading}
        onChange={(updates) => onTransformChange({ ...transform, ...updates })}
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="w-full"
        onClick={() => onTransformChange(DEFAULT_COMPANION_COVER_TRANSFORM)}
      >
        Reset view
      </Button>
    </aside>
  )
}
