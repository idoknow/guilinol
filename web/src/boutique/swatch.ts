/**
 * 平铺线稿：按目录里的工艺字段（领型、门襟、口袋、袖型、条纹、面料、裤型、鞋型……）现画一张服装正面 / 侧面款式图。
 * 和换装着色器读的是同一份 `TOP_CRAFT` / `BOTTOM_CRAFT` / `SHOE_CRAFT`，所以卡片上看到的结构就是穿上身的结构。
 * 每次调用生成新的 defs id（同一张图可以在页面上出现多次）。
 */
import {
  BOTTOM_CRAFT,
  BOTTOM_HEM_HEIGHT,
  OUTFIT_ITEMS_BY_ID,
  SHOE_CRAFT,
  TOP_CRAFT,
  type BottomCraft,
  type EquippedOutfit,
  type GarmentFabric,
  type GarmentTones,
  type OutfitItemDef,
  type ShoeCraft,
  type TopCraft,
} from '../game/catalog'
import {lumaOfHex, scaleHex} from '../game/fashion/palette'

type Pt = readonly [number, number]
let serial = 0

const mix = (a: string, b: string, t: number): string => {
  const x = parseInt(a.slice(1), 16)
  const y = parseInt(b.slice(1), 16)
  const ch = (s: number) => Math.round(((x >> s) & 255) * (1 - t) + ((y >> s) & 255) * t)
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0')}`
}
const tone = (spec: string | undefined, base: string): string => {
  if (!spec) return base
  if (spec.startsWith('#')) return spec
  const k = Number(spec.slice(1))
  return spec.startsWith('~') && Number.isFinite(k) ? scaleHex(base, k) : base
}
const m = (p: Pt): Pt => [100 - p[0], p[1]]
const lerp = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
const f = (n: number) => Math.round(n * 10) / 10
const pt = (p: Pt) => `${f(p[0])} ${f(p[1])}`
const poly = (...ps: Pt[]) => `M${ps.map(pt).join('L')}Z`
const both = (d: (mirror: (p: Pt) => Pt) => string) => d(p => p) + d(m)

interface Ink {
  base: string
  line: string
  inside: string
  stitch: string
  detail: string
  glint: string
  panel: string
  rib: string
  /** 面料纹理线色（深色衣服用亮线，浅色用暗线） */
  grain: string
  grainA: number
}

function inkOf(base: string, craft?: Partial<GarmentTones>): Ink {
  const l = lumaOfHex(base)
  return {
    base,
    line: l > 0.24 ? mix(scaleHex(base, 0.42), '#15171a', 0.35) : '#0b0c0e',
    inside: mix(base, '#0b0c0e', 0.55),
    stitch: tone(craft?.stitch, l > 0.5 ? scaleHex(base, 0.72) : mix(base, '#ffffff', 0.32)),
    detail: tone(craft?.detail, scaleHex(base, 0.7)),
    glint: tone(craft?.glint, '#c9ccd1'),
    panel: tone(craft?.panel, scaleHex(base, 0.8)),
    rib: l > 0.5 ? scaleHex(base, 0.9) : mix(base, '#000000', 0.18),
    grain: l > 0.42 ? '#000000' : '#ffffff',
    grainA: l > 0.42 ? 0.13 : 0.1,
  }
}

function fabricDefs(fabric: GarmentFabric | 'leather' | 'plain', id: string, ink: Ink, pile = false): string {
  const g = `stroke="${ink.grain}" stroke-opacity="${ink.grainA}"`
  const pat = (w: number, h: number, body: string, rot = 0) =>
    `<pattern id="${id}" width="${w}" height="${h}" patternUnits="userSpaceOnUse"${rot ? ` patternTransform="rotate(${rot})"` : ''}>${body}</pattern>`
  switch (fabric) {
    case 'denim':
      return pat(1.6, 1.6, `<path d="M0 .8H1.6" ${g} stroke-width=".45"/>`, -38)
    case 'twill':
    case 'canvas':
      return pat(1.4, 1.4, `<path d="M0 .7H1.4" ${g} stroke-width=".3"/>`, fabric === 'twill' ? -40 : 0)
    case 'corduroy':
      return pat(1.8, 4, `<path d="M.9 0V4" ${g} stroke-width=".7"/>`)
    case 'rib':
      return pat(1.3, 4, `<path d="M.65 0V4" ${g} stroke-width=".42"/>`)
    case 'ripstop':
      return pat(3.4, 3.4, `<path d="M0 .2H3.4M.2 0V3.4" ${g} stroke-width=".32"/>`)
    case 'ballistic':
      return pat(
        1.6,
        1.6,
        `<path d="M0 .4H1.6M0 1.2H1.6" ${g} stroke-width=".35"/><path d="M.4 0V1.6M1.2 0V1.6" ${g} stroke-width=".2"/>`,
      )
    case 'linen':
      return pat(
        6,
        2.2,
        `<path d="M0 .6H2.6M3.4 .6H6M1.2 1.7H4.8" ${g} stroke-width=".38" stroke-dasharray="1.4 .5 2.2 .8"/>`,
      )
    case 'fleece':
      return pile
        ? pat(
            1.7,
            1.7,
            `<circle cx=".5" cy=".5" r=".36" fill="${ink.grain}" fill-opacity="${ink.grainA}"/><circle cx="1.3" cy="1.3" r=".3" fill="${ink.grain}" fill-opacity="${ink.grainA * 0.8}"/>`,
          )
        : pat(2.6, 2.6, `<path d="M0 1.3H2.6" ${g} stroke-width=".9" stroke-opacity="${ink.grainA * 0.45}"/>`, 74)
    case 'pique':
      return pat(1.5, 1.5, `<circle cx=".75" cy=".75" r=".32" fill="${ink.grain}" fill-opacity="${ink.grainA}"/>`)
    case 'check': {
      const band = `fill="${ink.panel}" fill-opacity=".42"`
      const thin = `stroke="${ink.stitch}" stroke-opacity=".55" stroke-width=".45"`
      return pat(
        11,
        11,
        `<rect x="0" y="0" width="4" height="11" ${band}/><rect x="0" y="0" width="11" height="4" ${band}/><path d="M7.5 0V11M0 7.5H11" ${thin}/>`,
      )
    }
    case 'suiting':
      return pat(4.5, 4, `<path d="M2.25 0V4" ${g} stroke-width=".18"/>`)
    case 'softshell':
    case 'crepe':
      return pat(3, 3, `<path d="M0 1.5Q.75 1 1.5 1.5T3 1.5" ${g} stroke-width=".22" fill="none"/>`)
    case 'leather':
      return pat(2.4, 2.4, `<circle cx="1.2" cy="1.2" r=".18" fill="${ink.grain}" fill-opacity="${ink.grainA * 0.7}"/>`)
    default:
      return pat(2, 2, `<path d="M0 1H2" ${g} stroke-width=".2"/>`, -30)
  }
}

function shell(
  id: string,
  view: string,
  silhouette: string,
  ink: Ink,
  fabric: GarmentFabric | 'leather' | 'plain',
  body: string,
  over: string,
  extraDefs = '',
  pile = false,
): string {
  return (
    `<svg class="bq-flat" viewBox="${view}" aria-hidden="true"><defs>` +
    fabricDefs(fabric, `${id}f`, ink, pile) +
    `<linearGradient id="${id}g" x1="0" y1="0" x2=".3" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".2"/><stop offset=".46" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".22"/></linearGradient>` +
    `<clipPath id="${id}c"><path d="${silhouette}"/></clipPath>${extraDefs}</defs>` +
    `<g stroke="${ink.line}" stroke-width="1.1" stroke-linejoin="round" stroke-linecap="round">${body}</g>` +
    `<g clip-path="url(#${id}c)" pointer-events="none"><rect x="-20" y="-20" width="160" height="160" fill="url(#${id}f)"/>` +
    `<rect x="-20" y="-20" width="160" height="160" fill="url(#${id}g)"/></g>` +
    `<g fill="none" stroke="${ink.line}" stroke-width=".8" stroke-linejoin="round" stroke-linecap="round">${over}</g></svg>`
  )
}

