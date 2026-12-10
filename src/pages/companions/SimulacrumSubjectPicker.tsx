import { useRef, useState } from 'react'
import { SelectionModal } from '@/components/modals/SelectionModal'
import { Button } from '@/components/ui/button'
import {
  canCaptureSavedCompanionSubject,
  captureSavedCompanionSubject,
} from '@/lib/character/characterCompanionSnapshot'
import { getTotalCharacterLevel } from '@/lib/characterUtils'
import type { CompanionSnapshot } from '@/lib/schema/customCompanionSchema'
import { useCharacterStore } from '@/store/characterStore'
import { toast } from '@/store/notificationToast'
import type { GameData } from '@/types/5etools'
import type { Character } from '@/types/character'

function subjectDetails(character: Character) {
  return [
    character.race,
    `Level ${getTotalCharacterLevel(character)}`,
    character.classProgression.map(({ name }) => name).join(' / '),
  ]
    .filter(Boolean)
    .join(' · ')
}

export function SimulacrumSubjectPicker({
  sourceData,
  spellSource,
  savedName,
  selectedId,
  onSelect,
}: {
  sourceData: GameData | null
  spellSource: string
  savedName?: string
  selectedId?: string
  onSelect: (id: string, snapshot: CompanionSnapshot) => void
}) {
  const characters = useCharacterStore((state) => state.characters)
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const subjects = open
    ? characters.filter((character) => canCaptureSavedCompanionSubject(character, sourceData))
    : []
  return (
    <>
      <Button ref={trigger} variant="outline" type="button" onClick={() => setOpen(true)}>
        {savedName ? `${savedName} · Saved character` : 'Choose saved character'}
      </Button>
      {open && (
        <SelectionModal
          open
          onOpenChange={setOpen}
          returnFocusRef={trigger}
          title="Choose a saved character"
          selectionHint="Choose a saved Beast or Humanoid. Its statistics are copied for the companion sheet."
          items={subjects}
          getItemId={(item) => item.id}
          getItemLabel={(item) => `${item.name} · ${subjectDetails(item)}`}
          matchItem={(item, search) =>
            `${item.name} ${subjectDetails(item)}`.toLowerCase().includes(search.toLowerCase())
          }
          renderCard={(item) => (
            <div>
              <strong>{item.name}</strong>
              <p>{subjectDetails(item)}</p>
            </div>
          )}
          categories={[{ key: 'subject', label: 'Subject', max: 1, test: () => true }]}
          initialSelectedIds={selectedId ? [selectedId] : undefined}
          swapOnLimit
          closeOnConfirm={false}
          getConfirmationError={(ids) => (ids.size === 1 ? undefined : 'Select one character.')}
          onConfirm={(_, [item]) => {
            if (!item) return
            const snapshot = captureSavedCompanionSubject(item, sourceData, spellSource)
            if (!snapshot) {
              toast.error('This character’s statistics could not be copied.')
              return
            }
            onSelect(item.id, snapshot)
            setOpen(false)
          }}
        />
      )}
    </>
  )
}
