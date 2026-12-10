import './pass-card.css'
import {currentAvatar} from '../walk/character'
import {defaultAvatar, type Avatar} from '../../../lib/avatar'
import {cardUrl} from '../citizen/items'
import {bindCardFlip, formatPassDate, PASS_BACK_ART} from '../citizen/pass-art'
import {PASS_NAME} from './pass'

/**
 * 角色卡 / Guilin Pass（IDOK-1121）：
 *   - mode='claim'（默认，机场柜台初次领卡）：递出 → 盖印 → 翻面看背面 → 点「确认」收进物品栏。
 *   - mode='view'（从滚轮物品栏随时掏出查看）：立即可翻面与收起，登录玩家可直接更新卡面头像或打开扫码页。
 * 正面只有头像、昵称、注册日期、卡号。只用 CSS 过渡，不自开动画循环；头像拍完舞台和它的 WebGL 上下文立即释放。
 */
export interface PassCardInfo {
  uid?: number
  nickname?: string
  /** 异步身份（IDOK-1176）：开卡不等它，读到即回填昵称/卡号并拉 citizen 与头像 */
  who?: Promise<PassCardInfo>
  /** 'claim' = 柜台领卡（默认）；'view' = 物品栏随时查看 */
  mode?: 'claim' | 'view'
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)

function need<T extends Element>(root: ParentNode, selector: string): T {
  const el = root.querySelector<T>(selector)
  if (!el) throw Error(`pass card: missing ${selector}`)
  return el
}

/** 公开卡片信息（`GET /api/citizen/:uid`）：注册时间和已有卡面照片。读不到返回 null。 */
interface Citizen {
  registeredAt?: number
  photoUrl?: string | null
}
const readCitizen = (uid: string) =>
  uid
    ? fetch(`/api/citizen/${uid}`, {cache: 'no-store'})
        .then(r => (r.ok ? (r.json() as Promise<Citizen>) : null))
        .catch(() => null)
    : Promise.resolve(null)

/** 头像：云端已有卡面照片 → 用它；否则现拍。返回可直接放进 <img> 的地址，失败返回 null（保留剪影占位）。 */
async function portraitUrl(uid: string, citizen: Promise<Citizen | null>): Promise<string | null> {
  const existing = (await citizen)?.photoUrl
  if (existing) return existing
  // 头像源（IDOK-1176）：本机外观 → 已上传卡面 → 默认外观，游客与未存本地外观也有真实 3D 头像
  const avatar =
    currentAvatar() ??
    (await fetch('/api/me/avatar', {cache: 'no-store'})
      .then(r => (r.ok ? (r.json() as Promise<{avatar?: unknown}>) : null))
      .then(j => j?.avatar)
      .catch(() => null)) ??
    defaultAvatar()
  try {
    const {renderPortrait, uploadPortrait} = await import('../citizen/portrait')
    const photo = await renderPortrait(avatar as Avatar)
    if (uid) void uploadPortrait(photo).catch(error => console.warn('Guilin Pass photo upload failed', error))
    return URL.createObjectURL(photo)
  } catch (error) {
    console.warn('Guilin Pass portrait failed', error)
    return null
  }
}

