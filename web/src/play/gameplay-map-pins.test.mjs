import assert from 'node:assert/strict'
import {existsSync, readdirSync, readFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import test from 'node:test'
import {
  GAMEPLAY_ANYWHERE_ENTRIES,
  GAMEPLAY_CATEGORIES,
  GAMEPLAY_CATEGORY_BY_ID,
  GAMEPLAY_FAMILIES,
  GAMEPLAY_FAMILY_BY_ID,
  GAMEPLAY_FIXED_PINS,
  GAMEPLAY_PIN_BY_ID,
  REGISTERED_GAMEPLAY_MODULES,
  buildGameplayFixedPins,
  carouselGroupOf,
  carouselLabelOf,
  clusterGameplayPins,
  formatDistance,
  landmarksReplacedByPins,
  mapLayerOf,
  mapPoiPins,
  moneyOf,
  poiListRows,
  searchAnywhere,
  searchGameplay,
  separateCoincidentPins,
} from './gameplay-map-pins.ts'
import {
  GAMEPLAY_ICONS,
  GAMEPLAY_ICON_IDS,
  MINI_SCALE,
  TIER_SIZE,
  gameplayBadgeStyle,
  landmarkBadgeStyle,
  ownedEbikeStyle,
  renderIconSvg,
  scenicBadgeStyle,
  spriteScale,
} from './gameplay-map-icons/index.ts'
import {inRegion} from '../../../lib/play-region.ts'
import {FREE_DOCKS} from '../walk/free-docks.ts'
import {TIANYUAN_SITE} from '../mifen/site.ts'
import {DRINKS_SITE_CANDIDATES} from '../drinks/site.ts'
import {DRINKS_SHOP_BRAND} from '../drinks/shop/brand.ts'
import {helipad} from '../helicopter/site.ts'
import {mapLandmarks} from './map-landmarks.ts'
import {MISSION_SOURCES, REWARD_RULES} from '../../../lib/economy.ts'

const ROOT = resolve(import.meta.dirname, '../../..')

/**
 * 非独立玩法入口的底层设施 / 引擎 / UI 目录白名单。
 * 以后在 `web/src/` 下新增任何可体验玩法目录时，不要把它塞进白名单，
 * 而必须在 `web/src/play/gameplay-map-pins.ts` 和 `web/src/play/gameplay-map-icons/index.ts`
 * 登记专属定制矢量图标与体验点位。
 */
const NON_GAMEPLAY_INFRA_DIRS = new Set([
  'achievements',
  'admin',
  'ambient',
  'boot',
  'carpool',
  'citizen',
  'city-upgrade',
  'combat',
  'drive',
  'emote',
  'flora',
  'game',
  'gear',
  'input',
  'intro',
  'lib',
  'locomotion',
  'look',
  'map',
  'newbie',
  'onboarding',
  'play',
  'sim',
  'smoke',
  'traffic',
  'ui',
  'walk',
])

const BLOCKED_BRANDS = ['万达', '万象城', '恒大', '海底捞', '星巴克', '肯德基', '麦当劳', '蜜雪冰城']
const EMOJI_RE = /\p{Extended_Pictographic}/u
const CJK_RE = /[\u3400-\u9fff]/

test('全仓玩法模块均已在 gameplay-map-pins.ts 登记且源码路径真实存在', () => {
  assert.ok(GAMEPLAY_FAMILIES.length === 5, `预期 5 个矿物色家族，实际 ${GAMEPLAY_FAMILIES.length}`)
  assert.ok(GAMEPLAY_CATEGORIES.length >= 24, `预期至少 24 类玩法，实际 ${GAMEPLAY_CATEGORIES.length}`)

  const registeredDirs = new Set()
  for (const mod of REGISTERED_GAMEPLAY_MODULES) {
    const abs = join(ROOT, mod.path)
    assert.ok(existsSync(abs), `登记的玩法模块路径不存在：${mod.path}`)
    assert.ok(mod.categories.length >= 1, `模块 ${mod.path} 至少关联 1 个玩法类别`)
    const parts = mod.path.split('/')
    if (parts[0] === 'web' && parts[1] === 'src' && parts[2]) registeredDirs.add(parts[2])
  }

  // 自动扫 web/src/* 目录：新增任何未登记的新玩法目录直接拦截！
  const srcDirs = readdirSync(join(ROOT, 'web/src'), {withFileTypes: true})
    .filter(d => d.isDirectory())
    .map(d => d.name)
  for (const dir of srcDirs) {
    if (NON_GAMEPLAY_INFRA_DIRS.has(dir)) continue
    assert.ok(
      registeredDirs.has(dir),
      `发现未登记到 gameplay-map-pins.ts 的玩法目录 web/src/${dir}！请为该玩法补充定制 SVG 图标与点位登记（见 docs/gameplay-map-pins.md）。`,
    )
  }
})

test('每个玩法类别都拥有独立且合法的 24×24 定制矢量 SVG 图形图标（禁 Emoji / 禁汉字 / 禁复用）', () => {
  const usedIcons = new Set()
  for (const cat of GAMEPLAY_CATEGORIES) {
    assert.ok(cat.family in GAMEPLAY_FAMILY_BY_ID, `未知家族：${cat.family}`)
    assert.ok(cat.iconId in GAMEPLAY_ICONS, `玩法 ${cat.id} 缺少对应矢量图标 ${cat.iconId}`)
    assert.ok(!usedIcons.has(cat.iconId), `不同玩法类别禁止复用同一图标 ID：${cat.iconId}（冲突：${cat.id}）`)
    usedIcons.add(cat.iconId)
  }

  assert.equal(
    GAMEPLAY_ICON_IDS.length,
    40,
    `预期 40 枚矢量图标（35 玩法 + 1 电驴 + 4 地标微徽），实际 ${GAMEPLAY_ICON_IDS.length}`,
  )

  for (const iconId of GAMEPLAY_ICON_IDS) {
    const def = GAMEPLAY_ICONS[iconId]
    assert.equal(def.viewBox, '0 0 24 24', `图标 ${iconId} 必须使用 24×24 网格`)
    assert.ok(def.shapes.length >= 1, `图标 ${iconId} 不能为空`)
    for (const s of def.shapes) {
      if (s.t === 'path') assert.ok(s.d.trim().length >= 4, `图标 ${iconId} 存在空 path`)
      if (s.t === 'circle')
        assert.ok(Number.isFinite(s.cx) && Number.isFinite(s.cy) && s.r > 0, `图标 ${iconId} circle 非法`)
      if (s.t === 'rect') assert.ok(s.w > 0 && s.h > 0, `图标 ${iconId} rect 非法`)
      if (s.t === 'polygon') assert.ok(s.points.trim().split(/[\s,]+/).length >= 6, `图标 ${iconId} polygon 顶点不足`)
    }

    const plainSvg = renderIconSvg(iconId, {size: 24})
    assert.ok(plainSvg.startsWith('<svg') && plainSvg.endsWith('</svg>'), `图标 ${iconId} SVG 输出格式异常`)
    assert.ok(!/<text\b/i.test(plainSvg), `图标 ${iconId} 严禁使用 <text> 汉字/字母冒充图形`)
    assert.ok(!EMOJI_RE.test(plainSvg), `图标 ${iconId} 严禁使用 Emoji`)
    assert.ok(!CJK_RE.test(plainSvg), `图标 ${iconId} SVG 内严禁出现汉字`)
    assert.ok(!plainSvg.includes('--'), `图标 ${iconId} SVG 内严禁出现 "--"（会破坏 CSS mask）`)
  }

  // 同时验证带三明治底托（ink / street × tier1/2/3 / scenic done&undone / owned / landmark）渲染干净无违规
  for (const palette of ['ink', 'street']) {
    for (const fam of GAMEPLAY_FAMILIES) {
      for (const tier of [1, 2, 3]) {
        const svg = renderIconSvg(fam.iconId, {
          size: TIER_SIZE[tier],
          badge: gameplayBadgeStyle(fam.palette[palette], tier, palette),
        })
        assert.ok(svg.includes('<svg') && !/<text\b/i.test(svg) && !svg.includes('--'))
      }
    }
    for (const done of [false, true]) {
      const svg = renderIconSvg('scenic_photo', {size: 23, badge: scenicBadgeStyle(done, palette)})
      assert.ok(svg.includes('<svg') && !/<text\b/i.test(svg))
    }
    assert.ok(renderIconSvg('owned_ebike', {size: 22, badge: ownedEbikeStyle(palette)}).includes('<svg'))
    assert.ok(
      renderIconSvg('lm_scenic', {size: 16, badge: landmarkBadgeStyle('#2f5d4b', '#f4efe2', 1)}).includes('<svg'),
    )
  }
  assert.equal(MINI_SCALE > 0 && MINI_SCALE < 1, true)
  assert.equal(spriteScale(1), 2)
  assert.equal(spriteScale(2.5), 3)
})

test('每个固定玩法类别至少有 1 个有效点位、随地玩法完整、无非法坐标与重复冲突', () => {
  const fixedCategories = GAMEPLAY_CATEGORIES.filter(c => c.placement === 'fixed')
  const anywhereCategories = GAMEPLAY_CATEGORIES.filter(c => c.placement === 'anywhere')
  const countsByCat = new Map()
  const ids = new Set()

  assert.equal(GAMEPLAY_FIXED_PINS.length, buildGameplayFixedPins().length)
  assert.equal(GAMEPLAY_PIN_BY_ID.size, GAMEPLAY_FIXED_PINS.length)

  for (const p of GAMEPLAY_FIXED_PINS) {
    assert.ok(p.id && !ids.has(p.id), `重复或空点位 ID：${p.id}`)
    ids.add(p.id)
    assert.ok(p.category in GAMEPLAY_CATEGORY_BY_ID, `未知玩法类别：${p.category}`)
    assert.equal(p.family, GAMEPLAY_CATEGORY_BY_ID[p.category].family, `点位 ${p.id} 家族不匹配`)
    assert.equal(p.iconId, GAMEPLAY_CATEGORY_BY_ID[p.category].iconId, `点位 ${p.id} 图标 ID 不匹配`)
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.z), `点位 ${p.id} 坐标含 NaN/Infinity`)
    assert.ok(Math.abs(p.x) <= 40000 && Math.abs(p.z) <= 40000, `点位 ${p.id} 坐标超出桂林世界范围：(${p.x}, ${p.z})`)
    assert.ok(
      p.name.length >= 2 && p.shortName.length >= 2 && p.shortName.length <= 6,
      `点位 ${p.id} 名称/短名异常：${p.name}/${p.shortName}`,
    )
    assert.ok(!EMOJI_RE.test(p.name) && !EMOJI_RE.test(p.sub), `点位 ${p.id} 禁止出现 Emoji`)
    for (const brand of BLOCKED_BRANDS) {
      assert.ok(!p.name.includes(brand) && !p.sub.includes(brand), `点位 ${p.id} 含禁用真实商标 "${brand}"`)
    }
    countsByCat.set(p.category, (countsByCat.get(p.category) ?? 0) + 1)
  }

  for (const c of fixedCategories) {
    assert.ok((countsByCat.get(c.id) ?? 0) >= 1, `固定玩法类别 ${c.id} 未登记任何地图点位`)
  }
  assert.equal(GAMEPLAY_ANYWHERE_ENTRIES.length, anywhereCategories.length, '随地玩法入口数量必须与类别定义一致')
  for (const c of anywhereCategories) {
    assert.ok(
      GAMEPLAY_ANYWHERE_ENTRIES.some(e => e.category === c.id),
      `随地玩法 ${c.id} 缺少地图入口`,
    )
  }

  // 同类别点位之间禁止出现 < 2m 的意外重复（跨类别共享真实路口如十字街由 separateCoincidentPins 在屏幕空间拆开）
  const corePins = GAMEPLAY_FIXED_PINS.filter(p => p.category !== 'bus_stop')
  for (let i = 0; i < corePins.length; i++) {
    for (let j = i + 1; j < corePins.length; j++) {
      const a = corePins[i],
        b = corePins[j]
      if (a.category !== b.category) continue
      const dist = Math.hypot(a.x - b.x, a.z - b.z)
      assert.ok(dist >= 2, `同类别点位重合冲突（${dist.toFixed(2)}m）：${a.id} (${a.name}) <-> ${b.id} (${b.name})`)
    }
  }

  const manifestPath = join(ROOT, 'public/world/manifest.json')
  if (existsSync(manifestPath)) {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    if (manifest.region) {
      for (const p of corePins) {
        if (p.category === 'airport_hall' && !inRegion(manifest, p.x, p.z)) continue // 小开发包不含临桂机场属预期
        assert.ok(inRegion(manifest, p.x, p.z), `核心玩法点位落在开放区外：${p.id} (${p.x}, ${p.z})`)
      }
    }
  }
})