const stitch = (d: string, ink: Ink, w = 0.55) =>
  `<path d="${d}" stroke="${ink.stitch}" stroke-width="${w}" stroke-dasharray="1.3 1" fill="none"/>`
const button = (x: number, y: number, ink: Ink, r = 0.95) =>
  `<circle cx="${f(x)}" cy="${f(y)}" r="${r}" fill="${ink.detail}" stroke="${ink.line}" stroke-width=".45"/>`

// ───────────────────────────── 上衣 ─────────────────────────────

const NECK_DEPTH: Record<TopCraft['neck'], number> = {
  none: 23,
  rib: 23,
  shirt: 22,
  mandarin: 20.5,
  funnel: 18.5,
  camp: 31,
  boat: 19.5,
  polo: 22,
  varsity: 29,
  layered: 23,
}

function topFlat(item: OutfitItemDef, c: TopCraft, id: string): string {
  const ink = inkOf(item.colorHex, c)
  const drop = c.shoulder === 'drop'
  const short = c.sleeve === 'short'
  const S: Pt = drop ? [24, 23.5] : [28.5, 19.5]
  const A: Pt = drop ? [27.5, 46.5] : [30, 41]
  const cO: Pt = short ? (drop ? [12.5, 46] : [15.5, 41.5]) : drop ? [9.5, 77] : [11, 74]
  const cI: Pt = short ? (drop ? [22.5, 51.5] : [25, 46.5]) : drop ? [19.5, 80] : [21, 77]
  const N: Pt = c.neck === 'boat' ? [37.5, 15.5] : [41.5, 14.5]
  const vee = c.neck === 'varsity' || c.neck === 'camp' || c.placket === 'openButtons' || c.placket === 'cross'
  const nd = c.placket === 'openButtons' ? 36 : c.placket === 'cross' ? 21 : NECK_DEPTH[c.neck]
  const cy = 2 * nd - N[1]
  const hemY = 87
  const H: Pt = [30.5, hemY]
  const bodyD = `M${pt(N)}L${pt(S)}L${pt(A)}L${pt(H)}L${pt(m(H))}L${pt(m(A))}L${pt(m(S))}L${pt(m(N))}${vee ? `L50 ${nd}L${pt(N)}` : `Q50 ${f(cy)} ${pt(N)}`}Z`
  const raglan = c.shoulder === 'raglan'
  const Rn: Pt = [N[0] + 2.6, N[1] + 1.2]
  const sleeveL = raglan ? poly(Rn, S, cO, cI, A) : poly(S, cO, cI, A)
  const sleeveD = sleeveL + (raglan ? poly(m(Rn), m(S), m(cO), m(cI), m(A)) : poly(m(S), m(cO), m(cI), m(A)))
  const sleeveFill = c.layer === 'vest' || c.shoulder === 'sleevePanel' ? ink.panel : ink.base
  const insideD = `M${pt(N)}Q50 ${f(N[1] + 5.5)} ${pt(m(N))}${vee ? `L50 ${nd}` : `Q50 ${f(cy)} ${pt(N)}`}Z`
  const silhouette = bodyD + sleeveD

  let under = ''
  if (c.layer === 'shirt') {
    const shirt = '#ebe6da'
    under += `<path d="${poly([31, hemY - 2], [69, hemY - 2], [69.4, hemY + 3.2], [30.6, hemY + 3.2])}" fill="${shirt}"/>`
    if (!short)
      under += both(
        mm =>
          `<path d="${poly(mm(lerp(cO, S, 0.04)), mm([cO[0] - 1.2, cO[1] + 3]), mm([cI[0] - 0.6, cI[1] + 3.2]), mm(lerp(cI, A, 0.04)))}" fill="${shirt}"/>`,
      )
  }
  let body = `${under}<path d="${insideD}" fill="${ink.inside}"/>`
  if (!raglan) body += `<path d="${sleeveD}" fill="${sleeveFill}"/>`
  body += `<path d="${bodyD}" fill="${ink.base}"/>`
  if (raglan) body += `<path d="${sleeveD}" fill="${sleeveFill}"/>`

  let over = ''
  // 肩线与育克
  if (c.shoulder === 'yokeSeam' || c.shoulder === 'yokePanel') {
    const yk = `M${pt(lerp(S, A, 0.32))}Q50 ${f(S[1] + 9)} ${pt(m(lerp(S, A, 0.32)))}`
    if (c.shoulder === 'yokePanel')
      over += `<path d="M${pt(N)}L${pt(S)}L${pt(lerp(S, A, 0.32))}Q50 ${f(S[1] + 9)} ${pt(m(lerp(S, A, 0.32)))}L${pt(m(S))}L${pt(m(N))}Q50 ${f(cy)} ${pt(N)}Z" fill="${ink.panel}" stroke="none"/>`
    over +=
      `<path d="${yk}"/>` +
      stitch(
        yk.replace(/(\d+(\.\d+)?) (\d+(\.\d+)?)/g, (_, x, __, y) => `${x} ${f(Number(y) + 1.3)}`),
        ink,
      )
  }
  if (c.shoulder === 'armor') {
    over += both(
      mm =>
        `<path d="M${pt(mm([S[0] + 0.5, S[1] + 1]))}Q${pt(mm([S[0] - 6, S[1] + 4]))} ${pt(mm([S[0] - 4.5, S[1] + 12]))}L${pt(mm([S[0] + 2, S[1] + 10]))}Z" fill="${ink.panel}"/>`,
    )
    if (!short)
      over += both(
        mm =>
          `<path d="${poly(mm(lerp(S, cO, 0.55)), mm(lerp(S, cO, 0.7)), mm(lerp(A, cI, 0.72)), mm(lerp(A, cI, 0.57)))}" fill="${ink.panel}"/>`,
      )
  }
  if (!raglan && !drop)
    over += both(mm => `<path d="M${pt(mm(S))}Q${pt(mm([S[0] + 2.4, (S[1] + A[1]) / 2]))} ${pt(mm(A))}"/>`)
  if (drop) over += both(mm => `<path d="M${pt(mm(S))}L${pt(mm(A))}"/>`)
  // 条纹
  let stripes = ''
  if (c.stripes === 'breton')
    for (let y = 29; y < hemY - 2; y += 5.2)
      stripes += `<path d="M0 ${f(y)}H100" stroke="${ink.panel}" stroke-width="2.3"/>`
  if (c.stripes === 'vestband')
    stripes +=
      `<path d="M0 41H100" stroke="${ink.panel}" stroke-width="7"/>` +
      `<path d="M0 37.2H100M0 44.8H100" stroke="${ink.detail}" stroke-width=".7"/>`
  if (c.stripes === 'geo')
    stripes += `<path d="M0 50${Array.from({length: 13}, (_, i) => `L${i * 8 + 4} ${i % 2 ? 50 : 45}`).join('')}" stroke="${ink.panel}" stroke-width="1.6" fill="none"/><path d="M0 42.5H100M0 52.5H100" stroke="${ink.panel}" stroke-width=".8"/>`
  if (c.stripes === 'side')
    stripes += both(
      mm =>
        `<path d="M${pt(mm([A[0] + 2.2, A[1] + 1]))}L${pt(mm([H[0] + 2.2, hemY]))}" stroke="${ink.panel}" stroke-width="1.9"/>`,
    )
  if (c.stripes === 'sleeve2')
    stripes += both(mm =>
      [1.6, 3.6]
        .map(
          o =>
            `<path d="M${pt(mm([S[0] - o * 0.5, S[1] + o]))}L${pt(mm([cO[0] + o * 0.9, cO[1] + o * 0.25]))}" stroke="${ink.panel}" stroke-width="1.1"/>`,
        )
        .join(''),
    )
  if (c.stripes === 'tipping') stripes += `<path d="M0 ${hemY - 2.4}H100" stroke="${ink.panel}" stroke-width=".9"/>`
  if (stripes) over += `<g clip-path="url(#${id}c)" stroke-linecap="butt">${stripes}</g>`
  // 下摆与袖口
  const ribHem = c.cuff === 'rib' && !short
  if (ribHem) {
    over += `<path d="${poly([30.4, hemY - 4.5], [69.6, hemY - 4.5], m(H), H)}" fill="${ink.rib}"/>`
    over += both(
      mm => `<path d="${poly(mm(lerp(S, cO, 0.92)), mm(cO), mm(cI), mm(lerp(A, cI, 0.92)))}" fill="${ink.rib}"/>`,
    )
  } else {
    over += stitch(`M31 ${hemY - 2}H69`, ink)
  }
  if (c.cuff === 'binding')
    over += both(
      mm =>
        `<path d="M${pt(mm(lerp(S, cO, 0.95)))}L${pt(mm(lerp(A, cI, 0.95)))}" stroke="${ink.panel}" stroke-width="1.5"/>`,
    )
  if (c.cuff === 'velcro')
    over += both(
      mm =>
        `<path d="${poly(mm(lerp(lerp(S, cO, 0.9), lerp(A, cI, 0.9), 0.15)), mm(lerp(lerp(S, cO, 0.9), lerp(A, cI, 0.9), 0.65)), mm([lerp(lerp(S, cO, 0.97), lerp(A, cI, 0.97), 0.6)[0], lerp(lerp(S, cO, 0.97), lerp(A, cI, 0.97), 0.6)[1]]), mm(lerp(lerp(S, cO, 0.97), lerp(A, cI, 0.97), 0.1)))}" fill="${ink.detail}"/>`,
    )
  if (c.stripes === 'tipping' && !short)
    over += both(
      mm =>
        `<path d="M${pt(mm(lerp(S, cO, 0.88)))}L${pt(mm(lerp(A, cI, 0.88)))}" stroke="${ink.panel}" stroke-width=".9"/>`,
    )
  if (c.layer === 'vest')
    over += both(
      mm =>
        `<path d="M${pt(mm([S[0] + 1.5, S[1] + 0.5]))}Q${pt(mm([S[0] + 4.5, A[1] - 6]))} ${pt(mm([A[0] + 0.6, A[1] + 1]))}" stroke-width="1.3"/>`,
    )
  // 口袋
  over += topPockets(c, ink, hemY)
  // 门襟
  over += topPlacket(c, ink, nd, N, hemY)
  // 领
  over += topCollar(c, ink, N, nd, cy, hemY)
  // 图案
  over += topMotif(c, ink, S)
  return shell(id, '0 0 100 100', silhouette, ink, c.fabric, body, over, '', c.pile)
}

