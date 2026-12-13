import { invoke } from '@tauri-apps/api/core'

type TitleBarCommand =
  | 'close'
  | 'is_maximized'
  | 'minimize'
  | 'set_decorations'
  | 'set_theme'
  | 'toggle_maximize'

// The general Window class pulls in APIs for secondary windows that the title bar doesn't use.
export function invokeTitleBarWindow<T = void>(
  command: TitleBarCommand,
  value?: boolean | 'dark' | 'light',
) {
  const label = 'main'
  return invoke<T>(`plugin:window|${command}`, value === undefined ? { label } : { label, value })
}
