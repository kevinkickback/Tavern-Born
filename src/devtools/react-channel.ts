export type InspectorMessage =
  | { type: 'discover' }
  | { type: 'backend-ready'; backend: string }
  | { type: 'connect'; backend: string; connection: string }
  | { type: 'bridge'; connection: string; event: string; payload: unknown }

export function inspectorChannel(session: string) {
  return new BroadcastChannel(`tavern-born-react-inspector:${session}`)
}

export function inspectorWall(channel: BroadcastChannel, connection: string) {
  return {
    listen(listener: (message: { event: string; payload: unknown }) => void) {
      const receive = ({ data }: MessageEvent<InspectorMessage>) => {
        if (data.type === 'bridge' && data.connection === connection) listener(data)
      }
      channel.addEventListener('message', receive)
      return () => channel.removeEventListener('message', receive)
    },
    send(event: string, payload: unknown) {
      channel.postMessage({ type: 'bridge', connection, event, payload } satisfies InspectorMessage)
    },
  }
}
