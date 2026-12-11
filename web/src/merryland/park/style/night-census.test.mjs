// @frame plan
// 全园夜窗配色普查回归单测：校验 WINDOW_GLASS 封顶、修前色哨兵及各建筑窗调用点无过曝回归。

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { register } from 'node:module'
import test from 'node:test'

register('data:text/javascript,' + encodeURIComponent(`
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
export async function resolve(spec, ctx, next) {
  if ((spec.startsWith('./') || spec.startsWith('../')) && !/\\.[cm]?[jt]sx?$|\\.json$/.test(spec) && ctx.parentURL?.startsWith('file:')) {
    for (const ext of ['.ts', '/index.ts']) {
      const u = new URL(spec + ext, ctx.parentURL)
      if (existsSync(fileURLToPath(u))) return next(u.href, ctx)
    }
  }
  return next(spec, ctx)
}
export async function load(url, ctx, next) {
  if (url.startsWith('file:') && url.endsWith('.json')) return { format: 'module', source: 'export default ' + readFileSync(fileURLToPath(url), 'utf8'), shortCircuit: true }
  return next(url, ctx)
}`))

const THREE = await import('three')
const { NEON_BUCKET, STAIR_WINDOW_GLASS, WINDOW_GLASS, WINDOW_PEAK_CAP } = await import('./night.ts')

const PEAK_MUL = NEON_BUCKET.gain * (1 + NEON_BUCKET.chase) // 2.5 × 1.1 = 2.75

const OLD_OVEREXPOSED_HEXES = [
  0xffe2a8,
  0xa6d4fa,
  0xfff6e0,
  0xffe7b0,
  0xbfe3ff,
  0xffd08a,
  0xffd9a0,
  0xfff0d0,
  0xbfe6ff,
  0xfff0c8,
]