export function presentPassCard(info: PassCardInfo): Promise<void> {
  if (document.querySelector('.gp-claim')) return Promise.resolve()
  const viewMode = info.mode === 'view'
  let resolvedUid = typeof info.uid === 'number' ? String(info.uid) : ''
  const root = document.createElement('div')
  root.className = viewMode ? 'gp-claim gp-claim--view' : 'gp-claim'
  root.setAttribute('role', 'dialog')
  root.setAttribute('aria-modal', 'true')
  root.setAttribute('aria-label', viewMode ? PASS_NAME : `领取 ${PASS_NAME}`)
  const extras = viewMode
    ? `<div class="gp-tools" hidden><button type="button" class="gp-sub" data-act="portrait">更新卡面头像</button><a class="gp-sub" data-act="share" target="_blank" rel="noopener">扫码分享页</a></div><small class="gp-note" aria-live="polite"></small>`
    : ''
  root.innerHTML = `<div class="gp-hand"><div class="gp-turn">
      <div class="gp-face gp-front">
        <div class="gp-band"><img src="./brand/emblem.webp" alt="" width="371" height="144"><div><b>${PASS_NAME}</b><small>网上桂林 · GUILIN ONLINE</small></div></div>
        <div class="gp-body"><div class="gp-photo"><span></span></div>
          <div class="gp-who"><b>${esc(info.nickname || '新市民')}</b><span class="gp-since">注册 <em class="ui-num">${formatPassDate(Date.now())}</em></span><span class="gp-no">${resolvedUid || '——'}</span></div>
          <i class="gp-seal">桂</i></div>
      </div>
      <div class="gp-face gp-back">${PASS_BACK_ART}<div class="gp-mark"><img src="./brand/emblem.webp" alt="" width="371" height="144"><span>GUILIN PASS</span></div></div>
    </div></div>
    <p class="gp-hint">左右滑动翻面</p>
    <div class="gp-actions"><button type="button" class="gp-ok">${viewMode ? '收起' : '确认'}</button>${extras}</div>`
  document.body.append(root)
  try {
    document.exitPointerLock?.()
  } catch {
    /* not locked */
  }

  // 头像：拍好后带一次闪光换上
  const photoBox = need<HTMLElement>(root, '.gp-photo')
  photoBox.classList.add('gp-shooting')
  let objectUrl = ''
  const tools = root.querySelector<HTMLElement>('.gp-tools')
  const shareLink = root.querySelector<HTMLAnchorElement>('[data-act="share"]')
  const portraitBtn = root.querySelector<HTMLButtonElement>('[data-act="portrait"]')
  const noteEl = root.querySelector<HTMLElement>('.gp-note')
  const syncTools = (id: string) => {
    resolvedUid = id
    if (!viewMode || !tools) return
    const hasUid = /^[1-9]\d{5,15}$/.test(id)
    tools.hidden = !hasUid
    if (hasUid && shareLink) shareLink.href = cardUrl(Number(id))
  }
  const showPortraitUrl = (url: string) => {
    if (!root.isConnected) {
      if (url.startsWith('blob:')) URL.revokeObjectURL(url)
      return
    }
    if (url.startsWith('blob:')) {
      if (objectUrl) URL.revokeObjectURL(objectUrl)
      objectUrl = url
    }
    const img = new Image()
    img.alt = '角色头像'
    img.src = url
    img.onload = () => {
      photoBox.replaceChildren(img)
      photoBox.classList.remove('gp-shot')
      void photoBox.offsetWidth
      photoBox.classList.add('gp-shot')
    }
  }
  if (portraitBtn) {
    portraitBtn.onclick = async e => {
      e.stopPropagation()
      if (!resolvedUid) return
      portraitBtn.disabled = true
      if (noteEl) noteEl.textContent = '正在拍摄新头像…'
      try {
        const avatar =
          currentAvatar() ??
          (await fetch('/api/me/avatar', {cache: 'no-store'})
            .then(r => (r.ok ? (r.json() as Promise<{avatar?: unknown}>) : null))
            .then(j => j?.avatar)
            .catch(() => null))
        if (!avatar) throw Error('请先创建角色')
        const {renderPortrait, uploadPortrait} = await import('../citizen/portrait')
        const photo = await renderPortrait(avatar as Avatar)
        await uploadPortrait(photo)
        showPortraitUrl(URL.createObjectURL(photo))
        if (noteEl) noteEl.textContent = '卡面头像已更新'
      } catch (error) {
        if (noteEl) noteEl.textContent = error instanceof Error ? error.message : '头像更新失败'
      } finally {
        portraitBtn.disabled = false
      }
    }
  }
  // 注册时间：先按今天占位（新号就是今天），读到账号的注册时间再换上
  const startIdentity = (id: string) => {
    syncTools(id)
    const citizen = readCitizen(id)
    void citizen.then(c => {
      if (typeof c?.registeredAt === 'number')
        need<HTMLElement>(root, '.gp-since em').textContent = formatPassDate(c.registeredAt * 1000)
    })
    void portraitUrl(id, citizen).then(url => {
      photoBox.classList.remove('gp-shooting')
      if (!url) return
      showPortraitUrl(url)
    })
  }
  // 异步身份（IDOK-1176）：读到即回填昵称/卡号再拉 citizen；同步 info 走原路
  if (info.who)
    void info.who.then(w => {
      if (!root.isConnected) return
      const id = typeof w.uid === 'number' ? String(w.uid) : ''
      need<HTMLElement>(root, '.gp-who b').textContent = w.nickname?.trim() || '新市民'
      need<HTMLElement>(root, '.gp-no').textContent = id || '——'
      startIdentity(id)
    })
  else startIdentity(resolvedUid)

  // --- 翻面：手指 / 鼠标横向拖动时卡跟着转，松手吸到最近的一面；←/→ 和点一下也能翻 ---------------------
  const hand = need<HTMLElement>(root, '.gp-hand'),
    turn = need<HTMLElement>(root, '.gp-turn')
  const flipCtl = bindCardFlip(root, hand, turn)
  const flip = (dir: number) => flipCtl.flip(dir)

  // 游戏世界收不到弹窗里的指针
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'wheel', 'touchstart', 'touchmove'] as const)
    root.addEventListener(type, e => e.stopPropagation(), {passive: true})

  return new Promise<void>(resolve => {
    const opened = performance.now()
    let stowed = false
    const ok = need<HTMLButtonElement>(root, '.gp-ok')
    function stow() {
      if (stowed) return
      stowed = true
      removeEventListener('keydown', onKey, true)
      flipCtl.resetFront() // 转回正面再飞向物品栏
      const target =
        (viewMode ? document.querySelector('.hotbar:not([hidden]), .hotbar-touch-pill:not([hidden])') : null) ??
        document.querySelector('.hud-me')
      const bag = target?.getBoundingClientRect(),
        r = hand.getBoundingClientRect()
      if (bag?.width) {
        root.style.setProperty('--to-x', `${Math.round(bag.left + bag.width / 2 - (r.left + r.width / 2))}px`)
        root.style.setProperty('--to-y', `${Math.round(bag.top + bag.height / 2 - (r.top + r.height / 2))}px`)
      }
      root.classList.add('stow')
      setTimeout(
        () => {
          root.remove()
          if (objectUrl) URL.revokeObjectURL(objectUrl)
          resolve()
        },
        viewMode ? 480 : 750,
      )
    }
    ok.onclick = e => {
      e.stopPropagation()
      stow()
    }
    if (viewMode) {
      root.addEventListener('click', e => {
        if (e.target === root) stow()
      })
    }
    function onKey(e: KeyboardEvent) {
      // 弹窗开着时吃掉所有按键（不让人物走动）；只认翻面和确认 / 收起
      e.stopImmediatePropagation()
      if (e.key === 'ArrowLeft' || e.code === 'KeyA') {
        e.preventDefault()
        flip(-1)
      } else if (e.key === 'ArrowRight' || e.code === 'KeyD') {
        e.preventDefault()
        flip(1)
      } else if (viewMode && e.key === 'Escape' && !e.repeat) {
        e.preventDefault()
        stow()
      } else if (
        (e.key === 'Enter' || e.key === ' ') &&
        !e.repeat &&
        performance.now() - opened > (viewMode ? 150 : 600)
      ) {
        e.preventDefault()
        stow()
      } else if (e.key !== 'Tab') e.preventDefault()
    }
    addEventListener('keydown', onKey, true)
    void root.offsetWidth
    root.classList.add('in')
    if (viewMode) {
      root.classList.add('stamped')
      ok.focus({preventScroll: true})
    } else {
      setTimeout(() => {
        if (!stowed) {
          root.classList.add('stamped')
          ok.focus({preventScroll: true})
        }
      }, 900)
    }
  })
}
