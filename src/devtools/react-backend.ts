import { activate, createBridge, initialize } from 'react-devtools-inline/backend'
import { type InspectorMessage, inspectorChannel, inspectorWall } from './react-channel'

function connectReactInspector() {
  const session = (window as Window & { __TB_REACT_INSPECTOR__?: string }).__TB_REACT_INSPECTOR__
  if (!session) return

  initialize(window)
  const channel = inspectorChannel(session)
  const backend = crypto.randomUUID()
  let bridge: ReturnType<typeof createBridge> | undefined

  function announce() {
    channel.postMessage({ type: 'backend-ready', backend } satisfies InspectorMessage)
  }

  channel.addEventListener('message', ({ data }: MessageEvent<InspectorMessage>) => {
    if (data.type === 'discover') announce()
    if (data.type === 'connect' && data.backend === backend) {
      bridge?.shutdown()
      bridge = createBridge(window, inspectorWall(channel, data.connection))
      activate(window, { bridge })
    }
  })
  announce()
}

connectReactInspector()