test('同步坐标零漂移（米粉店门口 / 茶饮店 / 直升机 / 交通劝导站 / 10 处水岸码头）', () => {
  // 1) 米粉店、茶饮店、直升机直接读玩法自己的落位
  const mifenPin = GAMEPLAY_PIN_BY_ID.get('mifen')
  assert.equal(mifenPin.x, TIANYUAN_SITE.triggerPos[0])
  assert.equal(mifenPin.z, TIANYUAN_SITE.triggerPos[2])
  const drinksPin = GAMEPLAY_PIN_BY_ID.get('drinks')
  assert.equal(drinksPin.x, DRINKS_SITE_CANDIDATES.wangcheng_mall.worldX)
  assert.equal(drinksPin.z, DRINKS_SITE_CANDIDATES.wangcheng_mall.worldZ)
  const heli = GAMEPLAY_PIN_BY_ID.get('helicopter')
  assert.equal(heli.x, helipad.x)
  assert.equal(heli.z, helipad.z)

  // 2) 解放桥劝导站与 web/src/traffic-duty/npc-officer.ts 严格一致
  const officerSrc = readFileSync(join(ROOT, 'web/src/traffic-duty/npc-officer.ts'), 'utf8')
  const spotBlock = officerSrc.match(/JIEFANG_OFFICER_SPOT\s*=\s*\{([\s\S]*?)\}/)?.[1] ?? ''
  const ox = Number(spotBlock.match(/x:\s*(-?[\d.]+)/)?.[1])
  const oz = Number(spotBlock.match(/z:\s*(-?[\d.]+)/)?.[1])
  const dutyPin = GAMEPLAY_PIN_BY_ID.get('traffic_duty')
  assert.ok(dutyPin && Math.hypot(dutyPin.x - ox, dutyPin.z - oz) < 0.01, `交通劝导站坐标与 npc-officer.ts 漂移`)

  // 3) 地图上的划船码头与 web/src/walk/free-docks.ts（boat.ts 拉船用的同一张表）逐一对上
  const boatPins = GAMEPLAY_FIXED_PINS.filter(p => p.category === 'boat_dock')
  assert.equal(
    boatPins.length,
    FREE_DOCKS.length,
    `地图登记 ${boatPins.length} 处划船码头，free-docks.ts 有 ${FREE_DOCKS.length} 处`,
  )
  for (const {
    name,
    bank: [bx, bz],
  } of FREE_DOCKS) {
    assert.ok(
      boatPins.some(p => Math.hypot(p.x - bx, p.z - bz) < 0.01),
      `缺少或漂移的码头坐标：${name} (${bx}, ${bz})`,
    )
  }
})

