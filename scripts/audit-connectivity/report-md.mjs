// report.md for scripts/audit-connectivity.mjs: totals per category, the largest problems per cause, a tile heat table
// and the fix-route table (pipeline for live tiles, fixes step for the frozen core).
const NAMES = {
  A: '地面缺块 / 接缝',
  B: '路面高于地形（路缘外断崖）',
  C: '小路悬空 / 地形穿出路面',
  D: '水岸（高差、竖墙）',
  E: '桥头衔接',
  F: '碰撞面与路面不符（掉进地里）',
  G: '地标铺装边缘与世界路面/地面不齐',
  H: '驾驶追尾相机进到可见地面/桥面以下',
}
const ROUTE = {
  'roadctrl-over-terrain': [
    'pipeline：地形贴到 roadCtrl（路肩/护坡），小路加 skirt',
    'fixes：block-lifts 式抬地面 / 加护坡',
  ],
  'elevated-road-without-structure': [
    'pipeline：桥/高架道路改出桥面（deck）+ 桥墩，或按 OSM layer/bridge 降到地面',
    'fixes：同左（冻结区逐条）',
  ],
  'terrain-step': ['pipeline：路面外侧地形平滑过渡（护坡）', 'fixes：ground-shoulders 式路肩'],
  'tile-seam': ['pipeline：边界两侧同一套高程', 'fixes：边界拼缝步骤'],
  'tile-seam-wet-edge-no-lerp': ['客户端/管线：湿边也做边界插值或两侧同步', '同左（与冻结无关，属运行时网格）'],
  'tile-seam-street': ['pipeline：边界两侧路面用同一 roadCtrl', 'fixes：边界路面拼缝'],
  'street-below-terrain': ['pipeline：路下挖地（roadbed clearance）', 'fixes：按路面压地形'],
  'water-level-vs-street': ['pipeline：水位/岸坡按道路高程分级', 'fixes：岸坡/台阶几何'],
  'registered-embankment': ['（已登记堤岸，观感问题，前端造型）', '同左'],
  'roadbed-skirt-at-water': ['pipeline：临水路用堤岸几何代替 skirt', 'fixes：临水挡墙'],
  'street-edge-wall-at-water': ['pipeline：临水路外侧做护坡/台阶岸', 'fixes：临水挡墙或护坡'],
  'street-worker-throws': ['客户端/管线：修数据或加防护（整块加载失败）', '同左'],
  'deck-vs-approach-grading': ['pipeline：road_grading.finalize_bridges 重新贴合', '—'],
  'deck-not-refit-frozen': ['—', 'fixes：bridge-landings 式桥头落地'],
  'street-without-collider': ['客户端：路面碰撞覆盖（filterBridgeOverRoad / 焊接）', '同左'],
  'collider-missing': ['客户端：补碰撞', '同左'],
  'filterBridgeOverRoad-drops-road-above-deck': [
    '客户端：walk/collider-geometry.ts filterBridgeOverRoad 只去掉桥面下方的路，不去掉桥面上方的路；或管线把低于路面的桥面抬上来',
    '同左',
  ],
  'supportAt-takes-sidewalk-apron-under-road': [
    '客户端：walk/support.ts supportAt 不取路面下方的人行道斜裙（只影响落点类功能）',
    '同左',
  ],
  'ground-heightfield-above-street': [
    '客户端/管线：physics fineField 取 max(可见地面, terrain)，terrain 高于路面处压低',
    'fixes：路下压低 terrain',
  ],
  'deck-collider-missed': ['客户端：桥面碰撞', '同左'],
  'deck-drawn-under-ground': [
    'pipeline：桥面低于画出来的地面（地面盖住桥面，碰撞随看到的地面），抬桥面或压地面',
    'fixes：同左',
  ],
  'deck-skirt-above-drawn': [
    'pipeline：桥面端头比引道高（E 类没贴合），桥面焊接斜裙当坡道盖在引道上；桥头贴合后消失',
    'fixes：同左',
  ],
  'road-skirt-above-drawn': [
    'pipeline：路面边比旁边桥面/路面高，路面焊接斜裙盖在上面；按 B/E 类贴合后消失',
    'fixes：同左',
  ],
  'sidewalk-skirt-above-drawn': [
    'pipeline：人行道边比旁边桥面/路面高，焊接斜裙盖在上面；按 B/E 类贴合后消失',
    'fixes：同左',
  ],
  'street-drawn-under-ground': [
    'pipeline：路面低于画出来的地面（地面穿出路面，碰撞随看到的地面），路下挖地',
    'fixes：同左',
  ],
  'tile-not-in-pack': ['pipeline：补出该块', '—'],
  'ground-nodata': ['pipeline：DEM 无数据格点回填', 'fixes：zzz-ground-nodata 调和插值回填'],
  'faced-drop-over-closed-max': [
    'pipeline：落差超过 closedMax 的路边竖直侧面不算收口，按 B 类贴地或改挡墙结构（zz-edge-structures）',
    'fixes：同左',
  ],
  'landmark-seam': ['地标生成器：铺装边缘贴到世界路面/地面（端头坡道、补铺）', '同左（地标与冻结无关）'],
  'camera-below-drawn': ['客户端：相机下限取可见的桥面/路面支撑面', '同左'],
}
const fmt = v => (typeof v === 'number' ? (Math.round(v * 100) / 100).toString() : String(v))

