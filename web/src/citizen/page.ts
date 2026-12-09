import './citizen.css'
import qrCode from 'qrcode-generator'
import {readJson, readJsonOrNull} from '../lib/json'
import {markSession, markSurface} from '../session-mark'
import {cardUrl} from './items'
import {bindCardFlip, formatPassDate, PASS_BACK_ART} from './pass-art'

interface CitizenCard {
  uid: number
  nickname: string
  gender: 'm' | 'f' | null
  registeredAt: number
  photoUrl: string | null
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)

const app = document.querySelector<HTMLElement>('#app')
if (app) {
  markSurface(document.body)
  void fetch('/api/me', {cache: 'no-store'})
    .then(async response => {
      if (response.ok) markSession((await readJsonOrNull<{uid: number}>(response))?.uid ?? null)
    })
    .catch(() => {})
  void mount(app)
}

function renderShell(root: HTMLElement) {
  root.className = 'cz-shell'
  root.innerHTML = `<header class="cz-top">
      <a class="cz-brand" href="/"><img src="/brand/emblem.webp" alt="" width="371" height="144"><span>网上桂林</span><small>GUILIN PASS</small></a>
      <a class="cz-enter" href="/">进入网上桂林 ›</a>
    </header>
    <main class="cz-stage" aria-live="polite">
      <div class="cz-loading"><div class="cz-skel"></div><p>正在读取 Guilin Pass…</p></div>
    </main>
    <footer class="cz-footer">网上桂林游戏身份卡 · 仅用于游戏内展示与分享</footer>`
  return root.querySelector<HTMLElement>('.cz-stage')
}

function renderError(stage: HTMLElement, message: string) {
  stage.innerHTML = `<section class="cz-error" role="alert">
      <h2>无法查看这张卡</h2>
      <p>${esc(message)}</p>
      <a class="cz-btn cz-btn--primary" href="/">回到网上桂林</a>
    </section>`
}

function renderCard(stage: HTMLElement, card: CitizenCard) {
  const shareHref = cardUrl(card.uid)
  const qr = qrCode(0, 'M')
  qr.addData(shareHref)
  qr.make()
  const qrDataUrl = qr.createDataURL(5, 0)
  const genderLabel = card.gender === 'm' ? '男' : card.gender === 'f' ? '女' : ''
  const genderTag = genderLabel ? `<i class="cz-gender">${genderLabel}</i>` : ''

  document.title = `${card.nickname} 的 Guilin Pass · 网上桂林`
  stage.innerHTML = `<div class="cz-card-wrap">
      <div class="gp-hand">
        <div class="gp-turn">
          <div class="gp-face gp-front">
            <div class="gp-band"><img src="/brand/emblem.webp" alt="" width="371" height="144"><div><b>Guilin Pass</b><small>网上桂林 · GUILIN ONLINE</small></div></div>
            <div class="gp-body">
              <div class="gp-photo"><span></span></div>
              <div class="gp-who">
                <div class="cz-name-row"><b>${esc(card.nickname)}</b>${genderTag}</div>
                <span class="gp-since">注册 <em class="ui-num">${formatPassDate(card.registeredAt * 1000)}</em></span>
                <span class="gp-no">${card.uid}</span>
              </div>
              <i class="gp-seal" aria-hidden="true">桂</i>
            </div>
          </div>
          <div class="gp-face gp-back">
            ${PASS_BACK_ART}
            <div class="gp-mark"><img src="/brand/emblem.webp" alt="" width="371" height="144"><span>GUILIN PASS</span></div>
            <div class="cz-back-qr">
              <img src="${qrDataUrl}" alt="Guilin Pass 扫码链接">
              <small>扫码查看</small>
            </div>
          </div>
        </div>
      </div>
      <p class="cz-hint">左右拖动、点击卡片或按 ← → 翻面</p>
      <div class="cz-actions">
        <button type="button" class="cz-btn" data-act="flip">翻面看二维码</button>
        <button type="button" class="cz-btn" data-act="copy">复制链接</button>
        <a class="cz-btn cz-btn--primary" href="/">去网上桂林逛逛</a>
      </div>
    </div>`

  const wrap = stage.querySelector<HTMLElement>('.cz-card-wrap')
  const hand = stage.querySelector<HTMLElement>('.gp-hand')
  const turn = stage.querySelector<HTMLElement>('.gp-turn')
  const photoBox = stage.querySelector<HTMLElement>('.gp-photo')
  const flipBtn = stage.querySelector<HTMLButtonElement>('[data-act="flip"]')
  const copyBtn = stage.querySelector<HTMLButtonElement>('[data-act="copy"]')
  if (!wrap || !hand || !turn) return

  if (card.photoUrl && photoBox) {
    photoBox.classList.add('gp-shooting')
    const photo = new Image()
    photo.alt = `${card.nickname} 的角色头像`
    photo.src = card.photoUrl
    photo.onload = () => {
      photoBox.classList.remove('gp-shooting')
      photoBox.replaceChildren(photo)
      photoBox.classList.add('gp-shot')
    }
    photo.onerror = () => {
      photoBox.classList.remove('gp-shooting')
    }
  }

  const flipCtl = bindCardFlip(wrap, hand, turn, face => {
    if (flipBtn) flipBtn.textContent = face === 'back' ? '翻回正面' : '翻面看二维码'
  })

  if (flipBtn) {
    flipBtn.onclick = () => flipCtl.flip(1)
  }

  if (copyBtn) {
    let resetTimer = 0
    copyBtn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(shareHref)
        copyBtn.textContent = '已复制链接'
      } catch {
        copyBtn.textContent = shareHref
      }
      clearTimeout(resetTimer)
      resetTimer = window.setTimeout(() => {
        copyBtn.textContent = '复制链接'
      }, 2200)
    }
  }

  window.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft' || e.code === 'KeyA') {
      e.preventDefault()
      flipCtl.flip(-1)
    } else if (e.key === 'ArrowRight' || e.code === 'KeyD') {
      e.preventDefault()
      flipCtl.flip(1)
    }
  })

  void wrap.offsetWidth
  wrap.classList.add('in', 'stamped')
}

async function mount(root: HTMLElement) {
  const stage = renderShell(root)
  if (!stage) return
  try {
    const uid = new URL(location.href).searchParams.get('uid') ?? ''
    if (!/^[1-9]\d{5,15}$/.test(uid) || !Number.isSafeInteger(Number(uid))) {
      throw Error('卡号无效，请检查链接中的 uid 参数')
    }
    const response = await fetch(`/api/citizen/${uid}`, {cache: 'no-store'})
    if (!response.ok) {
      throw Error(response.status === 404 ? '没有找到这张 Guilin Pass' : '暂时无法读取 Guilin Pass，请稍后重试')
    }
    const card = await readJson<CitizenCard>(response)
    renderCard(stage, card)
  } catch (error) {
    renderError(stage, error instanceof Error ? error.message : '暂时无法读取 Guilin Pass')
  }
}
