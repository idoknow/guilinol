import './pass-card.css'
import {currentAvatar} from '../walk/character'
import {defaultAvatar, type Avatar} from '../../../lib/avatar'
import {PASS_NAME} from './pass'

/**
 * 柜台领卡（IDOK-1121）：一张卡从柜台递出 → 盖印 → 玩家左右滑动把卡转过来看背面（简单山水图案）→ 点「确认」收进背包。
 * 正面只有头像、昵称、注册日期、卡号。头像：已有云端卡面照片就用它；没有（新号）就用当前角色现拍一张半身像，登录了顺手上传成卡面照片，
 * 扫码页和背包里看到的是同一张。只用 CSS 过渡，不自开动画循环；头像拍完舞台和它的 WebGL 上下文立即释放。
 */
export interface PassCardInfo {
  uid?: number
  nickname?: string
  /** 异步身份（IDOK-1176）：开卡不等它，读到即回填昵称/卡号并拉 citizen 与头像 */
  who?: Promise<PassCardInfo>
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
const ymd = (ms: number) =>
  new Date(ms)
    .toLocaleDateString('zh-CN', {timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'})
    .replace(/\//g, '.')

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

/** 背面：两层圆顶喀斯特峰丛 + 漓江一弯 + 一轮日，纯 SVG */
const BACK_ART = `<svg class="gp-art" viewBox="0 0 856 540" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs><pattern id="gp-dots" width="18" height="18" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.3" fill="#f4efe2" opacity=".14"/></pattern></defs>
  <rect width="856" height="540" fill="#2f4a45"/><rect width="856" height="540" fill="url(#gp-dots)"/>
  <circle cx="640" cy="170" r="64" fill="#e9c58a" opacity=".9"/>
  <path d="M0 340 L20 340 C30.4 220 139.6 220 150 340 L120 340 C131.2 150 248.8 150 260 340 L240 340 C247.2 230 322.8 230 330 340 L330 340 C341.2 125 458.8 125 470 340 L450 340 C458.8 210 551.2 210 560 340 L560 340 C571.2 165 688.8 165 700 340 L690 340 C698.8 220 791.2 220 800 340 L780 340 C786.08 250 849.92 250 856 340 L856 340 V540 H0Z" fill="#4f7a6e"/>
  <path d="M0 400 L0 400 C8.8 310 101.2 310 110 400 L90 400 C102.8 250 237.2 250 250 400 L230 400 C238.0 305 322.0 305 330 400 L380 400 C391.2 260 508.8 260 520 400 L500 400 C508.0 315 592.0 315 600 400 L620 400 C631.2 270 748.8 270 760 400 L740 400 C749.28 300 846.72 300 856 400 L856 400 V540 H0Z" fill="#6f9b86"/>
  <path d="M0 450 C160 410 300 470 430 440 S700 400 856 440 V540 H0Z" fill="#8fc1b5" opacity=".85"/>
  <path d="M0 485 C170 455 320 505 470 478 S720 450 856 480" fill="none" stroke="#f4efe2" stroke-width="3" opacity=".5"/>
</svg>`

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
  const uid = typeof info.uid === 'number' ? String(info.uid) : ''
  const root = document.createElement('div')
  root.className = 'gp-claim'
  root.setAttribute('role', 'dialog')
  root.setAttribute('aria-modal', 'true')
  root.setAttribute('aria-label', `领取 ${PASS_NAME}`)
  root.innerHTML = `<div class="gp-hand"><div class="gp-turn">
      <div class="gp-face gp-front">
        <div class="gp-band"><img src="./brand/emblem.webp" alt="" width="371" height="144"><div><b>${PASS_NAME}</b><small>网上桂林 · GUILIN ONLINE</small></div></div>
        <div class="gp-body"><div class="gp-photo"><span></span></div>
          <div class="gp-who"><b>${esc(info.nickname || '新市民')}</b><span class="gp-since">注册 <em class="ui-num">${ymd(Date.now())}</em></span><span class="gp-no">${uid || '——'}</span></div>
          <i class="gp-seal">桂</i></div>
      </div>
      <div class="gp-face gp-back">${BACK_ART}<div class="gp-mark"><img src="./brand/emblem.webp" alt="" width="371" height="144"><span>GUILIN PASS</span></div></div>
    </div></div>
    <p class="gp-hint">左右滑动翻面</p>
    <button type="button" class="gp-ok">确认</button>`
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
  // 注册时间：先按今天占位（新号就是今天），读到账号的注册时间再换上
  const startIdentity = (id: string) => {
    const citizen = readCitizen(id)
    void citizen.then(c => {
      if (typeof c?.registeredAt === 'number')
        need<HTMLElement>(root, '.gp-since em').textContent = ymd(c.registeredAt * 1000)
    })
    void portraitUrl(id, citizen).then(url => {
      photoBox.classList.remove('gp-shooting')
      if (!url || !root.isConnected) {
        if (url?.startsWith('blob:')) URL.revokeObjectURL(url)
        return
      }
      if (url.startsWith('blob:')) objectUrl = url
      const img = new Image()
      img.alt = '角色头像'
      img.src = url
      img.onload = () => {
        photoBox.replaceChildren(img)
        photoBox.classList.add('gp-shot')
      }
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
  else startIdentity(uid)

  // --- 翻面：手指 / 鼠标横向拖动时卡跟着转，松手吸到最近的一面；←/→ 和点一下也能翻 ---------------------
  const hand = need<HTMLElement>(root, '.gp-hand'),
    turn = need<HTMLElement>(root, '.gp-turn')
  let angle = 0,
    dragging = false,
    startX = 0,
    startAngle = 0,
    moved = 0
  const set = (deg: number, snap: boolean) => {
    angle = deg
    turn.classList.toggle('free', !snap)
    turn.style.transform = `rotateY(${deg}deg)`
    root.dataset.face = ((Math.round(deg / 180) % 2) + 2) % 2 === 0 ? 'front' : 'back'
  }
  const flip = (dir: number) => set(Math.round(angle / 180) * 180 + dir * 180, true)
  hand.addEventListener('pointerdown', e => {
    if (e.button !== 0) return
    dragging = true
    moved = 0
    startX = e.clientX
    startAngle = angle
    hand.setPointerCapture(e.pointerId)
  })
  hand.addEventListener('pointermove', e => {
    if (!dragging) return
    moved = e.clientX - startX
    set(startAngle + (moved / hand.offsetWidth) * 200, false)
  })
  const release = () => {
    if (!dragging) return
    dragging = false
    if (Math.abs(moved) < 6) return flip(1) // 点一下也翻
    const base = Math.round(startAngle / 180) * 180,
      d = angle - base
    set(Math.abs(d) > 40 ? base + Math.sign(d) * 180 : base, true)
  }
  hand.addEventListener('pointerup', release)
  hand.addEventListener('pointercancel', release)
  set(0, true)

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
      set(Math.round(angle / 360) * 360, true) // 转回正面再飞向背包
      const bag = document.querySelector('.hud-me')?.getBoundingClientRect(),
        r = hand.getBoundingClientRect()
      if (bag?.width) {
        root.style.setProperty('--to-x', `${Math.round(bag.left + bag.width / 2 - (r.left + r.width / 2))}px`)
        root.style.setProperty('--to-y', `${Math.round(bag.top + bag.height / 2 - (r.top + r.height / 2))}px`)
      }
      root.classList.add('stow')
      setTimeout(() => {
        root.remove()
        if (objectUrl) URL.revokeObjectURL(objectUrl)
        resolve()
      }, 750)
    }
    ok.onclick = e => {
      e.stopPropagation()
      stow()
    }
    function onKey(e: KeyboardEvent) {
      // 弹窗开着时吃掉所有按键（不让人物走动）；只认翻面和确认
      e.stopImmediatePropagation()
      if (e.key === 'ArrowLeft' || e.code === 'KeyA') {
        e.preventDefault()
        flip(-1)
      } else if (e.key === 'ArrowRight' || e.code === 'KeyD') {
        e.preventDefault()
        flip(1)
      } else if ((e.key === 'Enter' || e.key === ' ') && !e.repeat && performance.now() - opened > 600) {
        e.preventDefault()
        stow()
      } else if (e.key !== 'Tab') e.preventDefault()
    }
    addEventListener('keydown', onKey, true)
    void root.offsetWidth
    root.classList.add('in')
    setTimeout(() => {
      if (!stowed) {
        root.classList.add('stamped')
        ok.focus({preventScroll: true})
      }
    }, 900)
  })
}