function topPockets(c: TopCraft, ink: Ink, hemY: number): string {
  const patch = (x: number, y: number, w: number, h: number, flap = false) =>
    `<path d="M${x} ${y}H${x + w}V${y + h - 1.6}L${x + w / 2} ${y + h}L${x} ${y + h - 1.6}Z" fill="${ink.base}"/>` +
    stitch(`M${x + 0.9} ${y + 1}V${y + h - 2}L${x + w / 2} ${y + h - 0.9}L${x + w - 0.9} ${y + h - 2}V${y + 1}`, ink) +
    (flap
      ? `<path d="M${x - 0.5} ${y - 1.2}H${x + w + 0.5}V${y + 2.8}Q${x + w / 2} ${y + 4.3} ${x - 0.5} ${y + 2.8}Z" fill="${ink.base}"/>${button(x + w / 2, y + 2.3, ink, 0.7)}`
      : '')
  switch (c.pocket) {
    case 'chest':
      return patch(55.5, 29, 8, 9)
    case 'flaps':
      return patch(35.5, 30, 8.5, 9.5, true) + patch(56, 30, 8.5, 9.5, true)
    case 'zipchest':
      return `<path d="M54.5 35L64.5 29.5" stroke="${ink.glint}" stroke-width="1.1" stroke-dasharray=".55 .45"/><path d="M54.5 35L64.5 29.5"/><rect x="63.6" y="29" width="1.3" height="3" rx=".4" fill="${ink.glint}" transform="rotate(-29 64.2 30.5)"/>`
    case 'kangaroo':
      return (
        `<path d="M36.5 ${hemY - 22}H63.5L66.5 ${hemY - 15}L67.5 ${hemY - 4.5}H32.5L33.5 ${hemY - 15}Z" fill="${ink.base}"/>` +
        stitch(`M37.6 ${hemY - 21}H62.4`, ink) +
        `<path d="M36.5 ${hemY - 22}L33.5 ${hemY - 15}M63.5 ${hemY - 22}L66.5 ${hemY - 15}" stroke-width="1.2"/>`
      )
    case 'cargo':
      return patch(33, 59, 10.5, 13, true) + patch(56.5, 59, 10.5, 13, true)
    case 'utility':
      return patch(35.5, 30, 8.5, 9.5, true) + patch(56, 30, 8.5, 9.5, true) + patch(33, 61, 10.5, 12)
    case 'welt':
      return `<path d="M34.5 60.5L37.5 71M65.5 60.5L62.5 71" stroke-width="2.2"/><path d="M34.5 60.5L37.5 71M65.5 60.5L62.5 71" stroke="${ink.inside}" stroke-width="1"/>`
    default:
      return ''
  }
}

function topPlacket(c: TopCraft, ink: Ink, nd: number, N: Pt, hemY: number): string {
  const funnelTop = c.neck === 'funnel' ? 9.5 : nd
  switch (c.placket) {
    case 'buttons':
    case 'snaps': {
      let s = `<path d="M50 ${nd}V${hemY}"/>${stitch(`M52.4 ${nd + 1}V${hemY - 1}`, ink)}`
      for (let y = nd + 4; y < hemY - 4; y += 9.5)
        s +=
          c.placket === 'snaps'
            ? `<circle cx="51.2" cy="${f(y)}" r="1.15" fill="${ink.glint}" stroke="${ink.line}" stroke-width=".45"/><circle cx="51.2" cy="${f(y)}" r=".35" fill="${ink.line}" stroke="none"/>`
            : button(51.2, y, ink)
      return s
    }
    case 'zip':
    case 'halfzip': {
      const end = c.placket === 'halfzip' ? 40 : hemY
      return (
        `<path d="M50 ${funnelTop}V${end}"/><path d="M50 ${funnelTop + 0.5}V${end}" stroke="${ink.glint}" stroke-width="1.1" stroke-dasharray=".5 .45"/><rect x="49.1" y="${funnelTop + 0.6}" width="1.8" height="3.6" rx=".5" fill="${ink.glint}" stroke-width=".4"/>` +
        (c.placket === 'zip' ? stitch(`M48 ${funnelTop + 1}V${hemY - 1}M52 ${funnelTop + 1}V${hemY - 1}`, ink) : '')
      )
    }
    case 'henley':
      return (
        `<path d="M48.4 ${nd - 0.5}V${nd + 13}H51.6V${nd - 0.5}"/>` +
        button(50, nd + 3.2, ink, 0.8) +
        button(50, nd + 7.2, ink, 0.8) +
        button(50, nd + 11, ink, 0.8)
      )
    case 'openButtons': {
      let s =
        `<path d="M${pt(N)}L50 ${nd}V${hemY}"/>` +
        stitch(`M${f(N[0] + 2.3)} ${f(N[1] + 1)}L52.3 ${nd + 1}V${hemY - 1}`, ink)
      for (let y = nd + 3; y < hemY - 4; y += 9) s += button(51.4, y, ink)
      return s
    }
    case 'pankou': {
      let s = `<path d="M50 ${nd}V${hemY}"/>`
      for (let i = 0, y = nd + 4; i < 5; i++, y += 9)
        s += `<path d="M45.5 ${f(y)}H54.2" stroke="${ink.detail}" stroke-width="1.15"/><circle cx="54.8" cy="${f(y)}" r="1.15" fill="${ink.detail}" stroke-width=".4"/><path d="M45.5 ${f(y - 1)}Q43.6 ${f(y)} 45.5 ${f(y + 1)}" stroke="${ink.detail}" stroke-width=".8"/>`
      return s
    }
    case 'cross': {
      const d = `M${pt(N)}Q55 26 68.5 44`
      return (
        `<path d="${d}"/>` +
        stitch(`M${f(N[0] + 2.4)} ${f(N[1] + 0.6)}Q57 25.5 69 41.5`, ink) +
        [
          [63, 37.5],
          [67.6, 50],
        ]
          .map(
            ([x, y]) =>
              `<path d="M${x - 4} ${y}H${x + 1.2}" stroke="${ink.detail}" stroke-width="1.1"/><circle cx="${x + 1.6}" cy="${y}" r="1.05" fill="${ink.detail}" stroke-width=".4"/>`,
          )
          .join('')
      )
    }
    default:
      return ''
  }
}