test('屏幕空间聚合、距离格式化与搜索逻辑确定且无副作用', () => {
  assert.deepEqual(clusterGameplayPins([], {radiusPx: 28}), [])
  const sample = [
    {pin: {id: 'a', tier: 1, family: 'food_work'}, x: 100, y: 100, worldX: 0, worldZ: 0},
    {pin: {id: 'b', tier: 2, family: 'food_work'}, x: 112, y: 106, worldX: 10, worldZ: 5},
    {pin: {id: 'c', tier: 2, family: 'city_life'}, x: 115, y: 108, worldX: 12, worldZ: 6},
    {pin: {id: 'd', tier: 2, family: 'city_life'}, x: 300, y: 300, worldX: 200, worldZ: 200},
  ]

  // 混合聚合：a/b/c 合成 1 枚 count=3 聚合章，d 单独保留；输入打乱后结果完全一致
  const mixed = clusterGameplayPins(sample, {radiusPx: 30})
  const reversed = clusterGameplayPins([...sample].reverse(), {radiusPx: 30})
  assert.deepEqual(mixed, reversed)
  assert.equal(mixed.length, 2)
  assert.equal(mixed[0].kind, 'cluster')
  assert.equal(mixed[0].count, 3)
  assert.equal(mixed[0].primary.id, 'a')
  assert.equal(mixed[1].kind, 'pin')
  assert.equal(mixed[1].pin.id, 'd')

  // 同家族 + Tier 1 独立：a 单独，b/c 不同家族不合并
  const mid = clusterGameplayPins(sample, {radiusPx: 30, sameFamily: true, standaloneTier: 1})
  assert.equal(mid.filter(i => i.kind === 'pin').length, 4)

  // 家族过滤
  const onlyFood = clusterGameplayPins(sample, {radiusPx: 30, family: 'food_work'})
  assert.equal(onlyFood.length, 1)
  assert.equal(onlyFood[0].kind, 'cluster')
  assert.equal(onlyFood[0].count, 2)

  // 同点屏幕空间拆开（例如十字街景册 + 外卖起点共享 [-881,-165]）
  const fanned = separateCoincidentPins([
    {pin: {id: 'spot-crossing', tier: 2, family: 'scenic_water'}, x: 400, y: 300, worldX: -881, worldZ: -165},
    {pin: {id: 'mission-noodle-03', tier: 2, family: 'duty_mission'}, x: 400, y: 300, worldX: -881, worldZ: -165},
  ])
  assert.equal(fanned.length, 2)
  assert.ok(Math.hypot(fanned[0].x - fanned[1].x, fanned[0].y - fanned[1].y) >= 32)
  assert.equal(fanned[0].worldX, -881)
  assert.equal(fanned[1].worldX, -881)

  // 多点挤一团：多轮求解后两两中心 ≥ 32px，世界坐标不动，输入顺序不影响结果
  const crowd = Array.from({length: 9}, (_, i) => ({
    pin: {id: `p${i}`, tier: 1 + (i % 3), family: 'city_life'},
    x: 200 + (i % 3) * 8,
    y: 200 + Math.floor(i / 3) * 8,
    worldX: i,
    worldZ: -i,
  }))
  const solved = separateCoincidentPins(crowd, 32)
  assert.deepEqual(solved, separateCoincidentPins([...crowd].reverse(), 32))
  for (let i = 0; i < solved.length; i++) {
    assert.equal(solved[i].worldZ, -solved[i].worldX)
    for (let j = i + 1; j < solved.length; j++) {
      assert.ok(
        Math.hypot(solved[i].x - solved[j].x, solved[i].y - solved[j].y) >= 32,
        `${solved[i].pin.id}/${solved[j].pin.id} 未拉开到 32px`,
      )
    }
  }

  // 距离格式化与搜索
  assert.equal(formatDistance(4), '10 m')
  assert.equal(formatDistance(124), '120 m')
  assert.equal(formatDistance(995), '1000 m')
  assert.equal(formatDistance(1460), '1.5 km')
  assert.equal(formatDistance(15200), '15 km')
  assert.equal(formatDistance(Number.NaN), '')
  assert.deepEqual(searchGameplay(''), [])
  assert.ok(searchGameplay('米粉').some(p => p.id === 'mifen'))
  assert.ok(searchGameplay('劝导').some(p => p.id === 'traffic_duty'))
  assert.ok(searchGameplay('游泳').some(p => p.id === 'swim-xiangbi'))
  assert.ok(searchGameplay('骆驼').some(p => p.category === 'qixing_park'))
  assert.ok(searchGameplay('麻将').some(p => p.category === 'cards'))
  assert.ok(searchGameplay('棋牌室').some(p => p.category === 'cards'))
  assert.deepEqual(searchAnywhere(''), [])
  assert.ok(searchAnywhere('无人机').some(e => e.id === 'drone'))
  assert.ok(searchAnywhere('打车').some(e => e.id === 'taxi_ride'))
})

