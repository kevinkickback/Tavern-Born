import type { PreviewBounds, PreviewPosition } from '@/lib/overlayPosition'
import type { RecursiveLookup } from '@/lib/renderer/recursiveTooltip'
import type { Creature5e } from '@/types/5etools'
import type { PreviewSpell } from './SpellPreviewContent'

export type RulesPreviewDescriptor =
  | {
      key: string
      kind: 'generic'
      title: string
      subtitle?: string
      html?: string
      creature?: Creature5e
      recursiveLookup: RecursiveLookup
    }
  | {
      key: string
      kind: 'spell'
      title: string
      spell: PreviewSpell
      sourceContext?: string
      recursiveLookup: RecursiveLookup
    }

export interface TransientRulesPreview {
  id: string
  parentId: string | null
  anchor: HTMLElement | null
  anchorBounds: PreviewBounds
  descriptor: RulesPreviewDescriptor
  // The initial trigger may leave the rolling chain before it unmounts.
  origin?: RulesPreviewDescriptor
  placement: 'top-start' | 'right-start'
  position: PreviewPosition
  sourceElement: HTMLElement | null
  positionLocked: boolean
}

interface PinnedRulesPreview {
  descriptor: RulesPreviewDescriptor
  position: PreviewPosition
}

export interface RulesPreviewState {
  pinned: PinnedRulesPreview | null
  chain: TransientRulesPreview[]
}

export type RulesPreviewAction =
  | { type: 'open-root'; preview: TransientRulesPreview }
  | { type: 'open-child'; parentId: string; preview: TransientRulesPreview }
  | { type: 'move-preview'; id: string; position: PreviewPosition }
  | { type: 'close-chain' }
  | { type: 'dismiss-descriptor'; descriptor: RulesPreviewDescriptor }
  | { type: 'close-from'; id: string }
  | { type: 'close-descendants'; parentId: string }
  | { type: 'close-newest' }
  | { type: 'pin'; preview: PinnedRulesPreview }
  | { type: 'move-pinned'; position: PreviewPosition }
  | { type: 'unpin'; preview: TransientRulesPreview }
  | { type: 'close-pinned' }
  | { type: 'close-all' }

export const initialRulesPreviewState: RulesPreviewState = {
  pinned: null,
  chain: [],
}

export function rulesPreviewReducer(
  state: RulesPreviewState,
  action: RulesPreviewAction,
): RulesPreviewState {
  switch (action.type) {
    case 'open-root':
      return {
        ...state,
        chain: [action.preview],
      }
    case 'open-child': {
      if (action.parentId === 'rules-preview-pinned') {
        const existingSlot = state.chain[0]
        const preview = { ...action.preview, origin: state.pinned?.descriptor }
        return {
          ...state,
          chain: [
            existingSlot
              ? {
                  ...preview,
                  id: existingSlot.id,
                  anchor: null,
                  anchorBounds: existingSlot.anchorBounds,
                  position: existingSlot.position,
                  positionLocked: true,
                }
              : preview,
          ],
        }
      }
      const parentIndex = state.chain.findIndex((preview) => preview.id === action.parentId)
      if (parentIndex < 0) return state
      const parent = {
        ...state.chain[parentIndex],
        origin: state.chain[0]?.origin ?? state.chain[0]?.descriptor,
        parentId: null,
        anchor: null,
        positionLocked: true,
      }
      const reusableSlot = state.chain.find((preview) => preview.id !== parent.id)
      const child = reusableSlot
        ? {
            ...action.preview,
            id: reusableSlot.id,
            anchor: null,
            anchorBounds: reusableSlot.anchorBounds,
            position: reusableSlot.position,
            positionLocked: true,
          }
        : action.preview
      return { ...state, chain: [parent, child] }
    }
    case 'move-preview': {
      const index = state.chain.findIndex((preview) => preview.id === action.id)
      if (index < 0) return state
      const current = state.chain[index]
      if (
        current.position.left === action.position.left &&
        current.position.top === action.position.top
      ) {
        return state
      }
      const chain = [...state.chain]
      chain[index] = { ...current, position: action.position }
      return { ...state, chain }
    }
    case 'close-chain':
      return state.chain.length > 0 ? { ...state, chain: [] } : state
    case 'dismiss-descriptor': {
      const pinned = state.pinned?.descriptor === action.descriptor ? null : state.pinned
      const index =
        state.chain[0]?.origin === action.descriptor
          ? 0
          : state.chain.findIndex((preview) => preview.descriptor === action.descriptor)
      if (index < 0 && pinned === state.pinned) return state
      return { pinned, chain: index < 0 ? state.chain : state.chain.slice(0, index) }
    }
    case 'close-from': {
      const index = state.chain.findIndex((preview) => preview.id === action.id)
      return index >= 0 ? { ...state, chain: state.chain.slice(0, index) } : state
    }
    case 'close-descendants': {
      if (action.parentId === 'rules-preview-pinned') {
        return state.pinned && state.chain[0]?.origin === state.pinned.descriptor
          ? { ...state, chain: [] }
          : state
      }
      const parentIndex = state.chain.findIndex((preview) => preview.id === action.parentId)
      if (parentIndex < 0 || parentIndex === state.chain.length - 1) return state
      return { ...state, chain: state.chain.slice(0, parentIndex + 1) }
    }
    case 'close-newest':
      return state.chain.length > 0 ? { ...state, chain: state.chain.slice(0, -1) } : state
    case 'pin':
      return { pinned: action.preview, chain: [] }
    case 'move-pinned':
      if (!state.pinned) return state
      if (
        state.pinned.position.left === action.position.left &&
        state.pinned.position.top === action.position.top
      ) {
        return state
      }
      return { ...state, pinned: { ...state.pinned, position: action.position } }
    case 'unpin':
      return { pinned: null, chain: [action.preview] }
    case 'close-pinned':
      return state.pinned ? { ...state, pinned: null } : state
    case 'close-all':
      return initialRulesPreviewState
  }
}