export function renderMarkdown(report) {
  const {findings, counts} = report
  const out = []
  out.push(
    `# 全城衔接审计报告`,
    '',
    `世界包：\`${report.world}\` · ${report.tiles} 块 · 地标 ${report.landmarks} 个 · bakedFixes ${report.bakedFixes.length} 个`,
    '',
  )
  out.push(
    `跳过（不计入）：隧道口 ${report.excluded.tunnel} 个采样点，地标覆盖 ${report.excluded.landmark} 个采样点，F 类被上层路面/桥面压住（净空不足一人高）的层 ${report.excluded.covered ?? 0} 个采样点；分析失败的块：${report.errors.length ? report.errors.join(', ') : '无'}`,
    '',
  )
  out.push(
    '## 每类总数',
    '',
    '| 类 | 说明 | 条数 | 总长度 m | 冻结区条数 | 最大值 m |',
    '|---|---|---:|---:|---:|---:|',
  )
  for (const c of Object.keys(NAMES)) {
    const list = findings.filter(f => f.cat === c)
    const len = list.reduce((s, f) => s + (f.sub === 'missing-tile' ? 0 : (f.length ?? 0)), 0)
    const max = list.reduce((m, f) => Math.max(m, f.max === 99 ? 0 : f.max), 0)
    out.push(
      `| ${c} | ${NAMES[c]} | ${counts[c]} | ${Math.round(len)} | ${list.filter(f => f.frozen).length} | ${fmt(max)} |`,
    )
  }
  out.push('', '子类：', '')
  const subs = new Map()
  for (const f of findings) {
    const k = `${f.cat} ${f.sub}`
    subs.set(k, (subs.get(k) ?? 0) + 1)
  }
  out.push(
    [...subs]
      .sort()
      .map(([k, n]) => `\`${k}\` ${n}`)
      .join(' · '),
    '',
  )
  out.push(
    '## 按归因',
    '',
    '| 归因 | 类 | 条数 | 冻结区 | 非冻结 | 非冻结区修法 | 冻结区修法 |',
    '|---|---|---:|---:|---:|---|---|',
  )
  const causes = new Map()
  for (const f of findings) {
    const k = f.cause
    if (!causes.has(k)) causes.set(k, [])
    causes.get(k).push(f)
  }
  for (const [cause, list] of [...causes].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))) {
    const cats = [...new Set(list.map(f => f.cat))].sort().join('')
    const route = ROUTE[cause] ??
      ROUTE[cause.replace(/^(road|sidewalk|ground|deck)-/, '')] ?? ['客户端：碰撞与渲染同源', '同左']
    out.push(
      `| \`${cause}\` | ${cats} | ${list.length} | ${list.filter(f => f.frozen).length} | ${list.filter(f => !f.frozen).length} | ${route[0]} | ${route[1]} |`,
    )
  }
  const closed = report.closed ?? []
  if (closed.length) {
    const len = closed.reduce((s, f) => s + (f.length ?? 0), 0)
    out.push(
      '',
      '## 已收口（不计入）',
      '',
      `路缘外有落差，但路面竖直侧面（skirt、路缘立面、路堑旁侧面，都按坡面受光）从地面一直立到路面边：${closed.length} 条，总长 ${Math.round(len)} m，冻结区 ${closed.filter(f => f.frozen).length} 条，其中落差 ≥ 1 m ${closed.filter(f => f.max >= 1).length} 条。高架（落差 ≥ ${report.thresholds.elevated} m）不算收口；竖直侧面只收口落差 < ${report.thresholds.closedMax} m 的，更高的计入 B/C（\`faced-drop-over-closed-max\`）。落差 ≥ ${report.thresholds.closedMax} m 仍算收口的只有挡墙/高架边梁结构：${closed.filter(f => f.max >= report.thresholds.closedMax).length} 条，见下表前几行。`,
      '',
      '| id | 块 | x, z | 高 y | 落差 m | 长度 m | 种类 | 视角 |',
      '|---|---|---|---:|---:|---:|---:|---|',
    )
    for (const f of closed.slice(0, 10))
      out.push(
        `| ${f.id} | ${f.tile} | ${fmt(f.x)}, ${fmt(f.z)} | ${fmt(f.y)} | ${fmt(f.max)} | ${fmt(f.length)} | ${f.kind} | [打开](${f.view}) |`,
      )
  }
  out.push('', '## 每类最严重的 20 条', '')
  for (const c of Object.keys(NAMES)) {
    const list = findings.filter(f => f.cat === c).slice(0, 20)
    if (!list.length) continue
    out.push(
      `### ${c} ${NAMES[c]}`,
      '',
      '| id | 子类 | 块 | x, z | 高 y | 最大 m | 长度 m | 冻结 | 归因 | 视角 |',
      '|---|---|---|---|---:|---:|---:|---|---|---|',
    )
    for (const f of list)
      out.push(
        `| ${f.id} | ${f.sub} | ${f.tile} | ${fmt(f.x)}, ${fmt(f.z)} | ${fmt(f.y)} | ${f.max === 99 ? '无碰撞' : fmt(f.max)} | ${fmt(f.length)} | ${f.frozen ? '是' : ''} | \`${f.cause}\` | [打开](${f.view}) |`,
      )
    out.push('')
  }
  out.push(
    '## 按块热力（问题条数前 30 块）',
    '',
    '| 块 | 冻结 | A | B | C | D | E | F | G | H | 合计 |',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
  )
  const tiles = new Map()
  for (const f of findings) {
    if (!tiles.has(f.tile)) tiles.set(f.tile, {frozen: f.frozen, A: 0, B: 0, C: 0, D: 0, E: 0, F: 0, G: 0, H: 0})
    tiles.get(f.tile)[f.cat]++
  }
  const total = t => t.A + t.B + t.C + t.D + t.E + t.F + t.G + t.H
  for (const [tile, t] of [...tiles].sort((a, b) => total(b[1]) - total(a[1]) || a[0].localeCompare(b[0])).slice(0, 30))
    out.push(
      `| ${tile} | ${t.frozen ? '是' : ''} | ${t.A} | ${t.B} | ${t.C} | ${t.D} | ${t.E} | ${t.F} | ${t.G} | ${t.H} | ${total(t)} |`,
    )
  out.push('', `阈值：\`${JSON.stringify(report.thresholds)}\``, '')
  return out.join('\n')
}
