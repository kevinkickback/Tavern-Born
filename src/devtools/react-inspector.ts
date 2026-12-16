import { createElement } from 'react'
import { createBridge, createStore, initialize } from 'react-devtools-inline/frontend'
import { createRoot } from 'react-dom/client'
import { type InspectorMessage, inspectorChannel, inspectorWall } from './react-channel'

const session = window.location.hash.slice(1)
const container = document.getElementById('root')
if (container && session) {
  const root = createRoot(container)
  const channel = inspectorChannel(session)
  let connectedBackend: string | undefined

  channel.addEventListener('message', ({ data }: MessageEvent<InspectorMessage>) => {
    if (data.type !== 'backend-ready' || data.backend === connectedBackend) return
    if (connectedBackend) {
      // A full app reload creates a new React tree. Reset the inspector's stores and bridge.
      window.location.reload()
      return
    }
    connectedBackend = data.backend
    const connection = crypto.randomUUID()
    const bridge = createBridge(window, inspectorWall(channel, connection))
    const store = createStore(bridge)
    const DevTools = initialize(window, { bridge, store })
    root.render(createElement(DevTools, { key: connection, showTabBar: true }))
    channel.postMessage({
      type: 'connect',
      backend: connectedBackend,
      connection,
    } satisfies InspectorMessage)
  })
  channel.postMessage({ type: 'discover' } satisfies InspectorMessage)
}
