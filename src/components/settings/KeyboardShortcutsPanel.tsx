import { FilePdf, FloppyDisk, UserPlus } from '@phosphor-icons/react'
import { Fragment } from 'react'
import { cn } from '@/lib/utils'

interface Shortcut {
  action: string
  keys: string[]
}

const desktopShortcuts = [
  {
    action: 'Save current draft',
    scope: 'When the active character has changes',
    key: 'S',
    icon: FloppyDisk,
  },
  {
    action: 'Open Character Creator',
    scope: 'From any page in the desktop app',
    key: 'N',
    icon: UserPlus,
  },
  {
    action: 'Export character sheet PDF',
    scope:
      'With an active character, opens Character Sheet and focuses Generate preview. On a ready preview, opens Save PDF.',
    key: 'P',
    icon: FilePdf,
  },
]

const focusAndActivation: Shortcut[] = [
  { action: 'Move to the next control', keys: ['Tab'] },
  { action: 'Move to the previous control', keys: ['Shift + Tab'] },
  { action: 'Open a focused link', keys: ['Enter'] },
  { action: 'Activate a focused action such as Save or Cancel', keys: ['Enter', 'Space'] },
  { action: 'Dismiss an open menu or dismissible dialog', keys: ['Escape'] },
]

const tabsAndMenus: Shortcut[] = [
  { action: 'Move between horizontal tabs', keys: ['Left Arrow', 'Right Arrow'] },
  { action: 'Jump to the first tab', keys: ['Home'] },
  { action: 'Jump to the last tab', keys: ['End'] },
  { action: 'Move through menu items or suggestions', keys: ['Up Arrow', 'Down Arrow'] },
  { action: 'Choose the highlighted item', keys: ['Enter'] },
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

function Keycap({ children, className }: { children: string; className?: string }) {
  return (
    <kbd
      className={cn(
        'inline-flex min-h-6 items-center justify-center rounded-md border border-border-subtle border-b-2 bg-surface-raised px-1.5 font-mono text-xs leading-none whitespace-nowrap',
        className,
      )}
    >
      {children}
    </kbd>
  )
}

function ShortcutList({ shortcuts }: { shortcuts: Shortcut[] }) {
  return (
    <dl className="divide-y divide-border-subtle">
      {shortcuts.map(({ action, keys }) => (
        <div
          key={action}
          className="grid items-baseline gap-x-3 gap-y-1.5 py-2.5 @min-[26rem]:grid-cols-[minmax(0,1fr)_auto]"
        >
          <dt>{action}</dt>
          <dd className="flex flex-wrap items-center gap-1 @min-[26rem]:justify-end">
            {keys.map((key, index) => (
              <Fragment key={key}>
                {index > 0 && <span className="text-xs text-muted-foreground">or</span>}
                <Keycap>{key}</Keycap>
              </Fragment>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  )
}

export function KeyboardShortcutsPanel() {
  const modifier = window.electronAPI?.platform === 'darwin' ? 'Command' : 'Ctrl'

  return (
    <div className="@container space-y-8">
      <section className="space-y-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">Keyboard Shortcuts</h2>
          <p className="mt-1 text-muted-foreground">
            In the desktop app, use <kbd>Ctrl</kbd> on Windows and Linux or <kbd>Command</kbd> on
            Mac.
          </p>
        </div>
        <dl className="grid divide-y divide-border-subtle overflow-hidden rounded-lg border border-border-subtle border-l-2 border-l-primary bg-surface-raised @min-[37rem]:grid-cols-3 @min-[37rem]:divide-x @min-[37rem]:divide-y-0">
          {desktopShortcuts.map(({ action, scope, key, icon: Icon }) => (
            <div key={action} className="flex min-w-0 flex-col gap-3 px-3 py-3.5 @min-[37rem]:p-5">
              <dt className="flex items-center gap-2 font-medium">
                <Icon aria-hidden className="size-4 shrink-0 text-primary" />
                <span>{action}</span>
              </dt>
              <dd className="space-y-2">
                <p className="text-xs text-muted-foreground">{scope}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <Keycap className="min-h-9 min-w-12 border-border-strong bg-background px-2.5 font-semibold">
                    {modifier}
                  </Keycap>
                  <span className="text-muted-foreground">+</span>
                  <Keycap className="min-h-9 min-w-9 border-primary/30 bg-primary/10 text-sm font-semibold text-primary">
                    {key}
                  </Keycap>
                </div>
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="space-y-4 border-t border-border-subtle pt-5">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">Keyboard Navigation</h2>
          <p className="mt-1 text-muted-foreground">
            On the first Tab, choose <strong>Skip to main content</strong> to bypass the navigation.
          </p>
        </div>
        <div className="grid gap-x-7 gap-y-5 @min-[42rem]:grid-cols-2">
          <div>
            <h3 className="mb-1 border-b border-border-strong pb-2 font-semibold">
              Focus and activation
            </h3>
            <ShortcutList shortcuts={focusAndActivation} />
          </div>
          <div>
            <h3 className="mb-1 border-b border-border-strong pb-2 font-semibold">
              Tabs and menus
            </h3>
            <ShortcutList shortcuts={tabsAndMenus} />
          </div>
          <div>
            <h3 className="mb-1 border-b border-border-strong pb-2 font-semibold">
              Rules previews
            </h3>
            <ShortcutList shortcuts={rulePreviews} />
          </div>
          <div>
            <h3 className="mb-1 border-b border-border-strong pb-2 font-semibold">Options pane</h3>
            <p className="pt-1 pb-1 text-muted-foreground">
              On the Class page, Tab to reveal <strong>Jump to Class Options</strong> and press
              Enter to reach the level filter. The following keys work with the pane’s Resize
              control focused.
            </p>
            <ShortcutList shortcuts={optionsPane} />
          </div>
        </div>
        <div className="space-y-2 border-t border-border-subtle pt-4">
          <h3 className="font-semibold">macOS</h3>
          <p>
            <kbd>Enter</kbd> may be labeled <kbd>Return</kbd>. On compact Apple keyboards, use{' '}
            <kbd>Fn + Left Arrow</kbd> for <kbd>Home</kbd> and <kbd>Fn + Right Arrow</kbd> for{' '}
            <kbd>End</kbd>.
          </p>
          <p>
            If <kbd>Tab</kbd> skips controls, check <strong>Keyboard navigation</strong> under{' '}
            <strong>System Settings</strong> → <strong>Keyboard</strong>.
          </p>
        </div>
      </section>
    </div>
  )
}
