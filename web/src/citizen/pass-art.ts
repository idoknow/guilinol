/** Guilin Pass 卡面共享素材与 3D 翻面交互：不依赖 three.js / 游戏主包，供游戏内角色卡与独立分享页共用。 */

export const PASS_BACK_ART = `<svg class="gp-art" viewBox="0 0 856 540" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs><pattern id="gp-dots" width="18" height="18" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.3" fill="#f4efe2" opacity=".14"/></pattern></defs>
  <rect width="856" height="540" fill="#2f4a45"/><rect width="856" height="540" fill="url(#gp-dots)"/>
  <circle cx="640" cy="170" r="64" fill="#e9c58a" opacity=".9"/>
  <path d="M0 340 L20 340 C30.4 220 139.6 220 150 340 L120 340 C131.2 150 248.8 150 260 340 L240 340 C247.2 230 322.8 230 330 340 L330 340 C341.2 125 458.8 125 470 340 L450 340 C458.8 210 551.2 210 560 340 L560 340 C571.2 165 688.8 165 700 340 L690 340 C698.8 220 791.2 220 800 340 L780 340 C786.08 250 849.92 250 856 340 L856 340 V540 H0Z" fill="#4f7a6e"/>
  <path d="M0 400 L0 400 C8.8 310 101.2 310 110 400 L90 400 C102.8 250 237.2 250 250 400 L230 400 C238.0 305 322.0 305 330 400 L380 400 C391.2 260 508.8 260 520 400 L500 400 C508.0 315 592.0 315 600 400 L620 400 C631.2 270 748.8 270 760 400 L740 400 C749.28 300 846.72 300 856 400 L856 400 V540 H0Z" fill="#6f9b86"/>
  <path d="M0 450 C160 410 300 470 430 440 S700 400 856 440 V540 H0Z" fill="#8fc1b5" opacity=".85"/>
  <path d="M0 485 C170 455 320 505 470 478 S720 450 856 480" fill="none" stroke="#f4efe2" stroke-width="3" opacity=".5"/>
</svg>`

export const formatPassDate = (ms: number) =>
  new Date(ms)
    .toLocaleDateString('zh-CN', {timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'})
    .replace(/\//g, '.')

export interface CardFlipControl {
  flip(dir?: number): void
  resetFront(): void
  face(): 'front' | 'back'
}

/** 绑定卡片横向拖拽与点击翻面交互，返回当前面控制句柄。 */
export function bindCardFlip(
  root: HTMLElement,
  hand: HTMLElement,
  turn: HTMLElement,
  onFaceChange?: (face: 'front' | 'back') => void,
): CardFlipControl {
  let angle = 0
  let dragging = false
  let startX = 0
  let startAngle = 0
  let moved = 0

  const currentFace = (deg: number): 'front' | 'back' =>
    ((Math.round(deg / 180) % 2) + 2) % 2 === 0 ? 'front' : 'back'

  const set = (deg: number, snap: boolean) => {
    angle = deg
    turn.classList.toggle('free', !snap)
    turn.style.transform = `rotateY(${deg}deg)`
    const nextFace = currentFace(deg)
    const changed = root.dataset.face !== nextFace
    root.dataset.face = nextFace
    if (changed) onFaceChange?.(nextFace)
  }

  const flip = (dir = 1) => set(Math.round(angle / 180) * 180 + dir * 180, true)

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
    if (Math.abs(moved) < 6) return flip(1)
    const base = Math.round(startAngle / 180) * 180
    const d = angle - base
    set(Math.abs(d) > 40 ? base + Math.sign(d) * 180 : base, true)
  }
  hand.addEventListener('pointerup', release)
  hand.addEventListener('pointercancel', release)
  set(0, true)

  return {
    flip,
    resetFront: () => set(Math.round(angle / 360) * 360, true),
    face: () => currentFace(angle),
  }
}
