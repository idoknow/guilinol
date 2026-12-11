// V2-BLOCKFIX 全园积木人残留扫描单测：确保非白名单 .ts 无肤色几何 / 八面体头，且三处改造点接入 GLOL 人形。
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import test from 'node:test'

const PARK_ROOT = new URL('../', import.meta.url)

const SKIN_HEX = [
  '0xe0b48f', '0xe8b894', '0xf3d7bf', '0xe9c3a1', '0xdcb08a',
  '0xc99772', '0xa97b58', '0xe6c2a0', '0xf3d2b4', '0xe8b48a',
  '0xf0c8a0',
]

// 判据 1：肤色几何（第一个参数为含 skin 的标识或已知肤色十六进制字面量）
const SKIN_GEO_RE = new RegExp(
  `\\b[A-Za-z_$][\\w$]*\\.(?:ball|block|box|cyl|cone|geo)\\(\\s*(?:(?:[A-Za-z_$][\\w$]*\\.)*(?:skin|[A-Za-z_$][\\w$]*skin)[\\w$]*(?:\\[[^\\]]+\\])?|0x(?:${SKIN_HEX.map(h => h.slice(2)).join('|')})\\b)\\s*,`,
  'i',
)

// 判据 2：八面体头
const OCTA_RE = /\bOctahedronGeometry\b/

// 白名单：键 = 相对 park/ 路径，值 = 允许命中的中文理由；kinds = 只放行这几类判据（缺省 = 两类都放行）
const ALLOWLIST = {
  'player.ts': '玩家形象兜底（GLOL 玩家加载失败才画），不是游客',
  'rides/china.spin/index.ts': '不倒翁玩偶造型（设施本体），不是人',
  'play/games/freeze/view.ts': '一二三木头人的彩绘木牛仔雕像道具，不是游客',
  'extras/eggs/koi.ts': '锦鲤鱼皮参数名叫 skin，不是人',
  'life/mesh.ts': '中圈 28△ 远景色块 figureGeometry 的八面体头（只画在离相机 MID_CLEAR.m 外）；近景方块游客 guestGeometry 已删',
  'extras/watergun/view.ts': '水枪水滴用八面体',
  'lands/gate/mascot-blue.ts': '正门河马吉祥物群雕，SKIN 是河马皮色，不是人',
  'lands/gate/mascot-pink.ts': '正门河马吉祥物群雕，SKIN 是河马皮色，不是人',
  'lands/gate/mascot-parts.ts': '正门吉祥物群雕共享零件，o.skin 是动物皮色，不是人',
  'rides/china.spin/body.ts': '大摆锤鳍缘灯泡用八面体，不是人',
}
const ALLOW_KINDS = {
  'life/mesh.ts': ['八面体头'],
  'extras/watergun/view.ts': ['八面体头'],
  'lands/gate/mascot-blue.ts': ['肤色几何'],
  'lands/gate/mascot-pink.ts': ['肤色几何'],
  'lands/gate/mascot-parts.ts': ['肤色几何'],
  'rides/china.spin/body.ts': ['八面体头'],
}

// 三处本单改造点
const MIGRATED_TARGETS = [
  { rel: 'rides/west.castle/show.ts', label: '魔术城堡助手' },
  { rel: 'extras/bumper/view.ts', label: '碰碰车司机' },
  { rel: 'play/games/dodge/view.ts', label: '躲避球小孩' },
]

const REQUIRED_DIRS = ['extras/', 'play/', 'rides/']

// 剥离单行与块注释，严格保留换行数以保持原行号
const stripComments = src => {
  let out = ''
  let i = 0
  const n = src.length
  const tplDepth = []
  while (i < n) {
    const c = src[i]
    const next = src[i + 1]
    if (c === '/' && next === '/') {
      i += 2
      while (i < n && src[i] !== '\n') i++
      continue
    }
    if (c === '/' && next === '*') {
      i += 2
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') out += '\n'
        i++
      }
      i += 2
      out += ' '
      continue
    }
    if (c === '\'' || c === '"') {
      const q = c
      out += c
      i++
      while (i < n && src[i] !== q) {
        if (src[i] === '\\' && i + 1 < n) {
          out += src[i] + src[i + 1]
          i += 2
          continue
        }
        if (src[i] === '\n') {
          out += '\n'
          i++
          break
        }
        out += src[i++]
      }
      if (i < n && src[i] === q) out += src[i++]
      continue
    }
    if (c === '`') {
      out += c
      i++
      while (i < n) {
        if (src[i] === '\\' && i + 1 < n) {
          out += src[i] + src[i + 1]
          i += 2
          continue
        }
        if (src[i] === '`') {
          out += src[i++]
          break
        }
        if (src[i] === '$' && src[i + 1] === '{') {
          out += '${'
          i += 2
          tplDepth.push(1)
          break
        }
        out += src[i++]
      }
      continue
    }
    if (tplDepth.length > 0) {
      if (c === '{') {
        tplDepth[tplDepth.length - 1]++
        out += c
        i++
        continue
      }
      if (c === '}') {
        tplDepth[tplDepth.length - 1]--
        out += c
        i++
        if (tplDepth[tplDepth.length - 1] === 0) {
          tplDepth.pop()
          while (i < n) {
            if (src[i] === '\\' && i + 1 < n) {
              out += src[i] + src[i + 1]
              i += 2
              continue
            }
            if (src[i] === '`') {
              out += src[i++]
              break
            }
            if (src[i] === '$' && src[i + 1] === '{') {
              out += '${'
              i += 2
              tplDepth.push(1)
              break
            }
            out += src[i++]
          }
        }
        continue
      }
    }
    out += c
    i++
  }
  return out
}

