// Keep the normal path synchronous. Never drop individual roster events on overload.
const LIMIT = 1024,
  BYTE_LIMIT = 4 * 1024 * 1024
type Entry = {event: MessageEvent; at: number; size: number}
export function orderedInbox(handle: (event: MessageEvent, at: number) => void | Promise<void>, overflow: () => void) {
  const queue: (Entry | undefined)[] = []
  let head = 0,
    count = 0,
    bytes = 0,
    waiting = false,
    closed = false
  function close() {
    closed = true
    queue.length = 0
    count = bytes = 0
  }
  function resume() {
    waiting = false
    while (!closed && !waiting && count) {
      const entry = queue[head]
      if (!entry) throw new Error('Missing queued message')
      queue[head] = undefined
      head = (head + 1) % LIMIT
      count--
      bytes -= entry.size
      dispatch(entry.event, entry.at)
    }
  }
  function dispatch(event: MessageEvent, at: number) {
    const pending = handle(event, at)
    if (pending) {
      waiting = true
      void pending.then(resume, resume)
    }
  }
  function push(event: MessageEvent, at = performance.now()) {
    if (closed) return
    if (!waiting) return dispatch(event, at)
    const data = event.data
    const size = typeof data === 'string' ? data.length * 2 : (data.byteLength ?? data.size)
    if (count >= LIMIT || bytes + size > BYTE_LIMIT) {
      close()
      overflow()
      return
    }
    queue[(head + count) % LIMIT] = {event, at, size}
    count++
    bytes += size
  }
  return {push, close}
}