function topCollar(c: TopCraft, ink: Ink, N: Pt, nd: number, cy: number, hemY: number): string {
  const curve = `M${pt(N)}Q50 ${f(cy)} ${pt(m(N))}`
  const shirtLeaf = (big: boolean) => {
    const [a, b, k]: Pt[] = big
      ? [
          [49.5, 24.5],
          [43.3, 28],
          [37.2, 17.5],
        ]
      : [
          [48.6, 22],
          [44, 25],
          [38.6, 17.3],
        ]
    return (
      both(mm => `<path d="${poly(mm(N), mm(a), mm(b), mm(k))}" fill="${mix(ink.base, '#ffffff', 0.06)}"/>`) +
      `<path d="M${pt(N)}Q50 ${f(N[1] - 3)} ${pt(m(N))}"/>` +
      both(mm => stitch(`M${pt(mm([N[0] - 2.2, N[1] + 3.4]))}L${pt(mm([b[0] - 0.4, b[1] - 1.6]))}`, ink, 0.45))
    )
  }
  switch (c.neck) {
    case 'rib':
    case 'boat':
      return (
        `<path d="${curve}" stroke="${ink.rib}" stroke-width="${c.neck === 'boat' ? 2 : 2.7}"/><path d="${curve}" stroke-width=".55"/>` +
        `<path d="M${f(N[0] - 0.6)} ${f(N[1] - 1.1)}Q50 ${f(cy - 2.6)} ${f(100 - N[0] + 0.6)} ${f(N[1] - 1.1)}" stroke-width=".55"/>` +
        (c.stripes === 'tipping'
          ? `<path d="${curve}" stroke="${ink.panel}" stroke-width=".7" transform="translate(0 .9)"/>`
          : '')
      )
    case 'layered':
      return `<path d="${both(mm => poly(mm([45.5, 21.5]), mm([50, 27]), mm([45.8, 28.6])))}" fill="#ebe6da"/><path d="${curve}" stroke="${ink.rib}" stroke-width="2.7"/><path d="${curve}" stroke-width=".55"/>`
    case 'varsity':
      return (
        `<path d="M${pt(N)}L50 ${nd}L${pt(m(N))}" stroke="${ink.rib}" stroke-width="3.2"/><path d="M${pt(N)}L50 ${nd}L${pt(m(N))}" stroke="${ink.panel}" stroke-width=".8" transform="translate(0 1)"/>` +
        `<path d="${poly([30.4, hemY - 4.5], [69.6, hemY - 4.5], [69.5, hemY], [30.5, hemY])}" fill="${ink.rib}"/><path d="M30.6 ${hemY - 2.6}H69.4" stroke="${ink.panel}" stroke-width=".9"/>`
      )
    case 'shirt':
      return shirtLeaf(true)
    case 'polo':
      return shirtLeaf(false)
    case 'camp':
      return `${both(
        mm =>
          `<path d="${poly(mm(N), mm([47.8, 30.5]), mm([41.2, 29.4]), mm([36.6, 18]))}" fill="${mix(ink.base, '#ffffff', 0.05)}"/>`,
      )}<path d="M${pt(N)}Q50 ${f(N[1] - 3)} ${pt(m(N))}"/>`
    case 'mandarin':
      return (
        `<path d="M${pt(N)}Q50 ${f(cy)} ${pt(m(N))}L${f(100 - N[0] + 0.3)} ${f(N[1] - 4.6)}Q50 ${f(cy - 5.4)} ${f(N[0] - 0.3)} ${f(N[1] - 4.6)}Z" fill="${ink.panel}"/>` +
        stitch(
          `M${f(N[0] + 0.6)} ${f(N[1] - 2.3)}Q50 ${f(cy - 2.8)} ${f(100 - N[0] - 0.6)} ${f(N[1] - 2.3)}`,
          ink,
          0.45,
        )
      )
    case 'funnel':
      return (
        `<path d="M40 17.5L40.6 9Q50 11.6 59.4 9L60 17.5Q50 20 40 17.5Z" fill="${ink.base}"/><path d="M40.6 9Q50 6.8 59.4 9" stroke-width=".6"/>` +
        stitch('M40.8 15.4Q50 17.8 59.2 15.4', ink, 0.45)
      )
    default:
      return c.placket === 'openButtons'
        ? `<path d="M${pt(N)}L50 ${nd}L${pt(m(N))}" stroke="${ink.rib}" stroke-width="2.4"/>`
        : ''
  }
}

function topMotif(c: TopCraft, ink: Ink, S: Pt): string {
  const d = ink.detail
  switch (c.motif) {
    case 'cloud':
      return `<path d="M55 37.5q-.4-3.4 2.8-3.6q.6-3 3.8-2.2q2.8-.6 3 2.4q2.6.4 1.8 3.4zM58 36q1.2-1.6 2.6-.4" stroke="${d}" stroke-width=".9"/>`
    case 'emblem':
      return `<circle cx="58.5" cy="33.5" r="3.4" stroke="${d}" stroke-width=".9"/><path d="M55.9 35.1L57.6 32.1L58.6 33.6L59.6 31.6L61.2 35.1" stroke="${d}" stroke-width=".7"/>`
    case 'karst':
      return `<path d="M34 50L38.5 41L41.5 46L46.5 34L51 46L55 39.5L60.5 50L66 44L68.5 50" stroke="${d}" stroke-width="1.3"/><path d="M36 53.5H64" stroke="${d}" stroke-width=".7" stroke-dasharray="3 1.6"/>`
    case 'cable':
      return [41, 50, 59]
        .map(
          x =>
            `<path d="M${x - 2} 24${Array.from({length: 9}, (_, i) => `Q${x + (i % 2 ? -3 : 3)} ${28 + i * 6.5} ${x - 2 + (i % 2 ? 0 : 4)} ${31 + i * 6.5}`).join('')}" stroke="${ink.grain}" stroke-opacity=".28" stroke-width="1.1"/>`,
        )
        .join('')
    case 'badge':
      return `<path d="M${f(100 - S[0] + 3.5)} ${S[1] + 8}h5.2v4.4q0 2.8-2.6 3.8q-2.6-1-2.6-3.8z" fill="${ink.panel}" stroke="${d}" stroke-width=".7"/>`
    case 'graphic':
      return `<rect x="40" y="31" width="20" height="18" rx="1" fill="${d}" stroke="none"/><circle cx="54.5" cy="36.5" r="2.6" fill="${ink.glint}" stroke="none"/><path d="M40 49L44.5 40L47.5 44L51.5 36.5L56 44.5L60 41.5V49Z" fill="${ink.base}" stroke="none"/>`
    case 'patch':
      return (
        `<rect x="35.5" y="31.5" width="7.5" height="5.5" rx=".6" fill="${ink.panel}"/>` +
        stitch('M36.4 32.4H42.1V36.1H36.4Z', ink, 0.4)
      )
    default:
      return ''
  }
}

// ───────────────────────────── 下装 ─────────────────────────────

