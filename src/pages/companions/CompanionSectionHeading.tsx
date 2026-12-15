import type { ReactNode } from 'react'

export function CompanionSectionHeading({
  as: Heading = 'h4',
  id,
  step,
  children,
}: {
  as?: 'h2' | 'h3' | 'h4' | 'h5'
  id?: string
  step?: boolean
  children: ReactNode
}) {
  return (
    <Heading
      id={id}
      className="companion-section-heading"
      data-active-step-heading={step ? '' : undefined}
      tabIndex={step ? -1 : undefined}
    >
      {children}
    </Heading>
  )
}