test('大地图只读登记表：除任务（接单大厅）外，每个固定玩法都上图', () => {
  const layers = new Map(GAMEPLAY_CATEGORIES.map(c => [c.id, c.mapLayer]))
  for (const c of GAMEPLAY_CATEGORIES) {
    if (c.placement === 'anywhere') assert.equal(c.mapLayer, 'anywhere', `${c.id} 随地玩法不该有地图图层`)
    else assert.notEqual(c.mapLayer, 'anywhere', `${c.id} 固定玩法必须上图`)
  }
  // 不上图（menu）只留给从 L 菜单「接取任务」进的四类任务；别的玩法想不上图，先在这里写明理由
  assert.deepEqual(
    GAMEPLAY_CATEGORIES.filter(c => c.mapLayer === 'menu').map(c => c.id),
    ['mission_noodle', 'mission_errand', 'mission_race', 'mission_taxi'],
  )
  assert.equal(layers.get('bus_stop'), 'bus')
  assert.equal(layers.get('scenic_photo'), 'scenic')

  const everywhere = {contains: () => true, unlocked: () => true}
  const onMap = mapPoiPins(GAMEPLAY_FIXED_PINS, everywhere)
  const drawn = new Set(onMap.map(p => p.category))
  for (const c of GAMEPLAY_CATEGORIES)
    if (c.mapLayer === 'badge' || c.mapLayer === 'scenic')
      assert.ok(drawn.has(c.id), `${c.id}（${c.label}）登记了却没进大地图兴趣点`)
  assert.equal(onMap.length, GAMEPLAY_FIXED_PINS.filter(p => ['badge', 'scenic'].includes(mapLayerOf(p))).length)
  // 兴趣点按家族、类别登记顺序排
  const famIdx = new Map(GAMEPLAY_FAMILIES.map((f, i) => [f.id, i]))
  for (let i = 1; i < onMap.length; i++)
    assert.ok(famIdx.get(onMap[i - 1].family) <= famIdx.get(onMap[i].family), '兴趣点未按家族排序')

  // 景册打卡印没点亮不出，玩法徽章不受迷雾影响；可玩区外都不出
  const fogged = mapPoiPins(GAMEPLAY_FIXED_PINS, {contains: () => true, unlocked: () => false})
  assert.equal(fogged.filter(p => p.category === 'scenic_photo').length, 0)
  assert.ok(fogged.some(p => p.category === 'hospital'))
  assert.ok(fogged.some(p => p.category === 'swim'))
  assert.equal(mapPoiPins(GAMEPLAY_FIXED_PINS, {contains: () => false, unlocked: () => true}).length, 0)

  // map.ts 不再另起点位来源
  const mapSrc = readFileSync(join(ROOT, 'web/src/play/map.ts'), 'utf8')
  for (const old of ['map-pois', 'venue-pois', 'fishing/shores.json'])
    assert.ok(!mapSrc.includes(old), `map.ts 不该再直接读 ${old}，点位统一从 gameplay-map-pins 登记表来`)
})