function bottomFlat(item: OutfitItemDef, c: BottomCraft, id: string): string {
  const ink = inkOf(item.colorHex, c)
  const cut = c.cut ?? {}
  const yh = c.length ? 95 - BOTTOM_HEM_HEIGHT[c.length] * 86 : 95
  const isShort = c.length === 'short' || c.length === 'knee'
  const hipO = 27.6 - (cut.thigh ?? 0) * 6
  let hemW = isShort ? 19 + (cut.flare ?? 0) * 12 : 14.6 * (1 + (cut.flare ?? 0) * 3.1 - (cut.taper ?? 0) * 2.4)
  hemW = Math.max(9.5, Math.min(27, hemW))
  const cx = 38.8 - Math.max(0, hemW - 14.6) * 0.28 + Math.max(0, 14.6 - hemW) * 0.15
  const hemO: Pt = [cx - hemW / 2, yh]
  const hemI: Pt = [Math.min(49.3, cx + hemW / 2), yh]
  const kneeY = Math.min(yh - 4, 64)
  const kneeO: Pt = [lerp([hipO, 27], hemO, (kneeY - 27) / (yh - 27))[0] - (cut.knee ?? 0) * 3, kneeY]
  const crotch: Pt = [50, 35]
  const W: Pt = [30.5, 9]
  const hip: Pt = [hipO, 27]
  const sil = `M${pt(W)}L${pt(m(W))}Q${pt([100 - hipO + 0.6, 16])} ${pt(m(hip))}L${pt(m(kneeO))}L${pt(m(hemO))}L${pt(m(hemI))}L${pt(crotch)}L${pt(hemI)}L${pt(hemO)}L${pt(kneeO)}L${pt(hip)}Q${pt([hipO - 0.6, 16])} ${pt(W)}Z`
  let body = `<path d="${sil}" fill="${ink.base}"/>`
  let over = ''
  if (c.block === 'lowerleg')
    over += `<g clip-path="url(#${id}c)"><rect x="0" y="${f(kneeY + 2)}" width="100" height="60" fill="${ink.panel}" stroke="none"/></g><path d="M0 ${f(kneeY + 2)}H100" clip-path="url(#${id}c)"/>`
  if (c.knee === 'fade')
    body += `<g clip-path="url(#${id}c)"><ellipse cx="${f(cx)}" cy="46" rx="6" ry="13" fill="#fff" fill-opacity=".16" stroke="none"/><ellipse cx="${f(100 - cx)}" cy="46" rx="6" ry="13" fill="#fff" fill-opacity=".16" stroke="none"/></g>`
  // 腰头
  const elastic = c.front === 'drawcord' || c.hem === 'elastic'
  over += `<path d="M30.5 9H69.5L69.8 14.6H30.2Z" fill="${c.front === 'sash' ? ink.panel : elastic ? ink.rib : mix(ink.base, '#000000', 0.06)}"/>`
  if (elastic)
    over += Array.from(
      {length: 13},
      (_, i) => `<path d="M${32 + i * 3} 10V13.6" stroke-width=".35" stroke-opacity=".6"/>`,
    ).join('')
  else over += stitch('M31 13.2H69', ink, 0.45)
  const loops = c.fabric === 'denim' || c.front === 'fly' || c.front === 'crease' || c.front === 'pleats'
  if (loops && !elastic)
    over += [34, 43.5, 56.5, 66]
      .map(x => `<rect x="${x - 0.7}" y="8.4" width="1.4" height="6.8" rx=".3" fill="${ink.base}" stroke-width=".5"/>`)
      .join('')
  // 门襟
  if (c.front === 'fly' || c.front === 'crease' || c.front === 'pleats') {
    over += `<path d="M50 14.6V33.6"/>${stitch('M52.6 14.8V28.4Q52.6 31.4 50.2 32.6', ink)}`
    if (!elastic) over += button(50, 11.8, ink, 0.95)
  }
  if (c.front === 'crease')
    over += both(
      mm => `<path d="M${pt(mm([cx + 0.5, 16]))}L${pt(mm([cx, yh - 0.5]))}" stroke-opacity=".45" stroke-width=".6"/>`,
    )
  if (c.front === 'pleats')
    over += both(
      mm =>
        `<path d="M${pt(mm([41, 14.6]))}Q${pt(mm([41.4, 20]))} ${pt(mm([40.6, 25]))}M${pt(mm([44.2, 14.6]))}L${pt(mm([44.4, 21]))}" stroke-width=".6"/>`,
    )
  if (c.front === 'drawcord')
    over += `<path d="M48.6 12Q47.4 18 46.8 24M51.4 12Q52.6 18 53.2 24" stroke="${ink.detail}" stroke-width=".9"/><rect x="46.2" y="23.6" width="1.2" height="2.6" rx=".4" fill="${ink.glint}" stroke-width=".3"/><rect x="52.6" y="23.6" width="1.2" height="2.6" rx=".4" fill="${ink.glint}" stroke-width=".3"/>`
  if (c.front === 'sash')
    over += `<path d="M55 10.5Q58 12 57.4 15.8L55.6 30L58.6 29.4L59.6 15.4" fill="${ink.panel}"/><circle cx="56.6" cy="12" r="1.8" fill="${ink.panel}"/>`
  // 口袋
  switch (c.pocket) {
    case 'slant':
    case 'slantzip':
    case 'zip':
      over += both(
        mm =>
          `<path d="M${pt(mm([c.pocket === 'zip' ? 33.4 : 35.5, 14.6]))}L${pt(mm([hipO + 1.8, 26]))}" ${c.pocket === 'slant' ? '' : `stroke="${ink.glint}" stroke-width="1" stroke-dasharray=".5 .45"`}/>`,
      )
      if (c.pocket !== 'slant')
        over += both(
          mm =>
            `<rect x="${f(mm([hipO + 1.4, 0])[0] - 0.6)}" y="24.4" width="1.3" height="2.8" rx=".4" fill="${ink.glint}" stroke-width=".35"/>`,
        )
      break
    case 'jeans':
      over +=
        both(mm => `<path d="M${pt(mm([36, 14.6]))}Q${pt(mm([36.2, 23.4]))} ${pt(mm([hipO + 0.8, 24.2]))}"/>`) +
        stitch('M60.2 16H64.4V20.6H60.2Z', ink, 0.45) +
        both(mm => `<circle cx="${f(mm([35.6, 0])[0])}" cy="15.6" r=".55" fill="${ink.glint}" stroke="none"/>`)
      break
    case 'welt':
      over += both(mm => `<path d="M${pt(mm([33.5, 18.5]))}L${pt(mm([40.5, 18.5]))}" stroke-width="1.7"/>`)
      break
    case 'cargo':
    case 'cargoFront': {
      const x0 = c.pocket === 'cargo' ? hipO + 0.4 : cx - 5.5
      const w = c.pocket === 'cargo' ? 9 : 11
      over += both(mm => {
        const a = mm([x0, 40])[0]
        const b = mm([x0 + w, 40])[0]
        const L = Math.min(a, b)
        return (
          `<path d="M${f(L)} 40H${f(L + w)}V53.5H${f(L)}Z" fill="${ink.base}"/>` +
          stitch(`M${f(L + 0.9)} 41.5V52.6H${f(L + w - 0.9)}V41.5`, ink, 0.45) +
          `<path d="M${f(L - 0.4)} 38.2H${f(L + w + 0.4)}V42.4H${f(L - 0.4)}Z" fill="${ink.base}"/>`
        )
      })
      break
    }
  }
  // 膝
  const kY = Math.min(kneeY, yh - 6)
  if (!isShort || c.length === 'knee') {
    if (c.knee === 'darts')
      over += both(
        mm =>
          `<path d="M${pt(mm([cx - 3.6, kY - 1]))}Q${pt(mm([cx, kY + 1]))} ${pt(mm([cx + 3.6, kY - 1]))}" stroke-width=".6"/>`,
      )
    if (c.knee === 'armor')
      over += both(
        mm =>
          `<rect x="${f(Math.min(mm([cx - 4.2, 0])[0], mm([cx + 4.2, 0])[0]))}" y="${f(kY - 6)}" width="8.4" height="10" rx="3" fill="${ink.panel}"/>`,
      )
    if (c.knee === 'panel')
      over += both(
        mm =>
          `<path d="M${pt(mm([hemO[0] + 0.6, kY - 6]))}L${pt(mm([Math.min(48.6, hemI[0] + 0.4), kY - 6]))}M${pt(mm([hemO[0] + 0.6, kY + 5]))}L${pt(mm([Math.min(48.6, hemI[0] + 0.4), kY + 5]))}" stroke-width=".6"/>`,
      )
    if (c.knee === 'accordion')
      over += both(mm =>
        [-3, 0, 3]
          .map(
            o =>
              `<path d="M${pt(mm([cx - 4, kY + o]))}Q${pt(mm([cx, kY + o + 1.4]))} ${pt(mm([cx + 4, kY + o]))}" stroke-width=".5"/>`,
          )
          .join(''),
      )
  }
  // 侧缝
  const sideLine = (o: number, col: string, w: number) =>
    both(
      mm =>
        `<path d="M${pt(mm([hipO + o, 27]))}L${pt(mm([hemO[0] + o, yh - 0.6]))}" stroke="${col}" stroke-width="${w}"/>`,
    )
  if (c.side === 'piping' || c.side === 'pipingReflect') over += sideLine(0.9, ink.detail, 0.9)
  if (c.side === 'reflect' || c.side === 'pipingReflect') over += sideLine(2.4, ink.glint, 1.4)
  if (c.side === 'stripe2') over += sideLine(1.1, ink.panel, 0.9) + sideLine(2.9, ink.panel, 0.9)
  // 裤脚
  const hemBand = (h: number, fill: string) =>
    both(
      mm =>
        `<path d="${poly(mm([hemO[0] + 0.3, yh - h]), mm([hemI[0] - 0.3, yh - h]), mm(hemI), mm(hemO))}" fill="${fill}"/>`,
    )
  switch (c.hem) {
    case 'rib':
      over += hemBand(4.4, ink.rib)
      break
    case 'elastic':
      over += both(mm =>
        Array.from(
          {length: 4},
          (_, i) => `<path d="M${pt(mm([hemO[0] + 2 + (i * (hemW - 4)) / 3, yh - 2.6]))}V${f(yh)}" stroke-width=".4"/>`,
        ).join(''),
      )
      break
    case 'turnup':
    case 'selvedge':
      over += hemBand(3.6, mix(ink.base, '#ffffff', 0.05))
      if (c.hem === 'selvedge')
        over += both(
          mm =>
            `<path d="M${pt(mm([hemO[0] + 0.6, yh - 1.8]))}L${pt(mm([hemI[0] - 0.6, yh - 1.8]))}" stroke="#b8453a" stroke-width=".6"/>`,
        )
      break
    case 'fray':
      over += both(
        mm =>
          `<path d="M${pt(mm(hemO))}${Array.from({length: 6}, (_, i) => `L${pt(mm([hemO[0] + ((i + 0.5) * hemW) / 6, yh + (i % 2 ? 0 : 1.1)]))}`).join('')}" stroke="${mix(ink.base, '#ffffff', 0.4)}" stroke-width=".7"/>`,
      )
      break
    case 'zipvent':
      over += both(
        mm =>
          `<path d="M${pt(mm([hemO[0] + 0.8, yh - 8]))}L${pt(mm([hemO[0] + 0.5, yh]))}" stroke="${ink.glint}" stroke-width="1" stroke-dasharray=".5 .45"/>`,
      )
      break
    case 'split':
      over += both(
        mm => `<path d="M${pt(mm([hemO[0] + 0.4, yh - 5]))}L${pt(mm([hemO[0] + 0.2, yh]))}" stroke-width="1"/>`,
      )
      break
    default:
      over += both(mm =>
        stitch(
          `M${pt(mm([hemO[0] + 0.6, yh - (c.hem === 'deep' ? 3.2 : 1.6)]))}L${pt(mm([hemI[0] - 0.6, yh - (c.hem === 'deep' ? 3.2 : 1.6)]))}`,
          ink,
          0.45,
        ),
      )
  }
  const lift = f((yh - 95) / 2)
  return shell(id, `0 ${lift} 100 100`, sil, ink, c.fabric, body, over)
}

