import { Fragment } from 'react'
import { Section } from '@/components/workspace'

interface Shortcut {
  action: string
  keys: string[]
}

const navigation: Shortcut[] = [
  { action: 'Move to the next control', keys: ['Tab'] },
  { action: 'Move to the previous control', keys: ['Shift + Tab'] },
  { action: 'Open a focused link', keys: ['Enter'] },
  { action: 'Activate a focused action such as Save or Cancel', keys: ['Enter', 'Space'] },
  { action: 'Move between horizontal tabs', keys: ['Left Arrow', 'Right Arrow'] },
  { action: 'Jump to the first tab', keys: ['Home'] },
  { action: 'Jump to the last tab', keys: ['End'] },
  { action: 'Move through menu items or suggestions', keys: ['Up Arrow', 'Down Arrow'] },
  { action: 'Choose the highlighted item', keys: ['Enter'] },
  { action: 'Dismiss an open menu or dismissible dialog', keys: ['Escape'] },
]

const rulePreviews: Shortcut[] = [
  { action: 'Pin a focused rule reference', keys: ['Enter', 'Space'] },
  { action: 'Move a pinned preview with its Move control focused', keys: ['Arrow keys'] },
  { action: 'Move in smaller steps with the Move control focused', keys: ['Shift + Arrow keys'] },
  { action: 'Dismiss the active rules preview', keys: ['Escape'] },
]

const optionsPane: Shortcut[] = [
  { action: 'Make the pane taller', keys: ['Up Arrow'] },
  { action: 'Make the pane shorter', keys: ['Down Arrow'] },
  { action: 'Set the minimum height', keys: ['Home'] },
  { action: 'Set the maximum height', keys: ['End'] },
  { action: 'Restore automatic sizing', keys: ['Enter'] },
]

function ShortcutList({ shortcuts }: { shortcuts: Shortcut[] }) {
  return (
    <dl className="divide-y divide-border-subtle">
      {shortcuts.map(({ action, keys }) => (
        <div
          key={action}
          className="grid gap-x-4 gap-y-1 py-2 @min-[28rem]:grid-cols-[minmax(0,1fr)_auto]"
        >
          <dt>{action}</dt>
          <dd className="flex flex-wrap items-center gap-1.5">
            {keys.map((key, index) => (
              <Fragment key={key}>
                {index > 0 && <span className="text-xs text-muted-foreground">or</span>}
                <kbd className="rounded border border-border-subtle bg-surface-raised px-1.5 whitespace-nowrap">
                  {key}
                </kbd>
              </Fragment>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  )
}

export function KeyboardShortcutsPanel() {
  return (
    <Section title="Keyboard Shortcuts" className="@container pt-0">
      <div className="space-y-5">
        <div>
          <h3 className="mb-1 font-semibold">Navigation</h3>
          <ShortcutList shortcuts={navigation} />
        </div>
        <div>
          <h3 className="mb-1 font-semibold">Rules previews</h3>
          <ShortcutList shortcuts={rulePreviews} />
        </div>
        <div>
          <h3 className="mb-1 font-semibold">Options pane</h3>
          <p className="text-muted-foreground">With the pane’s Resize control focused.</p>
          <ShortcutList shortcuts={optionsPane} />
        </div>
        <div>
          <h3 className="mb-1 font-semibold">macOS</h3>
          <p>
            <kbd>Enter</kbd> may be labeled <kbd>Return</kbd>. On compact Apple keyboards, use{' '}
            <kbd>Fn + Left Arrow</kbd> for <kbd>Home</kbd> and <kbd>Fn + Right Arrow</kbd> for{' '}
            <kbd>End</kbd>.
          </p>
          <p className="mt-2">
            If <kbd>Tab</kbd> skips controls, check <strong>Keyboard navigation</strong> under{' '}
            <strong>System Settings</strong> → <strong>Keyboard</strong>.
          </p>
        </div>
      </div>
    </Section>
  )
}