const scanPark = () => {
  const entries = []
  const walk = (dir, prefix, depth) => {
    if (depth > 16) return
    for (const name of readdirSync(dir)) {
      if (name.startsWith('.') || name === 'node_modules') continue
      const url = new URL(name, dir)
      const rel = prefix ? `${prefix}/${name}` : name
      if (statSync(url).isDirectory()) {
        walk(new URL(`${name}/`, dir), rel, depth + 1)
      } else if (name.endsWith('.ts') && !name.endsWith('.d.ts') && !/\.test\./.test(name)) {
        const src = readFileSync(url, 'utf8')
        const rawLines = src.split('\n')
        const clean = stripComments(src)
        const cleanLines = clean.split('\n')
        const hits = []
        for (let i = 0; i < cleanLines.length; i++) {
          const line = cleanLines[i]
          const snippet = rawLines[i].trim()
          if (SKIN_GEO_RE.test(line)) hits.push({ line: i + 1, kind: '肤色几何', snippet })
          if (OCTA_RE.test(line)) hits.push({ line: i + 1, kind: '八面体头', snippet })
        }
        entries.push({ rel, clean, hits })
      }
    }
  }
  walk(PARK_ROOT, '', 0)
  entries.sort((a, b) => a.rel.localeCompare(b.rel))
  return entries
}

const scanned = scanPark()
const byRel = new Map(scanned.map(item => [item.rel, item]))

test('扫描面覆盖全园 .ts 源码（>200 文件且含 extras / play / rides）', () => {
  assert.ok(scanned.length > 200, `扫到的 .ts 文件过少：仅 ${scanned.length} 个（期望 > 200）`)
  const missingDirs = REQUIRED_DIRS.filter(d => !scanned.some(f => f.rel.startsWith(d)))
  assert.equal(missingDirs.length, 0, `扫描未覆盖目录：${missingDirs.join('、')}`)
})

test('全园无白名单外的积木人几何（肤色几何 / OctahedronGeometry）', () => {
  const violations = []
  for (const { rel, hits } of scanned) {
    const kinds = Object.hasOwn(ALLOWLIST, rel) ? ALLOW_KINDS[rel] : []
    if (kinds === undefined) continue
    for (const h of hits) {
      if (kinds.includes(h.kind)) continue
      violations.push(`${rel}:${h.line} [${h.kind}] ${h.snippet}`)
    }
  }
  assert.equal(
    violations.length,
    0,
    `发现 ${violations.length} 处非白名单积木人几何命中：\n${violations.join('\n')}`,
  )
})

test('白名单防过期：每个白名单文件均存在且仍命中判据', () => {
  const stale = []
  for (const [rel, reason] of Object.entries(ALLOWLIST)) {
    const item = byRel.get(rel)
    if (!item) {
      stale.push(`${rel} 不存在（原理由：${reason}），请移出白名单`)
    } else if (item.hits.length === 0) {
      stale.push(`${rel} 已无判据命中（原理由：${reason}），请移出白名单`)
    }
  }
  assert.equal(stale.length, 0, `白名单存在过期条目：\n${stale.join('\n')}`)
})

test('三处改造点已接入 GLOL 人形且清零积木人残留', () => {
  const issues = []
  for (const { rel, label } of MIGRATED_TARGETS) {
    const item = byRel.get(rel)
    if (!item) {
      issues.push(`${rel}（${label}）文件不存在`)
      continue
    }
    if (!/\bglolCrowdTemplates\s*\(/.test(item.clean)) {
      issues.push(`${rel}（${label}）缺少 glolCrowdTemplates( 调用`)
    }
    if (!/\bfigureRest\s*\(/.test(item.clean)) {
      issues.push(`${rel}（${label}）缺少 figureRest( 调用`)
    }
    for (const h of item.hits) {
      issues.push(`${rel}:${h.line}（${label}）残留${h.kind}：${h.snippet}`)
    }
  }
  assert.equal(issues.length, 0, `三处改造点未达标：\n${issues.join('\n')}`)
})

test('方块游客兜底已清零：全园无 guestGeometry 且 crowd.ts 无 mld-crowd-near', () => {
  const hits = []
  for (const { rel, clean } of scanned) {
    if (/\bguestGeometry\b/.test(clean)) hits.push(`${rel} 仍残留 guestGeometry`)
  }
  const crowd = byRel.get('life/crowd.ts')
  assert.ok(crowd, '未扫到 life/crowd.ts')
  if (/'mld-crowd-near'/.test(crowd.clean)) hits.push('life/crowd.ts 仍残留 mld-crowd-near')
  assert.equal(hits.length, 0, `方块游客兜底未清干净：\n${hits.join('\n')}`)
})