// ───────────────────────────── 鞋 ─────────────────────────────

interface ShoeShape {
  upper: string
  sole: string
  soleTop: number
  extra?: (ink: Ink, s: ShoeCraft) => string
}

const G = 82

function shoeShape(kind: ShoeCraft['kind']): ShoeShape {
  const sole = (h: number, toeLift = 0) =>
    `M8 ${G - h}L94 ${G - h - toeLift}Q97.5 ${G - h * 0.5 - toeLift} 94.5 ${G}H11Q6.5 ${G - h * 0.5} 8 ${G - h}Z`
  const eyes = (pts: Pt[], ink: Ink, s: ShoeCraft) =>
    pts
      .map((p, i) =>
        i < pts.length - 1
          ? `<path d="M${pt(p)}L${pt([pts[i + 1][0] + 2.2, pts[i + 1][1] - 3.2])}" stroke="${s.lace}" stroke-width="1.2"/>`
          : '',
      )
      .join('') +
    pts.map(p => `<circle cx="${f(p[0])}" cy="${f(p[1])}" r=".55" fill="${ink.glint}" stroke="none"/>`).join('')
  switch (kind) {
    case 'hightop':
    case 'hoop': {
      const h = kind === 'hoop' ? 10 : 7
      return {
        soleTop: G - h,
        sole: sole(h),
        upper: `M11 ${G - h}C8.5 56 10 38 13.5 27L36 25L41.5 23.5L45 28Q53 46 68 55Q89 61 93.5 ${G - h}Z`,
        extra: (ink, s) =>
          (kind === 'hoop'
            ? `<path d="M13.5 27L36 25L37 30.5L14 33Z" fill="${s.trim}"/><path d="M12 ${G - h - 2}Q30 52 58 58Q75 62 86 ${G - h - 2}" fill="${s.trim}"/>`
            : `<circle cx="24" cy="44" r="3.6" fill="${s.trim}"/><circle cx="24" cy="44" r="1.6" fill="${ink.glint}" stroke="none"/>`) +
          `<path d="M74 ${G - h}Q79 58 93.5 ${G - h - 1}" fill="${mix(s.sole, '#ffffff', 0.1)}"/>` +
          eyes(
            [
              [45.5, 30],
              [49, 36.5],
              [53, 42.5],
              [57.5, 48],
              [62.5, 52.5],
            ],
            ink,
            s,
          ),
      }
    }
    case 'runner':
      return {
        soleTop: G - 8,
        sole: `M8 ${G - 9}Q50 ${G - 7} 94 ${G - 11}Q98 ${G - 9} 95 ${G - 4}Q90 ${G} 80 ${G}H13Q6.5 ${G - 3} 8 ${G - 9}Z`,
        upper: `M10 ${G - 9}C8 62 10 55 13 50.5L16 49Q27 53 39 48L45 43L50 42.5L53 46.5Q70 55 85 60.5Q95 64.5 94 ${G - 11}Z`,
        extra: (ink, s) =>
          `<path d="M12 ${G - 6}Q50 ${G - 3} 92 ${G - 7}" stroke="${s.trim}" stroke-width="1.4" fill="none"/>` +
          `<path d="M26 ${G - 10}Q38 60 56 51L60 53.5Q44 62 34 ${G - 9.5}Z" fill="${s.trim}"/>` +
          `<path d="M10 ${G - 9}C8 62 10 55 13 50.5L16 49L18.5 ${G - 9}Z" fill="${s.trim}"/>` +
          eyes(
            [
              [47, 46.5],
              [51.5, 49.5],
              [56, 52.5],
              [60.5, 55],
            ],
            ink,
            s,
          ),
      }
    case 'chunky':
      return {
        soleTop: G - 13,
        sole: `M7 ${G - 13}Q20 ${G - 15} 32 ${G - 12.5}Q55 ${G - 14} 75 ${G - 13}Q90 ${G - 14} 95 ${G - 12}Q98.5 ${G - 6} 95 ${G}H10Q5 ${G - 6} 7 ${G - 13}Z`,
        upper: `M9.5 ${G - 13}C7.5 58 9 51 13 47L17 46.5Q28 50 39 46L45 41L50.5 40.5L54 45Q70 53 84 58Q95 62 94.5 ${G - 13}Z`,
        extra: (ink, s) =>
          `<path d="M10 ${G - 6}Q50 ${G - 4} 95 ${G - 6}" stroke="${s.trim}" stroke-width=".8" fill="none"/>` +
          `<path d="M70 ${G - 13}Q78 56 94.5 ${G - 14}L94 ${G - 13}Z" fill="${s.trim}"/>` +
          `<path d="M24 ${G - 13}Q30 56 48 50L56 52Q42 60 40 ${G - 13}Z" fill="${s.trim}"/>` +
          `<path d="M9.5 ${G - 13}C7.5 58 9 51 13 47L17 46.5Q19 58 21 ${G - 13}Z" fill="${s.trim}"/>` +
          eyes(
            [
              [47, 44.5],
              [51.5, 48],
              [56, 51],
              [61, 54],
            ],
            ink,
            s,
          ),
      }
    case 'trail':
      return {
        soleTop: G - 10,
        sole: sole(10, 2) + Array.from({length: 11}, (_, i) => `M${13 + i * 7.6} ${G}v1.8h4.4v-1.8`).join(''),
        upper: `M10 ${G - 10}C8 60 10 50 13 45.5L17 44.5Q28 48 38 44L44 39.5L49.5 39L53 43.5Q69 51 83 57Q95 62.5 94 ${G - 12}Z`,
        extra: (ink, s) =>
          `<path d="M76 ${G - 11}Q80 59 94 ${G - 12.5}Z" fill="${s.trim}"/>` +
          `<path d="M28 ${G - 10}L36 52L42 50.5L50 ${G - 10.5}" fill="none" stroke="${s.trim}" stroke-width="1.6"/>` +
          eyes(
            [
              [46, 43],
              [51, 46.5],
              [56, 50],
              [61, 53.5],
            ],
            ink,
            s,
          ) +
          `<rect x="42" y="38.5" width="2.4" height="3.4" rx=".8" fill="${s.trim}" stroke-width=".4"/>`,
      }
    case 'slipon':
    case 'cloth':
      return {
        soleTop: G - (kind === 'cloth' ? 9 : 7),
        sole: sole(kind === 'cloth' ? 9 : 7),
        upper: `M11 ${G - (kind === 'cloth' ? 9 : 7)}C9 63 10.5 56 14 53Q30 56 45 51.5Q55 49.5 60 51.5Q80 57 89 62.5Q94.5 66.5 93.5 ${G - (kind === 'cloth' ? 9 : 7)}Z`,
        extra: (ink, s) =>
          kind === 'cloth'
            ? `<path d="M10 ${G - 6}H95M10.5 ${G - 3}H95" stroke="${scaleHex(s.sole, 0.82)}" stroke-width=".5" fill="none"/>` +
              Array.from(
                {length: 14},
                (_, i) =>
                  `<circle cx="${14 + i * 5.8}" cy="${G - 4.5}" r=".35" fill="${scaleHex(s.sole, 0.6)}" stroke="none"/>`,
              ).join('') +
              `<path d="M57 51.5Q72 54 88 62" stroke="${ink.stitch}" stroke-width=".6" stroke-dasharray="1.2 .9" fill="none"/><path d="M38 52.5L41 60L44 52" fill="${ink.inside}"/>`
            : `<path d="M47 51.5L50 58L53 51" fill="${scaleHex(ink.base, 0.6)}"/><path d="M12 ${G - 4}H95" stroke="${s.trim}" stroke-width="1.2" fill="none"/>` +
              `<path d="M60 51.6Q78 55.5 91 66" stroke="${ink.stitch}" stroke-width=".6" stroke-dasharray="1.2 .9" fill="none"/>`,
      }
    case 'derby':
    case 'loafer':
      return {
        soleTop: G - 5,
        sole: `M9 ${G - 5}L96 ${G - 5}Q98 ${G - 3} 96 ${G - 1.4}L40 ${G - 1.4}V${G}H9.5Q8 ${G - 2.4} 9 ${G - 5}Z`,
        upper:
          kind === 'derby'
            ? `M10.5 ${G - 5}C8.5 64 10 57 13.5 53Q27 56 41 50.5L46 46L51 46.5Q72 56 88 63Q97 67 96 ${G - 5}Z`
            : `M10.5 ${G - 5}C8.5 64 10 58 13.5 54.5Q32 57.5 50 53.5Q60 52.5 66 54Q84 59 92 65Q97 69 96 ${G - 5}Z`,
        extra: (ink, s) =>
          `<path d="M10 ${G - 5}H96" stroke="${ink.stitch}" stroke-width=".5" stroke-dasharray="1 .8" fill="none" transform="translate(0 -1.2)"/>` +
          `<path d="M80 63Q90 64 94 70" stroke="#fff" stroke-opacity=".35" stroke-width="1.4" fill="none"/>` +
          (kind === 'derby'
            ? `<path d="M41 50.5Q50 60 58 ${G - 5}" fill="none"/>` +
              eyes(
                [
                  [46.5, 48.5],
                  [50.5, 51],
                  [54.5, 53.5],
                ],
                ink,
                s,
              )
            : `<path d="M64 54Q72 53.6 80 57.6Q88 61.4 92 66" fill="none" stroke-width=".7"/><path d="M50 53.6L64 54.4L65.5 59.6L51 59Z" fill="${s.trim}"/><path d="M55 56.4L60.5 56.6" stroke-width="1.2"/>`),
      }
    case 'chelsea':
    case 'workboot':
      return {
        soleTop: G - (kind === 'workboot' ? 9 : 5.5),
        sole:
          kind === 'workboot'
            ? sole(9) + Array.from({length: 10}, (_, i) => `M${14 + i * 8} ${G}v1.6h4.6v-1.6`).join('')
            : `M9 ${G - 5.5}L96 ${G - 5.5}Q98 ${G - 3} 96 ${G - 1.4}L38 ${G - 1.4}V${G}H9.5Q8 ${G - 2.6} 9 ${G - 5.5}Z`,
        upper:
          kind === 'workboot'
            ? `M10.5 ${G - 9}C8 50 9.5 32 12 21L40 19L44 22Q50 42 62 51Q88 58 94 ${G - 9}Z`
            : `M10.5 ${G - 5.5}C8 52 9.5 37 12 27L41 25.5Q44 43 56 51Q86 58 95.5 ${G - 5.5}Z`,
        extra: (ink, s) =>
          kind === 'workboot'
            ? `<path d="M12 21L40 19L40.6 24L12.4 26Z" fill="${mix(ink.base, '#000000', 0.15)}"/><path d="M74 ${G - 9}Q78 57 94 ${G - 9.5}" fill="${ink.base}"/>` +
              eyes(
                [
                  [43, 25.5],
                  [45.2, 31],
                  [47.8, 36.5],
                  [51, 41.5],
                  [54.8, 46],
                  [59, 49.5],
                ],
                ink,
                s,
              ) +
              `<path d="M10 ${G - 9}H95" stroke="${ink.stitch}" stroke-width=".5" stroke-dasharray="1 .8" fill="none" transform="translate(0 -1.3)"/>`
            : `<path d="M22 26.4L35 25.8L31 50Q29.5 52.6 27.6 50Z" fill="${s.trim}"/><path d="M24 26.4L29.5 48M32.5 26L29.5 48" stroke-width=".35" fill="none"/>` +
              `<path d="M9.5 25.6Q10.5 20 13.5 20.6L15 26.6" fill="${s.trim}"/><path d="M78 62Q90 63 94 70" stroke="#fff" stroke-opacity=".3" stroke-width="1.4" fill="none"/>`,
      }
    case 'sandal':
      return {
        soleTop: G - 6,
        sole: sole(6),
        upper: `M12 ${G - 6}Q11 ${G - 9} 14 ${G - 9}H92Q95 ${G - 8} 94 ${G - 6}Z`,
        extra: (ink, s) =>
          `<path d="M60 ${G - 8}Q66 60 76 59Q84 60 86 ${G - 8}" fill="none" stroke="${ink.base}" stroke-width="4.4"/><path d="M60 ${G - 8}Q66 60 76 59Q84 60 86 ${G - 8}" fill="none" stroke="${ink.line}" stroke-width=".6"/>` +
          `<path d="M34 ${G - 8}Q40 55 52 54Q58 56 58 ${G - 8}" fill="none" stroke="${ink.base}" stroke-width="4.4"/><path d="M34 ${G - 8}Q40 55 52 54Q58 56 58 ${G - 8}" fill="none" stroke="${ink.line}" stroke-width=".6"/>` +
          `<path d="M15 ${G - 8}Q14 58 20 54Q27 56 30 ${G - 9}" fill="none" stroke="${ink.base}" stroke-width="3.6"/><rect x="18.5" y="53" width="3.4" height="3" rx=".6" fill="${ink.glint}" stroke-width=".4"/>` +
          `<path d="M14 ${G - 9}H92" stroke="${s.trim}" stroke-width=".7" fill="none"/>`,
      }
    default:
      return {
        soleTop: G - 7,
        sole: sole(7),
        upper: `M11 ${G - 7}C9 63 10.5 55 14.5 51.5Q26 54.5 38 50L44 44.5L49 44L52 48Q71 57 87 62.5Q94.5 65.5 93.5 ${G - 7}Z`,
        extra: (ink, s) =>
          `<path d="M76 ${G - 7}Q80 61 93.5 ${G - 8}Z" fill="${s.trim}"/>` +
          `<path d="M11 ${G - 7}C9 63 10.5 55 14.5 51.5L19 52.5Q18 63 20.5 ${G - 7}Z" fill="${s.trim}"/>` +
          `<path d="M24 ${G - 7}Q31 58 52 50" stroke="${ink.stitch}" stroke-width=".55" stroke-dasharray="1.2 .9" fill="none"/>` +
          eyes(
            [
              [46, 47.5],
              [50.5, 50.5],
              [55, 53.5],
              [60, 56.2],
            ],
            ink,
            s,
          ),
      }
  }
}

