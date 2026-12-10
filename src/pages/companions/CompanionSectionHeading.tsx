import type { ReactNode } from 'react'

export function CompanionSectionHeading({
  as: Heading = 'h4',
  step,
  children,
}: {
  as?: 'h2' | 'h3' | 'h4' | 'h5'
  step?: boolean
  children: ReactNode
}) {
  return (
    <Heading
      className="companion-section-heading"
      data-active-step-heading={step ? '' : undefined}
      tabIndex={step ? -1 : undefined}
    >
      {children}
    </Heading>
  )
}
