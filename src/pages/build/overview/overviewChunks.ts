import { createProgressiveChunk } from '@/hooks/ui/createProgressiveChunk'

export const useOverviewSections = createProgressiveChunk(() => import('./OverviewSections'))