function shoeFlat(item: OutfitItemDef, s: ShoeCraft, id: string): string {
  const leather = s.kind === 'derby' || s.kind === 'loafer' || s.kind === 'chelsea' || s.kind === 'workboot'
  const ink = inkOf(item.colorHex, {
    stitch: leather ? '~1.35' : undefined,
    detail: s.trim,
    panel: s.trim,
    glint: '#c9ccd1',
  })
  const shape = shoeShape(s.kind)
  const body = `<path d="${shape.upper}" fill="${ink.base}"/>`
  const over =
    (shape.extra?.(ink, s) ?? '') +
    `<path d="${shape.sole}" fill="${s.sole}" stroke="${mix(s.sole, '#000000', 0.55)}" stroke-width="1"/>`
  return shell(
    id,
    '0 6 100 82',
    shape.upper,
    ink,
    leather ? 'leather' : s.kind === 'cloth' || s.kind === 'hightop' ? 'canvas' : 'plain',
    body,
    over,
  )
}

// ───────────────────────────── 配饰 ─────────────────────────────

function accFlat(item: OutfitItemDef, id: string): string {
  const ink = inkOf(item.colorHex)
  const a = item.accentHex ?? ink.detail
  let sil: string
  let over = ''
  if (item.slot === 'hat') {
    if (item.id.includes('helmet')) {
      sil = 'M16 62Q15 30 48 26Q82 26 86 54L88 62Z'
      over = `<path d="M30 34Q44 30 58 33M26 44Q46 38 68 42" stroke="${ink.inside}" stroke-width="2.4"/><path d="M72 46L94 50L92 58L74 58Z" fill="${a}"/><path d="M24 62Q26 74 34 76M78 62Q74 74 66 76" stroke="${ink.detail}" stroke-width="1.4"/>`
    } else if (item.id.includes('visor')) {
      sil = 'M14 50Q50 40 86 50V60Q50 52 14 60Z'
      over = `<path d="M60 56Q82 54 96 64Q78 70 56 62Z" fill="${a}"/>${stitch('M16 55Q50 46 84 55', ink)}`
    } else {
      sil = 'M14 62Q14 30 46 28Q74 28 78 60Z'
      over =
        `<path d="M74 58Q88 56 98 64Q86 70 70 66Z" fill="${a}"/><path d="M46 28V62M30 32Q34 48 30 62M62 31Q58 46 62 61" stroke-width=".7"/><circle cx="46" cy="27.6" r="1.8" fill="${ink.base}"/>` +
        stitch('M15 58Q46 54 76 57', ink)
    }
  } else if (item.id.includes('pack')) {
    sil = 'M26 26Q26 18 36 18H64Q74 18 74 26V82Q74 88 66 88H34Q26 88 26 82Z'
    over =
      `<path d="M42 18Q42 10 50 10Q58 10 58 18" stroke-width="1.6"/><path d="M32 52H68V78Q68 82 64 82H36Q32 82 32 78Z" fill="${a}"/><path d="M33 55H67" stroke="${ink.glint}" stroke-width="1" stroke-dasharray=".5 .45"/>` +
      stitch('M30 24H70', ink)
  } else if (item.id.includes('sling')) {
    sil = 'M18 56Q16 40 32 38H70Q84 40 82 56Q80 70 64 72H36Q20 70 18 56Z'
    over =
      `<path d="M24 40Q40 6 82 16" stroke="${a}" stroke-width="3.2"/><path d="M26 46Q50 42 76 46" stroke="${ink.glint}" stroke-width="1" stroke-dasharray=".5 .45"/>` +
      stitch('M24 60Q50 66 76 60', ink)
  } else if (item.id.includes('satchel')) {
    sil = 'M20 36H80V84H20Z'
    over =
      `<path d="M20 36H80V60Q50 66 20 60Z" fill="${mix(ink.base, '#000000', 0.08)}"/><rect x="45" y="56" width="10" height="7" rx="1" fill="${a}"/><path d="M26 36Q24 12 50 10Q76 12 74 36" stroke-width="1.8"/>` +
      stitch('M23 39H77', ink)
  } else {
    sil = 'M24 34H76L80 86H20Z'
    over =
      `<path d="M36 34Q36 14 50 14Q64 14 64 34" stroke="${a}" stroke-width="2.2"/>` +
      stitch('M26 40H74', ink) +
      `<rect x="38" y="52" width="24" height="16" rx="1" fill="${a}" fill-opacity=".85"/>`
  }
  return shell(id, '0 0 100 100', sil, ink, 'canvas', `<path d="${sil}" fill="${ink.base}"/>`, over)
}