const SITES = [
  {
    file: 'kits/chinese.ts',
    re: /\bp\.neon\.box\(\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\s*,\s*winW,\s*1\.65,\s*0\.06,\s*cx,\s*0\.4 \+ 0\.75 \+ 0\.98,\s*fz \+ 0\.05\)/g,
    n: 1,
  },
  {
    file: 'kits/chinese.ts',
    re: /\bp\.neon\.box\(\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\s*,\s*0\.9,\s*0\.9,\s*0\.06,\s*ez \* \(o\.hw \+ 0\.04\),\s*0\.4 \+ 1\.9,\s*0,\s*Math\.PI \/ 2\)/g,
    n: 1,
  },
  {
    file: 'kits/european.ts',
    re: /^const WIN\s*=\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\b/gm,
    n: 1,
  },
  {
    file: 'kits/fairy.ts',
    re: /\bn\.box\(\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\s*,\s*w,\s*h,\s*0\.06,\s*0,\s*0,\s*0\.05\)/g,
    n: 1,
  },
  {
    file: 'kits/fairy.ts',
    re: /\bn\.geo\(\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\s*,\s*new THREE\.CircleGeometry\(r,\s*mobile \? 4 : 8,\s*0,\s*Math\.PI\),\s*0,\s*h \/ 2,\s*0\.05\)/g,
    n: 1,
  },
  {
    file: 'kits/legacy.ts',
    re: /\bexport function win\(p: Place,\s*lx: number,\s*ly: number,\s*lz: number,\s*w: number,\s*h: number,\s*ry = 0,\s*c = ([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\): void/g,
    n: 1,
  },
  {
    file: 'kits/pirate.ts',
    re: /\bexport function archWindow\([^)]*\bglass\s*=\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6}),\s*ry = 0\): void/g,
    n: 1,
  },
  {
    file: 'kits/pirate.ts',
    re: /\bexport function shutterWindow\([^)]*\bglass\s*=\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6}),\s*ry = 0\): void/g,
    n: 1,
  },
  {
    file: 'kits/polynesian.ts',
    re: /\bexport function pediment\([^)]*\bglass\s*=\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\): void/g,
    n: 1,
  },
  {
    file: 'kits/polynesian.ts',
    re: /\bexport function dormer\([^)]*\bglass\s*=\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\): void/g,
    n: 1,
  },
  {
    file: 'kits/polynesian.ts',
    re: /\bexport function cupola\([^)]*\bglass\s*=\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6}),\s*lite = false\): number/g,
    n: 1,
  },
  {
    file: 'kits/polynesian.ts',
    re: /\bexport function louverWindow\([^)]*\bglass\s*=\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\): void/g,
    n: 1,
  },
  {
    file: 'kits/props.ts',
    re: /\bp\.neon\.box\(\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\s*,\s*2\.4,\s*0\.9,\s*0\.06,\s*0,\s*1\.55,\s*1\.12\)/g,
    n: 1,
  },
  {
    file: 'kits/ride-parts-pirate-pacific.ts',
    re: /\bnk\.box\(\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\s*,\s*w \* 0\.8,\s*h \* 0\.32,\s*0\.06,\s*0,\s*h \* 0\.62,\s*d \/ 2 \+ 0\.02\)/g,
    n: 1,
  },
  {
    file: 'kits/ride-parts-pirate-pacific.ts',
    re: /\bnk\.box\(\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\s*,\s*0\.06,\s*h \* 0\.32,\s*d \* 0\.6,\s*w \/ 2 \+ 0\.02,\s*h \* 0\.62,\s*0\)/g,
    n: 1,
  },
  {
    file: 'kits/ride-parts-pirate-pacific.ts',
    re: /\bnk\.box\(\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\s*,\s*0\.06,\s*h \* 0\.32,\s*d \* 0\.6,\s*-w \/ 2 - 0\.02,\s*h \* 0\.62,\s*0\)/g,
    n: 1,
  },
  {
    file: 'kits/ride-parts-west-dream.ts',
    re: /\bp\.neon\.at\(x,\s*y,\s*z,\s*ry\)\.box\(\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\s*,\s*1\.3,\s*0\.7,\s*0\.06,\s*0,\s*1\.75,\s*0\.81\)/g,
    n: 1,
  },
  {
    file: 'kits/western.ts',
    re: /\bp\.neon\.at\(x,\s*y,\s*z,\s*ry\)\.box\(\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\s*,\s*w,\s*h,\s*0\.06,\s*0,\s*0,\s*0\.05\)/g,
    n: 1,
  },
  {
    file: 'kits/western.ts',
    re: /\bp\.neon\.box\(\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\s*,\s*1\.2,\s*0\.34,\s*0\.06,\s*0,\s*0\.3 \+ doorH \+ 0\.3,\s*fz \+ 0\.2\)/g,
    n: 1,
  },
  {
    file: 'lands/china/rides.ts',
    re: /\bn\.plane\(\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\s*,\s*w - 0\.5,\s*0\.75,\s*0,\s*h \* 0\.64,\s*d \/ 2 \+ 0\.02\)/g,
    n: 1,
  },
  {
    file: 'lands/china/rides.ts',
    re: /\bn\.plane\(\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\s*,\s*d - 0\.5,\s*0\.75,\s*e \* \(w \/ 2 \+ 0\.02\),\s*h \* 0\.64,\s*0,\s*\(e \* PI\) \/ 2\)/g,
    n: 1,
  },
  {
    file: 'lands/china/rides.ts',
    re: /\bp\.neon\.plane\(\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\s*,\s*1\.4,\s*1\.05,\s*-4\.4,\s*Y0 \+ 1\.8,\s*zF \+ 0\.08\)/g,
    n: 1,
  },
  {
    file: 'lands/china/rides.ts',
    re: /\bp\.neon\.plane\(\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\s*,\s*0\.9,\s*0\.5,\s*-2\.5,\s*Y0 \+ H1 - 0\.6,\s*zfi - 0\.03,\s*PI\)/g,
    n: 1,
  },
  {
    file: 'lands/europe/castle.ts',
    re: /\bp\.neon\.plane\(\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\s*,\s*0\.34,\s*0\.85,\s*x \+ sx \* \(r \+ 0\.01\),\s*y,\s*z \+ cz \* \(r \+ 0\.01\),\s*a\)/g,
    n: 1,
  },
  {
    file: 'lands/europe/castle.ts',
    re: /\bp\.neon\.box\(\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\s*,\s*0\.72,\s*0\.62,\s*0\.06,\s*tx,\s*1\.65,\s*tz \+ 0\.12\)/g,
    n: 1,
  },
  {
    file: 'lands/europe/kart-build.ts',
    re: /\bp\.neon\.box\(\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\s*,\s*1\.1,\s*0\.7,\s*0\.06,\s*0\.8,\s*1\.7,\s*D \/ 2 - 0\.18\)/g,
    n: 1,
  },
  {
    file: 'lands/europe/kart-build.ts',
    re: /\bp\.neon\.box\(\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\s*,\s*W - 0\.4,\s*1\.35,\s*0\.06,\s*0,\s*4\.2,\s*D \/ 2 - 0\.02\)/g,
    n: 1,
  },
  {
    file: 'lands/europe/kart-build.ts',
    re: /\bp\.neon\.box\(\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\s*,\s*0\.06,\s*1\.35,\s*D - 0\.5,\s*e \* \(W \/ 2 - 0\.02\),\s*4\.2,\s*0\)/g,
    n: 1,
  },
  {
    file: 'lands/europe/landmarks.ts',
    re: /\bp\.neon\.at\(Math\.sin\(f\.a\) \* rr,\s*H \+ 0\.75,\s*Math\.cos\(f\.a\) \* rr,\s*f\.a\)\.plane\(\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\s*,\s*0\.42,\s*0\.55,\s*0,\s*0\.5,\s*0\.76\)/g,
    n: 1,
  },
  {
    file: 'lands/gate/build.ts',
    re: /\bb\.neon\.box\(\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\s*,\s*0\.9,\s*1\.5 \* GATE_H,\s*0\.12,\s*w2\.x,\s*7\.0 \* GATE_H,\s*w2\.z,\s*g\.yaw \+ a\)/g,
    n: 1,
  },
  {
    file: 'lands/gate/build.ts',
    re: /\bb\.neon\.box\(\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\s*,\s*1\.0,\s*1\.9 \* GATE_H,\s*0\.12,\s*w1\.x,\s*1\.6 \* GATE_H,\s*w1\.z,\s*g\.yaw \+ a\)/g,
    n: 1,
  },
  {
    file: 'lands/gate/build.ts',
    re: /\bb\.neon\.box\(\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\s*,\s*1\.2,\s*1\.1,\s*0\.06,\s*w\.x,\s*1\.75,\s*w\.z,\s*MLD_PARK\.gate\.yaw\)/g,
    n: 1,
  },
  {
    file: 'lands/mantuoluo/build.ts',
    re: /\bp\.neon\.box\(\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\s*,\s*0\.35,\s*0\.6,\s*0\.06,\s*span - 1\.62,\s*yT \+ y,\s*0,\s*PI \/ 2\)/g,
    n: 1,
  },
  {
    file: 'lands/mantuoluo/yuelao.ts',
    re: /^const LATTICE\s*=\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\b/gm,
    n: 1,
  },
  {
    file: 'lands/pacific/landmarks.ts',
    re: /\bp\.neon\.geo\(\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\s*,\s*new THREE\.CircleGeometry\(0\.85,\s*8,\s*0,\s*PI\),\s*0,\s*floor \+ 2\.85,\s*fz \+ 0\.09\)/g,
    n: 1,
  },
  {
    file: 'lands/pacific/landmarks.ts',
    re: /\bcupola\(p,\s*WHITE,\s*MINT,\s*GOLD,\s*0\.85,\s*1\.2,\s*0,\s*eaveY \+ roofH,\s*0,\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\s*,\s*b\.toon\.tier !== 'desktop'\)/g,
    n: 1,
  },
  {
    file: 'lands/pirate/landmarks.ts',
    re: /\barchWindow\(p,\s*e \* \(wallW \/ 2 \+ 0\.01\),\s*3\.2,\s*0,\s*0\.62,\s*0\.9,\s*STONE_CAP,\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\s*,\s*e \* PI \/ 2\)/g,
    n: 1,
  },
  {
    file: 'lands/pirate/landmarks.ts',
    re: /\bp\.neon\.box\(\s*([A-Za-z_][\w]*|0x[0-9a-fA-F]{6})\s*,\s*0\.8,\s*0\.75,\s*0\.06,\s*0,\s*dy \+ 0\.62,\s*dz \+ 0\.83\)/g,
    n: 1,
  },
]

