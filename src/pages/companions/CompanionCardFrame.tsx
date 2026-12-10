import { getCompanionOriginIcon } from '@/components/character/companionOrigin'
import { CardArtworkFade } from '@/components/ui/CardArtworkFade'
import type { CompanionCover, CompanionCoverId } from '@/lib/schema/companionCoverIds'
import type { PortraitTransform } from '@/types/character'
import { getCompanionCoverUrl, showAutomaticCoverOnError } from './companionCovers'

export function CompanionCardFrame({
  name,
  subtitle,
  manuallyAdded,
  cover,
  automatic,
  transform,
  imageAlt = '',
  sourceUnavailable,
}: {
  name: string
  subtitle: string
  manuallyAdded: boolean
  cover?: CompanionCover
  automatic?: CompanionCoverId
  transform?: PortraitTransform
  imageAlt?: string
  sourceUnavailable?: boolean
}) {
  const OriginIcon = getCompanionOriginIcon(manuallyAdded)
  return (
    <>
      {cover && (
        <>
          <span className="companion-roster-cover">
            <img
              src={getCompanionCoverUrl(cover)}
              alt={imageAlt}
              onError={(event) => showAutomaticCoverOnError(event.currentTarget, automatic)}
              loading={imageAlt ? 'eager' : 'lazy'}
              style={
                transform
                  ? {
                      transform: `translate(${(transform.panX / 360) * 100}%, ${(transform.panY / 240) * 100}%) scale(${transform.zoom / 100})`,
                    }
                  : undefined
              }
            />
          </span>
          <CardArtworkFade side="left" />
        </>
      )}
      <span className="companion-roster-card-text">
        <span className="companion-roster-card-name font-display" title={name}>
          {name}
        </span>
        <span className="companion-roster-card-source">
          <OriginIcon aria-hidden />
          <span aria-hidden={name === subtitle || undefined}>{subtitle}</span>
        </span>
        {sourceUnavailable && (
          <span className="companion-roster-card-status">Source unavailable</span>
        )}
      </span>
    </>
  )
}
