// 查询只覆盖主场景渲染命令。保留帧号，延迟回收，无法计时的帧不补零。
export function renderTimer(gl: WebGL2RenderingContext, publish: (frame: number, ms: number) => void) {
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2')
  if (!ext) return null
  const pending: {query: WebGLQuery; frame: number}[] = []
  let active: WebGLQuery | null = null
  function clear() {
    if (!gl.isContextLost()) for (const item of pending) gl.deleteQuery(item.query)
    pending.length = 0
  }
  return {
    begin() {
      if (gl.isContextLost()) return
      // 先轮询再检查容量，否则队满时无法恢复。
      if (gl.getParameter(ext.GPU_DISJOINT_EXT)) {
        clear()
        return
      }
      while (pending.length && gl.getQueryParameter(pending[0].query, gl.QUERY_RESULT_AVAILABLE)) {
        const item = pending[0]
        pending.shift()
        const ns = gl.getQueryParameter(item.query, gl.QUERY_RESULT)
        gl.deleteQuery(item.query)
        if (Number.isFinite(ns)) publish(item.frame, ns / 1e6)
      }
      if (pending.length >= 6 || gl.getQuery(ext.TIME_ELAPSED_EXT, gl.CURRENT_QUERY)) return
      active = gl.createQuery()
      if (active) gl.beginQuery(ext.TIME_ELAPSED_EXT, active)
    },
    end(frame: number) {
      if (!active) return
      if (!gl.isContextLost()) {
        gl.endQuery(ext.TIME_ELAPSED_EXT)
        pending.push({query: active, frame})
      }
      active = null
    },
    clear,
  }
}
