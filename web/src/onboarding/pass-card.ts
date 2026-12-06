import './pass-card.css'
import qrCode from 'qrcode-generator'
import {cardUrl} from '../citizen/items'
import {currentAvatar} from '../walk/character'
import {PASS_NAME} from './pass'

/**
 * 柜台领卡（IDOK-1121）：卡片从柜台递出 → 盖印 → 玩家左右滑动看「正面 / 背面 / 用途」三页 → 点「确认」才收进背包。
 * 正面头像：已有云端卡面照片就用它；没有（新号）就用当前角色现拍一张半身像，登录了顺手上传成卡面照片，
 * 扫码页和背包里看到的是同一张。只用 CSS 动画，不自开动画循环；头像拍完舞台和它的 WebGL 上下文立即释放。
 */
export interface PassCardInfo {uid?:number;nickname?:string;freeRide:boolean}

const PAGES = ['正面','背面','用途'] as const
const esc = (s:string)=>s.replace(/[&<>"']/g,c=>`&#${c.charCodeAt(0)};`)
const coarse = ()=>matchMedia('(pointer:coarse) and (not (any-pointer:fine))').matches

function issuedOn() {
  return new Date().toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).replace(/\//g,'.')
}

/** 头像：云端已有卡面照片 → 用它；否则现拍。返回可直接放进 <img> 的地址，失败返回 null（保留剪影占位）。 */
async function portraitUrl(uid:string):Promise<string|null> {
  if(uid) {
    const existing = await new Promise<boolean>(resolve=>{
      const probe = new Image(); probe.onload = ()=>resolve(true); probe.onerror = ()=>resolve(false)
      probe.src = `/api/citizen/${uid}/photo`
    })
    if(existing) return `/api/citizen/${uid}/photo`
  }
  const avatar = currentAvatar()
  if(!avatar) return null
  try {
    const {renderPortrait,uploadPortrait} = await import('../citizen/portrait')
    const photo = await renderPortrait(avatar)
    if(uid) void uploadPortrait(photo).catch(error=>console.warn('Guilin Pass photo upload failed',error))
    return URL.createObjectURL(photo)
  } catch(error) {
    console.warn('Guilin Pass portrait failed',error)
    return null
  }
}

export function presentPassCard(info:PassCardInfo):Promise<void> {
  const uid = typeof info.uid==='number'?String(info.uid):''
  const name = info.nickname||'新市民'
  const root = document.createElement('div'); root.className = 'gp-claim'
  root.setAttribute('role','dialog'); root.setAttribute('aria-modal','true'); root.setAttribute('aria-label',`领取 ${PASS_NAME}`)
  const perks = [
    ['随身','收在背包里，账号资料里点「我的背包」随时拿出来看'],
    ['扫码',uid?'朋友扫背面的二维码，就能看到你的名片':'登录后背面会生成你的扫码名片'],
    ...(info.freeRide?[['首单','龟龟打车第一单免费，门口就能叫车进城']]:[]),
  ]
  root.innerHTML = `<p class="gp-line"><b>柜员</b><span>欢迎来到桂林！这是你的 ${PASS_NAME}，左右滑动看看。</span></p>
    <div class="gp-deck">
      <button type="button" class="gp-nav gp-prev" aria-label="上一页">‹</button>
      <div class="gp-pages" tabindex="-1">
        <section class="gp-page" aria-label="正面"><div class="gp-card gp-front">
          <div class="gp-band"><img src="./brand/emblem.webp" alt="" width="371" height="144"><div><b>${PASS_NAME}</b><small>网上桂林 · GUILIN ONLINE</small></div></div>
          <div class="gp-body"><div class="gp-photo"><span></span></div>
            <dl><dt>昵称</dt><dd>${esc(name)}</dd><dt>签发</dt><dd>两江国际机场</dd><dt>日期</dt><dd class="ui-num">${issuedOn()}</dd></dl></div>
          <div class="gp-foot"><span>卡号</span><b>${uid||'——'}</b><i class="gp-seal">桂</i></div>
        </div></section>
        <section class="gp-page" aria-label="背面"><div class="gp-card gp-back">
          <div class="gp-stripe"></div>
          <div class="gp-back-body"><div class="gp-qr">${uid?'':'<span>登录后<br>生成</span>'}</div>
            <div class="gp-back-text"><b>扫码看名片</b><p>朋友扫这个码，就能看到你的头像、昵称和卡号。</p><small>持卡人 ${esc(name)}</small></div></div>
          <div class="gp-back-foot">桂林山水甲天下 · 欢迎常来</div>
        </div></section>
        <section class="gp-page" aria-label="用途"><div class="gp-card gp-perks">
          <h3>这张卡能做什么</h3>
          <ul>${perks.map(([k,v])=>`<li><i>${k}</i><span>${v}</span></li>`).join('')}</ul>
        </div></section>
      </div>
      <button type="button" class="gp-nav gp-next" aria-label="下一页">›</button>
    </div>
    <div class="gp-dots" role="tablist">${PAGES.map((p,i)=>`<button type="button" role="tab" data-i="${i}" aria-label="${p}"><i></i><span>${p}</span></button>`).join('')}</div>
    <button type="button" class="gp-ok">确认 · 收进背包</button>`
  if(uid) {
    const qr = qrCode(0,'M'); qr.addData(cardUrl(Number(uid))); qr.make()
    const code = new Image(); code.alt = `${PASS_NAME} 扫码链接`; code.src = qr.createDataURL(4,0)
    root.querySelector('.gp-qr')!.append(code)
  }
  if(!coarse()) root.classList.add('gp-fine')
  document.body.append(root)
  try {document.exitPointerLock?.()} catch {/* not locked */}

  // 头像：拍好后带一次闪光换上
  const photoBox = root.querySelector<HTMLElement>('.gp-photo')!
  photoBox.classList.add('gp-shooting')
  let objectUrl = ''
  void portraitUrl(uid).then(url=>{
    photoBox.classList.remove('gp-shooting')
    if(!url||!root.isConnected) {if(url?.startsWith('blob:')) URL.revokeObjectURL(url); return}
    if(url.startsWith('blob:')) objectUrl = url
    const img = new Image(); img.alt = '角色头像'; img.src = url
    img.onload = ()=>{photoBox.replaceChildren(img); photoBox.classList.add('gp-shot')}
  })

  // --- 翻页：原生横向滚动吸附（触屏滑动、触控板），鼠标可拖拽，桌面有左右键和方向键 -------------------------
  const pages = root.querySelector<HTMLElement>('.gp-pages')!
  const dots = Array.from(root.querySelectorAll<HTMLButtonElement>('.gp-dots button'))
  const prev = root.querySelector<HTMLButtonElement>('.gp-prev')!, next = root.querySelector<HTMLButtonElement>('.gp-next')!
  let index = 0
  const width = ()=>(pages.querySelector<HTMLElement>('.gp-page')?.offsetWidth||1)+parseFloat(getComputedStyle(pages).columnGap||'0')
  function mark(i:number) {
    index = i
    dots.forEach((d,j)=>{d.setAttribute('aria-selected',String(j===i)); d.classList.toggle('on',j===i)})
    prev.disabled = i===0; next.disabled = i===PAGES.length-1
    root.dataset.page = String(i)
  }
  const go = (i:number)=>{const k = Math.max(0,Math.min(PAGES.length-1,i)); pages.scrollTo({left:k*width(),behavior:'smooth'}); mark(k)}
  pages.addEventListener('scroll',()=>{if(!dragging) mark(Math.max(0,Math.min(PAGES.length-1,Math.round(pages.scrollLeft/width()))))},{passive:true})
  prev.onclick = ()=>go(index-1); next.onclick = ()=>go(index+1)
  dots.forEach((d,i)=>d.onclick = ()=>go(i))
  mark(0)

  let dragging = false, startX = 0, startLeft = 0, moved = 0
  pages.addEventListener('pointerdown',e=>{
    if(e.pointerType!=='mouse'||e.button!==0) return
    dragging = true; moved = 0; startX = e.clientX; startLeft = pages.scrollLeft
    pages.classList.add('drag'); pages.setPointerCapture(e.pointerId)
  })
  pages.addEventListener('pointermove',e=>{
    if(!dragging) return
    moved = e.clientX-startX; pages.scrollLeft = startLeft-moved
  })
  const endDrag = ()=>{
    if(!dragging) return
    dragging = false; pages.classList.remove('drag')
    const w = width(), base = Math.round(startLeft/w)
    go(Math.abs(moved)>w*.18?base+(moved<0?1:-1):base)
  }
  pages.addEventListener('pointerup',endDrag); pages.addEventListener('pointercancel',endDrag)

  // 游戏世界收不到弹窗里的指针和按键
  for(const type of ['pointerdown','pointermove','pointerup','wheel','touchstart','touchmove'] as const)
    root.addEventListener(type,e=>e.stopPropagation(),{passive:true})

  return new Promise<void>(resolve=>{
    const opened = performance.now()
    let stowed = false
    const ok = root.querySelector<HTMLButtonElement>('.gp-ok')!
    function stow() {
      if(stowed) return
      stowed = true
      removeEventListener('keydown',onKey,true)
      // 收起时卡片回到正面再飞向背包
      const bag = document.querySelector('.hud-me')?.getBoundingClientRect()
      const card = root.querySelectorAll<HTMLElement>('.gp-card')[index]
      const r = card?.getBoundingClientRect()
      if(bag&&bag.width&&r) {
        root.style.setProperty('--to-x',`${Math.round(bag.left+bag.width/2-(r.left+r.width/2))}px`)
        root.style.setProperty('--to-y',`${Math.round(bag.top+bag.height/2-(r.top+r.height/2))}px`)
      }
      root.classList.add('stow')
      setTimeout(()=>{root.remove(); if(objectUrl) URL.revokeObjectURL(objectUrl); resolve()},700)
    }
    ok.onclick = e=>{e.stopPropagation(); stow()}
    function onKey(e:KeyboardEvent) {
      // 弹窗开着时吃掉所有按键（不让人物走动）；只认翻页和确认
      e.stopImmediatePropagation()
      if(e.key==='ArrowLeft'||e.code==='KeyA'){e.preventDefault(); go(index-1)}
      else if(e.key==='ArrowRight'||e.code==='KeyD'){e.preventDefault(); go(index+1)}
      else if((e.key==='Enter'||e.key===' ')&&!e.repeat&&performance.now()-opened>600){e.preventDefault(); stow()}
      else if(e.key!=='Tab') e.preventDefault()
    }
    addEventListener('keydown',onKey,true)
    void root.offsetWidth
    root.classList.add('in')
    setTimeout(()=>{if(!stowed){root.classList.add('stamped'); ok.focus({preventScroll:true})}},900)
  })
}