test('茶饮店随 ?drinksSite / ?drinks=0 联动，品牌词与玩家常搜词都能搜到', () => {
  const zy = buildGameplayFixedPins('?drinksSite=zhengyang_208').find(p => p.id === 'drinks')
  const site = DRINKS_SITE_CANDIDATES.zhengyang_208
  assert.equal(zy.x, site.worldX)
  assert.equal(zy.z, site.worldZ)
  assert.ok(zy.keywords.includes('正阳路') && zy.sub.includes(site.label))
  assert.ok(!zy.keywords.includes('王城商厦') && !zy.sub.includes('王城商厦'))
  const off = buildGameplayFixedPins('?drinks=0')
  assert.ok(!off.some(p => p.id === 'drinks'))
  assert.ok(off.some(p => p.id === 'mifen'))

  const drinks = GAMEPLAY_PIN_BY_ID.get('drinks')
  assert.equal(drinks.name, DRINKS_SHOP_BRAND.displayName)
  for (const w of [DRINKS_SHOP_BRAND.nameEn, DRINKS_SHOP_BRAND.mascot.nameZh]) assert.ok(drinks.keywords.includes(w))
  const badges = GAMEPLAY_FIXED_PINS.filter(p => mapLayerOf(p) === 'badge')
  for (const q of [
    '蜜雪林城',
    '蜜雪',
    '奶茶',
    '米粉店',
    '雪宝',
    '冰淇淋',
    '柠檬水',
    'LINCHENG',
    'lincheng',
    '医院',
    '升旗',
    '小香港',
    '地下街',
    '游泳',
    '劝导',
    '机场',
  ])
    assert.ok(searchGameplay(q, badges).length > 0, `「${q}」应至少命中一个地图玩法`)
  assert.deepEqual(
    searchGameplay('奶茶', badges).map(p => p.id),
    ['drinks'],
    '搜「奶茶」只出茶饮店一条',
  )
})

