import { useId } from 'react'
import { getBundledFileUrl } from '@/lib/assetUrls'

export function GildedSmokeArtwork() {
  const filterId = `gilded-smoke-ink-${useId()}`

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={960}
      height={960}
      viewBox="0 0 1254 1254"
      preserveAspectRatio="xMidYMax meet"
      className="pointer-events-none absolute inset-0 mx-auto size-full max-w-sm opacity-10 select-none dark:opacity-[0.14]"
    >
      <defs>
        <filter
          id={filterId}
          filterUnits="userSpaceOnUse"
          x={0}
          y={0}
          width={1254}
          height={1254}
          colorInterpolationFilters="sRGB"
        >
          {/* Plum ink has more red and blue than green. The gold does not. */}
          <feColorMatrix
            in="SourceGraphic"
            type="matrix"
            values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 -48 48 0 -0.65"
            result="blueOverGreen"
          />
          <feColorMatrix
            in="SourceGraphic"
            type="matrix"
            values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  28 -28 0 0 -0.65"
            result="redOverGreen"
          />
          <feComposite in="blueOverGreen" in2="redOverGreen" operator="in" result="plum" />
          {/* Protect the full die, including its antialiased edges. */}
          <feFlood x={398} y={387} width={451} height={495} floodColor="white" result="die" />
          <feComposite in="plum" in2="die" operator="out" result="inkMask" />
          {/* Center the source luminance so soft light carries its grain into the accent. */}
          <feColorMatrix
            in="SourceGraphic"
            type="matrix"
            values="0.64 2.15 0.22 0 0.02  0.64 2.15 0.22 0 0.02  0.64 2.15 0.22 0 0.02  0 0 0 1 0"
            result="grain"
          />
          <feFlood style={{ floodColor: 'var(--primary)' }} result="accent" />
          <feBlend in="grain" in2="accent" mode="soft-light" result="coloredGrain" />
          <feComposite in="coloredGrain" in2="inkMask" operator="in" result="paint" />
          <feComposite in="paint" in2="SourceGraphic" operator="atop" />
        </filter>
      </defs>
      <image
        width={1254}
        height={1254}
        href={getBundledFileUrl('assets/images/ui/build-ability-gilded-smoke.webp')}
        filter={`url(#${filterId})`}
      />
    </svg>
  )
}
