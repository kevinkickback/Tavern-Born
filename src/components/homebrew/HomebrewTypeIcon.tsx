import {
  Backpack,
  type Books,
  Brain,
  ListChecks,
  MagicWand,
  Medal,
  PawPrint,
  Person,
  Scroll,
  Shield,
  Sparkle,
  TreeStructure,
  UsersThree,
} from '@phosphor-icons/react'
import type { EditorFamily } from '@/lib/homebrew/editorDraft'

const icons = {
  monster: PawPrint,
  psionic: Brain,
  spell: Sparkle,
  item: Backpack,
  feat: Medal,
  background: Scroll,
  race: Person,
  subrace: UsersThree,
  class: Shield,
  subclass: TreeStructure,
  optionalfeature: ListChecks,
  magicvariant: MagicWand,
} satisfies Record<EditorFamily, typeof Books>

export function HomebrewTypeIcon({
  family,
  className,
}: {
  family: EditorFamily
  className?: string
}) {
  const Icon = icons[family]
  return <Icon aria-hidden className={className} />
}
