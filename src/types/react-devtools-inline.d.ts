declare module 'react-devtools-inline/backend' {
  export function initialize(target: Window): void
  export function createBridge(
    target: Window,
    wall: ReturnType<typeof import('../devtools/react-channel').inspectorWall>,
  ): { shutdown(): void }
  export function activate(
    target: Window,
    options: { bridge: ReturnType<typeof createBridge> },
  ): void
}

declare module 'react-devtools-inline/frontend' {
  export function createBridge(
    target: Window,
    wall: ReturnType<typeof import('../devtools/react-channel').inspectorWall>,
  ): { shutdown(): void }
  export function createStore(bridge: ReturnType<typeof createBridge>): object
  export function initialize(
    target: Window,
    options: { bridge: ReturnType<typeof createBridge>; store: ReturnType<typeof createStore> },
  ): import('react').ComponentType<{ showTabBar: boolean }>
}
