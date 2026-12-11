// IDOK-1212 — Shared 1024x1024 procedural CanvasTexture atlas for the Osmanthus bus-stop installation.
import * as THREE from 'three'

export const ATLAS_W = 1024
export const ATLAS_H = 1024
export const UV_SOLID = [8 / ATLAS_W, 1 - 56 / ATLAS_H, 56 / ATLAS_W, 1 - 8 / ATLAS_H] as const
export const UV_MARQUEE = [82 / ATLAS_W, 1 - 198 / ATLAS_H, 998 / ATLAS_W, 1 - 18 / ATLAS_H] as const
export const UV_LIGHTBOX = [22 / ATLAS_W, 1 - 788 / ATLAS_H, 478 / ATLAS_W, 1 - 232 / ATLAS_H] as const
export const UV_STANDEE = [512 / ATLAS_W, 1 - 808 / ATLAS_H, 908 / ATLAS_W, 1 - 232 / ATLAS_H] as const
export const UV_POLE_BANNER = [512 / ATLAS_W, 1 - 1002 / ATLAS_H, 1002 / ATLAS_W, 1 - 842 / ATLAS_H] as const

function drawMiniFloret(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string, core: string) {
  ctx.fillStyle = color
  for (let i = 0; i < 4; i++) {
    const a = i * (Math.PI / 2) + 0.35
    ctx.beginPath()
    ctx.ellipse(cx + Math.cos(a) * r * 0.55, cy + Math.sin(a) * r * 0.55, r * 0.46, r * 0.36, a, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.fillStyle = core
  ctx.beginPath()
  ctx.arc(cx, cy, r * 0.22, 0, Math.PI * 2)
  ctx.fill()
}

function drawOsmanthusMascot(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  scale: number,
  withLegs: boolean,
  outlineWidth: number,
) {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.scale(scale, scale)

  const traceSilhouette = () => {
    // Teardrop / osmanthus-bud body
    ctx.beginPath()
    ctx.moveTo(0, -138)
    ctx.bezierCurveTo(32, -132, 92, -32, 94, 42)
    ctx.bezierCurveTo(96, 108, 52, 134, 0, 134)
    ctx.bezierCurveTo(-52, 134, -96, 108, -94, 42)
    ctx.bezierCurveTo(-92, -32, -32, -132, 0, -138)
    ctx.closePath()
  }

  const drawParts = (strokeOnly: boolean) => {
    if (strokeOnly) {
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'
      ctx.strokeStyle = '#f4f5f6'
      ctx.fillStyle = '#f4f5f6'
      ctx.lineWidth = outlineWidth
    }

    // Crown sprout bud leaves
    for (const dir of [-1, 1] as const) {
      ctx.save()
      ctx.translate(dir * 12, -134)
      ctx.rotate(dir * 0.48)
      ctx.beginPath()
      ctx.ellipse(dir * 18, -14, 24, 11, dir * 0.35, 0, Math.PI * 2)
      if (strokeOnly) {
        ctx.stroke()
        ctx.fill()
      } else {
        ctx.fillStyle = '#6f9c3e'
        ctx.fill()
      }
      ctx.restore()
    }

    // Little stubby legs (for standee)
    if (withLegs) {
      for (const dir of [-1, 1] as const) {
        ctx.beginPath()
        ctx.ellipse(dir * 34, 148, 18, 28, dir * 0.08, 0, Math.PI * 2)
        if (strokeOnly) {
          ctx.stroke()
          ctx.fill()
        } else {
          ctx.fillStyle = '#df9e12'
          ctx.fill()
        }
      }
    }

    // Waving right arm + holding sprig & left arm
    for (const dir of [-1, 1] as const) {
      ctx.beginPath()
      ctx.ellipse(dir * 98, dir > 0 ? 12 : 42, 26, 15, dir * -0.45, 0, Math.PI * 2)
      if (strokeOnly) {
        ctx.stroke()
        ctx.fill()
      } else {
        ctx.fillStyle = '#eab422'
        ctx.fill()
      }
    }
    if (withLegs) {
      // Base anchoring pedestal tongue so die-cut cutout sits firmly into yellow plinth
      ctx.beginPath()
      ctx.rect(-56, 146, 112, 34)
      if (strokeOnly) {
        ctx.stroke()
        ctx.fill()
      } else {
        ctx.fillStyle = '#e2aa18'
        ctx.fill()
      }
    }

    // Main teardrop body
    traceSilhouette()
    if (strokeOnly) {
      ctx.stroke()
      ctx.fill()
    } else {
      const grad = ctx.createRadialGradient(-24, -46, 16, 0, 26, 160)
      grad.addColorStop(0, '#f8dc62')
      grad.addColorStop(0.62, '#eab722')
      grad.addColorStop(1, '#d38f10')
      ctx.fillStyle = grad
      ctx.fill()

      // Soft warm crown blush highlight
      ctx.fillStyle = 'rgba(255, 248, 204, 0.38)'
      ctx.beginPath()
      ctx.ellipse(-26, -54, 24, 42, 0.3, 0, Math.PI * 2)
      ctx.fill()

      // Rosy cheeks
      ctx.fillStyle = 'rgba(238, 142, 118, 0.72)'
      ctx.beginPath()
      ctx.ellipse(-44, 34, 18, 11, -0.1, 0, Math.PI * 2)
      ctx.fill()
      ctx.beginPath()
      ctx.ellipse(44, 34, 18, 11, 0.1, 0, Math.PI * 2)
      ctx.fill()

      // Glossy friendly dark eyes + highlight dot
      for (const dir of [-1, 1] as const) {
        ctx.fillStyle = '#2a1d12'
        ctx.beginPath()
        ctx.ellipse(dir * 26, 10, 9.5, 13, 0, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = '#ffffff'
        ctx.beginPath()
        ctx.arc(dir * 26 - 3, 5, 3.6, 0, Math.PI * 2)
        ctx.fill()
      }

      // Friendly smile
      ctx.strokeStyle = '#6f3218'
      ctx.lineWidth = 4.5
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.arc(0, 22, 16, 0.2 * Math.PI, 0.8 * Math.PI)
      ctx.stroke()

      // Held mini osmanthus bloom near waving hand
      drawMiniFloret(ctx, 116, -8, 18, '#f5d24e', '#d67e12')
    }
  }

  if (outlineWidth > 0) drawParts(true)
  drawParts(false)
  ctx.restore()
}

export function createOsmanthusAtlasTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = ATLAS_W
  canvas.height = ATLAS_H
  const ctx = canvas.getContext('2d')
  if (!ctx) return null

  ctx.clearRect(0, 0, ATLAS_W, ATLAS_H)

  // 1. Solid opaque white texel block [0..64, 0..64] for vertex-colored 3D steel, typography & base
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, 64, 64)

  // 2. Openwork roof marquee cutout lettering [80..1000, 16..200] (alpha=0 background!)
  ctx.save()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.fillStyle = '#ffffff'
  // Crisp dark ink-slate rim UNDER the white fill keeps letters sharp against bright daytime skies (and glowing at night).
  ctx.strokeStyle = 'rgba(24, 34, 42, 0.9)'
  ctx.font = '800 76px "PingFang SC","Noto Sans SC","Microsoft YaHei",sans-serif'
  ctx.lineWidth = 7
  ctx.strokeText('桂林 · 桂花车站', 540, 80)
  ctx.fillText('桂林 · 桂花车站', 540, 80)
  ctx.font = '700 30px "PingFang SC","Noto Sans SC","Microsoft YaHei",sans-serif'
  ctx.lineWidth = 4.5
  ctx.strokeText('G U I L I N   O S M A N T H U S', 540, 152)
  ctx.fillText('G U I L I N   O S M A N T H U S', 540, 152)
  ctx.restore()

  // 3. Left sky-blue "HELLO GUILIN / 你好桂林" lightbox poster [20..480, 230..790]
  ctx.save()
  ctx.beginPath()
  ctx.rect(20, 230, 460, 560)
  ctx.clip()
  const lbGrad = ctx.createLinearGradient(0, 230, 0, 790)
  lbGrad.addColorStop(0, '#81bccd')
  lbGrad.addColorStop(0.55, '#a2d3df')
  lbGrad.addColorStop(1, '#c4e4ec')
  ctx.fillStyle = lbGrad
  ctx.fillRect(20, 230, 460, 560)

  // Subtle decorative sky circles
  ctx.fillStyle = 'rgba(255,255,255,0.14)'
  ctx.beginPath()
  ctx.arc(410, 310, 88, 0, Math.PI * 2)
  ctx.fill()
  ctx.beginPath()
  ctx.arc(85, 510, 54, 0, Math.PI * 2)
  ctx.fill()
  drawMiniFloret(ctx, 405, 340, 22, 'rgba(248, 220, 118, 0.72)', 'rgba(218, 128, 32, 0.72)')

  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = '#f5f8f9'
  ctx.font = '800 38px "PingFang SC","Noto Sans SC","Helvetica Neue",sans-serif'
  ctx.fillText('HELLO', 54, 316)
  ctx.fillText('GUILIN', 54, 358)
  ctx.fillStyle = '#254c3c'
  ctx.font = '700 50px "PingFang SC","Noto Sans SC","Microsoft YaHei",sans-serif'
  ctx.fillText('你好桂林', 54, 422)
  ctx.fillStyle = '#3b6d54'
  ctx.fillRect(56, 440, 62, 5)

  // Mascot peeking smoothly up from bottom of sky-blue lightbox
  drawOsmanthusMascot(ctx, 272, 692, 1.32, false, 0)
  ctx.restore()

  // 4. Die-cut foreground standee mascot [510..910, 230..810]
  ctx.save()
  ctx.beginPath()
  ctx.rect(510, 230, 400, 580)
  ctx.clip()
  drawOsmanthusMascot(ctx, 706, 568, 1.32, true, 30)
  ctx.restore()

  // 5. Pole flag header commemorative floral band [510..1004, 840..1004]
  ctx.save()
  const pbGrad = ctx.createLinearGradient(510, 840, 1004, 840)
  pbGrad.addColorStop(0, '#85bed0')
  pbGrad.addColorStop(1, '#bce0ea')
  ctx.fillStyle = pbGrad
  ctx.fillRect(510, 840, 494, 164)
  ctx.fillStyle = '#dca41a'
  ctx.fillRect(510, 840, 494, 16)
  ctx.fillRect(510, 988, 494, 16)
  drawMiniFloret(ctx, 576, 922, 34, '#f3ce42', '#cc6e10')
  ctx.fillStyle = '#244b3c'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.font = '700 44px "PingFang SC","Noto Sans SC","Microsoft YaHei",sans-serif'
  ctx.fillText('桂林 · 桂花站', 636, 906)
  ctx.fillStyle = '#335d4b'
  ctx.font = '700 21px "PingFang SC","Helvetica Neue",sans-serif'
  ctx.fillText('GUILIN OSMANTHUS STOP', 638, 956)
  ctx.restore()

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  tex.needsUpdate = true
  return tex
}