test('玩法徽章顶替的区域地标：id 真实存在、离点位不超过 150 m、一处地标只被顶替一次', () => {
  const replaced = landmarksReplacedByPins(GAMEPLAY_FIXED_PINS)
  assert.deepEqual([...replaced.keys()].sort(), [
    'liangjiang-t2',
    'merryland-express',
    'qixing-park',
    'renmin-hospital',
  ])
  const byId = new Map(mapLandmarks.map(m => [m.id, m]))
  for (const [id, p] of replaced) {
    const m = byId.get(id)
    assert.ok(m, `顶替的地标 ${id} 不存在于 map-landmarks.ts`)
    const d = Math.hypot(m.x - p.x, m.z - p.z)
    assert.ok(d <= 150, `${p.id} 与顶替的地标 ${id} 相距 ${d.toFixed(0)} m，不是同一处`)
  }
  assert.equal(GAMEPLAY_FIXED_PINS.filter(p => p.landmarkId).length, replaced.size, '一处地标只能被一个点位顶替')
})

test('兴趣点钱包标记：能赚钱的类别都有服务端入账来源，米粉店（店内资金）不标', () => {
  const tagged = Object.fromEntries(GAMEPLAY_CATEGORIES.filter(c => c.money?.length).map(c => [c.id, [...c.money]]))
  assert.deepEqual(tagged, {
    drinks: ['earn', 'spend'],
    youcha: ['earn'],
    stall_luosifen: ['earn'],
    stall_bbq: ['earn'],
    stall_suanye: ['earn'],
    trike_rental: ['spend'],
    ebike_shop: ['spend'],
    clothing_shop: ['earn', 'spend'],
    smoke_shop: ['spend'],
    mod_garage: ['earn', 'spend'],
    cards: ['earn', 'spend'],
    fujia_board: ['spend'],
    fishing: ['earn', 'spend'],
    scenic_photo: ['earn'],
    helicopter: ['spend'],
    bus_stop: ['spend'],
    taxi_ride: ['spend'],
    traffic_duty: ['earn'],
    mission_noodle: ['earn'],
    mission_errand: ['earn'],
    mission_race: ['earn'],
    mission_taxi: ['earn'],
  })
  // 入账来源必须在服务端登记过，否则这个「能赚钱」是假的
  const source = {
    drinks: 'mission_errand:mixue_staff_shift',
    youcha: 'mission_errand:youcha_jinlongzhai',
    stall_luosifen: 'mission_errand:stall_luosifen',
    stall_bbq: 'mission_errand:stall_bbq',
    stall_suanye: 'mission_errand:stall_suanye',
    clothing_shop: 'mission_errand:lishang_street_snap',
    cards: 'cards',
    fishing: 'fishing',
    scenic_photo: 'spot_bounty',
    traffic_duty: 'mission_errand:traffic_duty_jiefang',
    mod_garage: 'mission_errand:street_show',
  }
  for (const c of GAMEPLAY_CATEGORIES.filter(c => c.money?.includes('earn'))) {
    if (c.id.startsWith('mission_'))
      assert.ok(MISSION_SOURCES.includes(c.id === 'mission_noodle' ? 'mission_delivery' : c.id))
    else assert.ok(source[c.id] in REWARD_RULES, `${c.id} 标了能赚钱，但 REWARD_RULES 里没有 ${source[c.id]}`)
  }
  assert.deepEqual(moneyOf(GAMEPLAY_PIN_BY_ID.get('mifen')), [])
  assert.deepEqual(moneyOf(GAMEPLAY_PIN_BY_ID.get('hospital')), [])
})