function hexStr(hex) {
  return '0x' + hex.toString(16).padStart(6, '0')
}

function linearPeak(hex) {
  const c = new THREE.Color(hex)
  return Math.max(c.r, c.g, c.b) * PEAK_MUL
}

function lineSnippet(src, index, fallback) {
  const start = src.lastIndexOf('\n', index) + 1
  const end = src.indexOf('\n', index)
  return (end === -1 ? src.slice(start) : src.slice(start, end)).trim() || fallback
}

function resolveColorToken(file, src, token, snippet, depth = 0) {
  if (/^0x[0-9a-fA-F]{6}$/.test(token)) return Number.parseInt(token, 16)
  if (token === 'WINDOW_GLASS') return WINDOW_GLASS
  if (token === 'STAIR_WINDOW_GLASS') return STAIR_WINDOW_GLASS
  if (depth >= 3) {
    assert.fail(`${file} 颜色标识符 ${token} 递归解析超过 3 层: ${snippet}`)
  }
  const constRe = new RegExp(`^[ \\t]*(?:export\\s+)?const\\s+${token}\\s*=\\s*(0x[0-9a-fA-F]{6}|WINDOW_GLASS|STAIR_WINDOW_GLASS|[A-Za-z_][\\w]*)\\b`, 'm')
  const m = src.match(constRe)
  if (m) return resolveColorToken(file, src, m[1], snippet, depth + 1)
  // 本文件没有常量定义：顺着具名 import 去源文件找（如 lands/* 从 kits/legacy.ts 引入 WIN）
  for (const im of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*'([^']+)'/g)) {
    if (!im[1].split(',').some((n) => n.trim() === token)) continue
    const url = new URL(im[2], new URL('../' + file, import.meta.url))
    const next = url.pathname.slice(url.pathname.lastIndexOf('/park/') + 6)
    return resolveColorToken(next, readFileSync(url, 'utf8'), token, snippet, depth + 1)
  }
  assert.fail(`${file} 无法解析颜色标识符 ${token}: ${snippet}`)
}

