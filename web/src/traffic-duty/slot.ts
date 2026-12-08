export function createDutyConnection(send: (msg: object) => void, online: () => boolean) {
  let deadline = 0
  let sequence = 0
  let pending: ((reason: string) => void) | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let onLost: (() => void) | undefined
  function finish(reason: string) {
    clearTimeout(timer)
    const reply = pending
    pending = undefined
    reply?.(reason)
  }
  function leave() {
    if (online() && (pending || onLost)) send({t: 'duty', op: 'leave'})
    onLost = undefined
    finish('上岗申请已取消')
  }
  return {
    remaining: () => Math.max(0, Math.ceil((deadline - performance.now()) / 1000)),
    claim(lost: () => void): Promise<string> {
      if (!online() || pending) return Promise.resolve('联机尚未就绪')
      onLost = lost
      return new Promise(resolve => {
        pending = resolve
        timer = setTimeout(leave, 8000)
        send({t: 'duty', op: 'claim', seq: ++sequence})
      })
    },
    receive(msg: {now: number; until: number; result: string; held: boolean; seq?: number}) {
      deadline = performance.now() + Math.max(0, msg.until - msg.now)
      if (msg.result === 'status') {
        if (!pending && !msg.held && onLost) {
          const lost = onLost
          onLost = undefined
          lost()
        } else if (!pending && msg.held && !onLost) send({t: 'duty', op: 'leave'})
        return
      }
      if (!pending || msg.seq !== sequence) return
      if (msg.result !== 'granted') onLost = undefined
      finish(msg.result === 'granted' ? '' : msg.result === 'busy' ? '岗位已有人' : '上岗冷却中')
    },
    leave,
    interrupted() {
      if (pending) onLost = undefined
      finish('联机已断开')
    },
    disconnect() {
      const lost = onLost
      onLost = undefined
      finish('联机已断开')
      deadline = 0
      lost?.()
    },
  }
}