test('兴趣点列表：分店、棋牌室、钓点、码头合成一行（近的在前），其余一处一行', () => {
  const carousels = GAMEPLAY_CATEGORIES.filter(c => c.carousel).map(c => c.id)
  assert.deepEqual(carousels, ['ebike_shop', 'clothing_shop', 'smoke_shop', 'cards', 'fishing', 'boat_dock'])
  const here = {x: -880, z: -170}
  const pins = mapPoiPins(GAMEPLAY_FIXED_PINS, {contains: () => true, unlocked: () => true})
  const rows = poiListRows(pins, here)
  for (const id of carousels) {
    const matching = rows.filter(r => r.category === id)
    assert.equal(matching.length, 1, id)
    const items = matching[0].items
    assert.equal(items.length, pins.filter(p => p.category === id).length, id)
    const d = items.map(p => Math.hypot(p.x - here.x, p.z - here.z))
    assert.deepEqual(
      d,
      [...d].sort((a, b) => a - b),
      id,
    )
  }
  for (const id of ['ebike_shop', 'clothing_shop', 'smoke_shop', 'cards'])
    assert.equal(pins.filter(p => p.category === id).length, 8, id)
  assert.ok(pins.filter(p => p.category === 'fishing').length >= 21)
  assert.ok(pins.filter(p => p.category === 'boat_dock').length >= 2)
  for (const r of rows) if (!GAMEPLAY_CATEGORY_BY_ID[r.category].carousel) assert.equal(r.items.length, 1)
  // 行内名字：分店写「街道店」，钓点写水域名
  assert.equal(carouselLabelOf(GAMEPLAY_PIN_BY_ID.get('shop_fengbei_apparel')), '凤北路店')
  assert.equal(carouselLabelOf(GAMEPLAY_PIN_BY_ID.get('shop_shizijie_smoke')), '十字街店')
  assert.equal(carouselLabelOf(GAMEPLAY_PIN_BY_ID.get('shop_binjiang_cards')), '滨江路店')
  assert.equal(carouselLabelOf(GAMEPLAY_PIN_BY_ID.get('fish-yanhu')), '燕湖')
})