test('WINDOW_GLASS 等于 STAIR_WINDOW_GLASS、入夜线性峰值封顶且保持暖色序', () => {
  assert.equal(
    WINDOW_GLASS,
    STAIR_WINDOW_GLASS,
    `WINDOW_GLASS(${hexStr(WINDOW_GLASS)}) 应等于 STAIR_WINDOW_GLASS(${hexStr(STAIR_WINDOW_GLASS)})`,
  )
  const c = new THREE.Color(WINDOW_GLASS)
  const peak = Math.max(c.r, c.g, c.b) * PEAK_MUL
  assert.ok(peak <= WINDOW_PEAK_CAP, `WINDOW_GLASS 入夜线性峰值过高: ${peak.toFixed(4)} > ${WINDOW_PEAK_CAP}`)
  assert.ok(c.r > c.g && c.g > c.b, `暖色序不成立: r=${c.r.toFixed(4)}, g=${c.g.toFixed(4)}, b=${c.b.toFixed(4)}`)
})

test('修前过曝色哨兵入夜线性峰值全部 > 1（确认口径可拦截回归）', () => {
  for (const hex of OLD_OVEREXPOSED_HEXES) {
    const peak = linearPeak(hex)
    assert.ok(peak > 1, `修前色 ${hexStr(hex)} 入夜线性峰值应 > 1，实测 ${peak.toFixed(4)}`)
  }
})

test('全园夜窗源码普查：调用点匹配数准确且入夜线性峰值 ≤ WINDOW_PEAK_CAP', (t) => {
  const srcCache = new Map()
  const readParkFile = (file) => {
    let src = srcCache.get(file)
    if (src === undefined) {
      src = readFileSync(new URL('../' + file, import.meta.url), 'utf8')
      srcCache.set(file, src)
    }
    return src
  }

  for (const site of SITES) {
    const src = readParkFile(site.file)
    const flags = site.re.flags.includes('g') ? site.re.flags : site.re.flags + 'g'
    const matches = [...src.matchAll(new RegExp(site.re.source, flags))]
    assert.equal(
      matches.length,
      site.n,
      `${site.file} 匹配次数不符（期望 ${site.n}，实测 ${matches.length}）: ${site.re}`,
    )

    for (const m of matches) {
      const token = m[1]
      const snippet = lineSnippet(src, m.index ?? 0, m[0])
      const hex = resolveColorToken(site.file, src, token, snippet)
      const peak = linearPeak(hex)
      assert.ok(
        peak <= WINDOW_PEAK_CAP,
        `${site.file} 夜窗颜色 ${token}(${hexStr(hex)}) 入夜线性峰值过高 ${peak.toFixed(4)} > ${WINDOW_PEAK_CAP} | ${snippet}`,
      )
    }
  }

  t.diagnostic(`全园夜窗普查共校验 ${SITES.length} 处调用点（${srcCache.size} 个文件），入夜峰值全部 ≤ ${WINDOW_PEAK_CAP}`)
})
