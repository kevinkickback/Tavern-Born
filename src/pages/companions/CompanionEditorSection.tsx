import type { ReactNode } from 'react'
import { WorkspacePaneHeader } from '@/components/workspace/WorkspacePaneHeader'

export function CompanionEditorSection({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  return (
    <section aria-label={title} className="companion-stat-section">
      <WorkspacePaneHeader title={title} />
      <div className="companion-stat-section-body">{children}</div>
    </section>
  )
}