test('选中连锁店 / 棋牌室 / 钓点 / 码头时同类全部高亮，其它点位不连带', () => {
  const group = carouselGroupOf('shop_fengbei_apparel', GAMEPLAY_FIXED_PINS)
  assert.equal(group.length, 8)
  assert.ok(group.every(p => p.category === 'clothing_shop'))
  assert.ok(group.some(p => p.id === 'shop_fengbei_apparel'))
  const cardGroup = carouselGroupOf('shop_binjiang_cards', GAMEPLAY_FIXED_PINS)
  assert.equal(cardGroup.length, 8)
  assert.ok(cardGroup.every(p => p.category === 'cards'))
  assert.ok(carouselGroupOf('fish-xinghu', GAMEPLAY_FIXED_PINS).length >= 21)
  const dock = GAMEPLAY_FIXED_PINS.find(p => p.category === 'boat_dock')
  assert.ok(carouselGroupOf(dock.id, GAMEPLAY_FIXED_PINS).length >= 2)
  const single = GAMEPLAY_FIXED_PINS.find(p => !GAMEPLAY_CATEGORY_BY_ID[p.category].carousel)
  assert.deepEqual(carouselGroupOf(single.id, GAMEPLAY_FIXED_PINS), [])
  assert.deepEqual(carouselGroupOf(undefined, GAMEPLAY_FIXED_PINS), [])
})

test('山水舟渔：钓点排第一', () => {
  const first = GAMEPLAY_CATEGORIES.find(c => c.family === 'scenic_water')
  assert.equal(first.id, 'fishing')
})

test('钓点和码头不扎堆：钓点间、码头间至少 500 m，钓点离码头至少 250 m', () => {
  const fish = GAMEPLAY_FIXED_PINS.filter(p => p.category === 'fishing')
  const docks = GAMEPLAY_FIXED_PINS.filter(p => p.category === 'boat_dock')
  const check = (a, b, min) => {
    for (const p of a)
      for (const q of b) {
        if (p === q || (a === b && p.id > q.id)) continue
        const d = Math.hypot(p.x - q.x, p.z - q.z)
        assert.ok(d >= min, `${p.name} 和 ${q.name} 只隔 ${Math.round(d)} m（至少 ${min} m）`)
      }
  }
  check(fish, fish, 500)
  check(docks, docks, 500)
  check(fish, docks, 250)
})
