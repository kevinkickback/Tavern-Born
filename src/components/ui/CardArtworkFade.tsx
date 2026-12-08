export function CardArtworkFade({ side }: { side: 'left' | 'right' }) {
  return (
    <span
      aria-hidden
      data-slot="card-artwork-fade"
      className="pointer-events-none absolute inset-0"
      style={side === 'left' ? { transform: 'scaleX(-1)' } : undefined}
    >
      <span className="absolute inset-y-0 right-0 w-[84%] bg-gradient-to-l from-card/98 via-card/75 to-transparent" />
      <span className="absolute inset-y-0 right-0 w-[64%] bg-gradient-to-l from-card/99 via-card/88 to-transparent" />
      <span className="absolute inset-y-0 right-0 w-[30%] bg-gradient-to-l from-card via-card/99 to-transparent" />
    </span>
  )
}
