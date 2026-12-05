// IDOK-501 存档点面板：工具册页一个「存档」入口，打开是宣纸册（复用 .book 盒）。
// 记录过的点一行一条：设为重生点（「用」）、传送到存档点（「回」）、删除（「×」，留墓碑）。
import {
  clearCheckpoints,
  getActiveSaveSnapshot,
  recordCheckpoint,
  setActiveCheckpoint,
  type CheckpointRecord,
} from '../game/save'
import {checkpointById, checkpoints, checkpointGlyph, checkpointName} from '../../../lib/checkpoints'
import {registerPageUI} from '../capture-page'

export interface CheckpointUi {
  open(): void
  close(): void
  readonly isOpen: boolean
}

const time = (at: number) => {
  const d = new Date(at)
  return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function mountCheckpointPanel(): CheckpointUi {
  const sheet = document.createElement('section')
  sheet.className = 'book checkpoint-book'
  sheet.hidden = true
  sheet.setAttribute('role', 'dialog')
  sheet.setAttribute('aria-label', '存档点')
  document.body.append(sheet)
  registerPageUI(sheet)

  const records = (): CheckpointRecord[] => getActiveSaveSnapshot().checkpoints.records
  const activeId = (): string | null => getActiveSaveSnapshot().checkpoints.activeId

  function render() {
    const list = records()
    const active = activeId()
    const where = active ? checkpointName(active) : '最近的平地'
    const head = `<header><h2>存档点</h2><p>走进城里的石碑自动记录 · 已存 <b>${list.length}</b> / ${checkpoints.length} 处 · 复位会回到<b>${where}</b></p><button class="card-close" aria-label="关闭">×</button></header>`
    const rows = list
      .map(r => {
        const def = checkpointById.get(r.id)
        const isActive = active === r.id
        const use = isActive ? '' : `<button data-use="${r.id}" title="设为重生点">用</button>`
        const label = checkpointName(r.id)
        return `<li class="${isActive ? 'active' : ''}"><div class="card-seal done">${checkpointGlyph(r.id)}</div>
        <div><h3>${label}</h3><p>${def ? `${def.region} · ` : ''}${time(r.at)}${isActive ? ' · 重生点' : ''}</p></div>
        ${use}<button data-go="${r.id}" title="传送到这个存档点" aria-label="传送到${label}">回</button>
        <button data-del="${r.id}" title="删除这个存档点" aria-label="删除${label}">×</button></li>`
      })
      .join('')
    const empty = list.length
      ? ''
      : `<li class="none"><div class="card-seal">存</div><div><h3>还没有存档点</h3><p>走到亮着石碑的地方（中心广场、象鼻山、桂林站…）自动记录，之后随时回来。</p></div></li>`
    sheet.innerHTML =
      `${head}<ol>${rows}${empty}</ol>` +
      `<div class="book-docks checkpoints-hint" role="group" aria-label="提示"><span>靠近石碑 6 m 自动存；「回」走联机合法传送通道落地，桌面和手机都可点。</span></div>`
    sheet.querySelector<HTMLButtonElement>('.card-close')!.onclick = close
    for (const b of Array.from(sheet.querySelectorAll<HTMLButtonElement>('[data-use]'))) {
      b.onclick = () => {
        setActiveCheckpoint(b.dataset.use!)
        render()
      }
    }
    for (const b of Array.from(sheet.querySelectorAll<HTMLButtonElement>('[data-del]'))) {
      b.onclick = () => {
        clearCheckpoints(b.dataset.del!)
        render()
      }
    }
    for (const b of Array.from(sheet.querySelectorAll<HTMLButtonElement>('[data-go]'))) {
      b.onclick = () => {
        const id = b.dataset.go!
        close()
        // 「回」= 传送过去，并把该点设为活跃（重进与复位落这里）。
        if (!setActiveCheckpoint(id)) recordCheckpoint(id)
        window.dispatchEvent(new CustomEvent('glol:checkpoint-go', {detail: {id}}))
      }
    }
  }

  let closeTimer = 0
  function open() {
    // 关掉的动画还在走时又打开：必须取消那次延时隐藏，否则面板会「开一下又自己收回去」。
    clearTimeout(closeTimer)
    render()
    sheet.hidden = false
    // 先让浏览器排一次版（hidden → visible 的样式要落地），再加 show 类，过渡动画才不会被跳过。
    // 不用 requestAnimationFrame：低帧率 / 后台标签页里 rAF 会被节流，面板可能十几秒才出来。
    void sheet.offsetWidth
    sheet.classList.add('show')
  }
  function close() {
    sheet.classList.remove('show')
    clearTimeout(closeTimer)
    closeTimer = window.setTimeout(() => {
      if (!sheet.classList.contains('show')) sheet.hidden = true
    }, 260)
  }
  return {
    open,
    close,
    // 以 `show` 类为准，而不是 `hidden`：关闭有 260 ms 的淡出动画，`hidden` 要到动画结束才置回，
    // 这期间再点入口会「又关一次」而打不开（toggle 判断要看真实可见态）。
    get isOpen() {
      return sheet.classList.contains('show')
    },
  }
}