// ───────────────────────────── 入口 ─────────────────────────────

/** 一件单品的平铺线稿 SVG 字符串。 */
export function itemFlat(item: OutfitItemDef): string {
  const id = `bq${(++serial).toString(36)}`
  if (item.slot === 'top') {
    const c = TOP_CRAFT[item.id]
    return topFlat(item, c ?? FALLBACK_TOP, id)
  }
  if (item.slot === 'bottom') return bottomFlat(item, BOTTOM_CRAFT[item.id] ?? FALLBACK_BOTTOM, id)
  if (item.slot === 'shoes')
    return shoeFlat(
      item,
      SHOE_CRAFT[item.id] ?? {
        kind: 'court',
        trim: scaleHex(item.colorHex, 0.75),
        sole: '#ece8de',
        lace: '#ece8de',
        lift: 0.3,
      },
      id,
    )
  return accFlat(item, id)
}

/** 一身搭配的拼图（上衣、下装、鞋），用于成套卡与街拍候选。 */
export function lookFlat(items: Readonly<Pick<EquippedOutfit, 'top' | 'bottom' | 'shoes'>>): string {
  const nest = (svg: string, x: number, y: number, w: number, h: number) =>
    svg.replace('<svg class="bq-flat"', `<svg x="${x}" y="${y}" width="${w}" height="${h}"`)
  const top = OUTFIT_ITEMS_BY_ID[items.top]
  const bottom = OUTFIT_ITEMS_BY_ID[items.bottom]
  const shoes = OUTFIT_ITEMS_BY_ID[items.shoes]
  return (
    `<svg class="bq-flat" viewBox="0 0 100 100" aria-hidden="true">` +
    (bottom ? nest(itemFlat(bottom), 30, 34, 56, 64) : '') +
    (top ? nest(itemFlat(top), 4, 2, 60, 60) : '') +
    (shoes ? nest(itemFlat(shoes), 56, 2, 40, 33) : '') +
    `</svg>`
  )
}

const FALLBACK_TOP: TopCraft = {
  fabric: 'jersey',
  neck: 'rib',
  placket: 'none',
  pocket: 'none',
  shoulder: 'setin',
  cuff: 'none',
  stripes: 'none',
  layer: 'none',
  motif: 'none',
  stitch: '~.8',
  detail: '~.7',
  glint: '#c9ccd1',
  panel: '~.8',
  sleeve: 'short',
}
const FALLBACK_BOTTOM: BottomCraft = {
  fabric: 'twill',
  front: 'fly',
  pocket: 'slant',
  knee: 'none',
  hem: 'plain',
  side: 'none',
  block: 'none',
  drape: 0.04,
  stitch: '~.8',
  detail: '~.7',
  glint: '#c9ccd1',
  panel: '~.8',
}
