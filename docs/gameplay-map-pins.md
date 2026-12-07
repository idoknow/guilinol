# 全城玩法地图图标与登记规范

> 状态：现行
> 负责范围：大地图 / 小地图全城可体验玩法专属定制 SVG 图形图标、单一真源注册表、未来新玩法强制登记门禁
> 代码入口：`web/src/play/gameplay-map-pins.ts`、`web/src/play/gameplay-map-icons/index.ts`、`web/src/play/map.ts`、`web/src/play/play.css`、`web/src/play/gameplay-map-pins.test.mjs`
> 最后核对：2026-12-07

给所有可体验玩法提供一眼可辨的定制图形图标与导航直达入口，并把「**以后每新增可体验玩法都必须同步上地图图标**」固化为 CI 强制守卫。

地图交互底座沿用 IDOK-1049 的右侧常驻紧凑兴趣点列表（`web/src/play/map-pois.ts`：点击居中聚焦、键盘 `↑/↓` 切换、触屏热区）与 IDOK-951 的 72 处地标（`web/src/play/map-landmarks.ts`）；本规范只负责把地图画布与兴趣点列表里的单字汉字印章统一升级为定制矢量 SVG 图形图标（宣纸 ink / 夜色 street 双主题）。

## 怎么用

- **玩家**：按 `M` 或点击右上角小地图打开大地图。
  - 地图画布上的玩法点位（商铺、米粉店、茶饮店、码头、钓点、景册打卡、观光直升机、区域地标、个人电驴）全部使用定制矢量图形徽章，不再出现单字汉字印章；
  - 右侧常驻紧凑兴趣点列表与画布共用同一套矢量图标，点击条目居中聚焦并弹出浮牌（前往 / 标记导航 / 打车去）；
  - 搜索框沿用 #1049 底座：可直搜商铺名称与关键词（如「米粉」「奶茶」「烟酒」）、码头 / 景册 / 钓点名称、地标名称与区域关键词、公交线路号与站名及底图地名；尚未接入搜索的玩法类别（如劝导站、小香港、升旗台、医院）经右侧兴趣点列表或画布徽章直达，注册表的 `searchGameplay` 留待后续接入。
- **开发者（新增玩法必读）**：
  1. 在 `web/src/play/gameplay-map-icons/index.ts` 的 `GAMEPLAY_ICONS` 新增 1 枚独立 24×24 定制矢量 SVG 图形（仅用 `path` / `circle` / `rect` / `polygon`，**禁止 `<text>` 汉字印章、禁止 Emoji、禁止 `--`、禁止复用其他玩法的图标 ID**）；
  2. 在 `web/src/play/gameplay-map-pins.ts` 的 `GAMEPLAY_CATEGORIES` 登记玩法类别（归入 5 大矿物家族之一，指定 `tier`、`placement: 'fixed' | 'anywhere'` 与 `modulePath`）；
  3. 固定地点玩法在 `buildGameplayFixedPins()` 读取真实源码布局坐标（严禁瞎编坐标），随地可开玩法挂入 `GAMEPLAY_ANYWHERE_ENTRIES`；
  4. 运行 `npm run test:gameplay-map-pins` 与 `npm run test:unit` 验证通过。若新增了非玩法底层设施目录（非用户可体验玩法），须在 `gameplay-map-pins.test.mjs` 的 `NON_GAMEPLAY_INFRA_DIRS` 显式说明并登记。

## 设计与接口

### 5 大矿物家族与 26 类玩法 · 31 枚图标

| 家族 | 宣纸底 / 街头底 | 覆盖玩法类别（独立 24×24 矢量图标） |
|---|---|---|
| 饮食打工 `food_work` | `#b84735` / `#b23a24` | `mifen`（田源米粉店）、`drinks`（蜜雪林城） |
| 市井休闲 `city_life` | `#b57214` / `#9c5a06` | `ebike_shop`、`clothing_shop`、`smoke_shop`（桂香烟酒）、`hospital`（桂林市人民医院，门急诊楼 + 底托色镂空医疗十字）、`shizijie_b1`、`xiaoxianggang`、`flag_raise`、`square_screen`、`cards`（随地） |
| 山水舟渔 `scenic_water` | `#1d6f67` / `#0e7266` | `boat_dock`（10 处真实码头）、`fishing`（10 处钓点）、`scenic_photo`（10 处景册打卡，含已/未打卡双态）、`swim`（4 处亲水游泳岸）、`qixing_park`（七星公园游园） |
| 出行低空 `transit_air` | `#26558a` / `#1e5fa8` | `helicopter`、`airport_hall`、`bus_stop`、`drone`（随地）、`taxi_ride`（随地） |
| 执勤任务 `duty_mission` | `#694a80` / `#7347a0` | `traffic_duty`（解放桥文明交通劝导站，交通锥 + 两道反光带图形）、`mission_noodle`、`mission_errand`、`mission_race`、`mission_taxi` |

两套底图剪影统一暖白 `#fbf8f0`；街头夜色底另加浅奶油护盾 + 深炭锁边托住对比度。

另附 5 枚辅助地图矢量图标替代原有单字汉字：`owned_ebike`（个人电驴停放）与 `lm_hub` / `lm_scenic` / `lm_civic` / `lm_campus`（4 枚低权重区域地标几何微徽，保留 `map-landmarks.ts` 的 `glyph` 数据兼容既有测试）。共 31 枚图标。

### 徽章样式与同步 Sprite 缓存

- **三明治底托**：`gameplayBadgeStyle(colors, tier, palette)` 按三级权重出形状（Tier 1 切角八角徽 / Tier 2 圆徽 / Tier 3 方徽），宣纸底带轻投影、街头底带护盾锁边；景册打卡 `scenicBadgeStyle(done, palette)` 双态（已打卡实心朱砂 + 右上打勾角标）；个人电驴 `ownedEbikeStyle`、区域地标 `landmarkBadgeStyle` 低权重浅底托。
- **同一份矢量数据两处渲染**：`renderIconSvg` 出纯 SVG 字符串（兴趣点列表 DOM、单测），`getBadgeSprite` / `drawBadge` 用 `Path2D` 同步画 2×/3× DPR 离屏位图并做 LRU 缓存（上限 320 张），画布重绘仅 `drawImage`，无 `Image.onload` 闪烁。
- **纯函数工具**：`clusterGameplayPins` / `separateCoincidentPins`（屏幕空间聚散与同点防遮挡）、`searchGameplay` / `searchAnywhere`、`formatDistance` 均为纯 Node 可导入的确定性函数，供后续地图交互扩展复用。

## 约束

- **严禁单字汉字印章与 Emoji**：画布图标与 DOM 图标均须走 `GAMEPLAY_ICONS` 纯矢量定义，单测自动拒绝 `<text>`、汉字、Emoji 与 `--`。
- **不新增 `requestAnimationFrame`**：地图重绘由主循环 `mapView.tick(dt)` 驱动，满足 `npm run check:raf`。
- **纯 Node 可导入**：`gameplay-map-pins.ts` 禁止顶层引入 Three.js 或 DOM，供 CI 零浏览器直接校验。底层设施目录（非用户可体验玩法，如 `sim`）须在 `NON_GAMEPLAY_INFRA_DIRS` 显式登记。
- **零真实商标 / 合规图形**：劝导站禁止警徽/盾徽/国徽，茶饮与商铺严禁真实商业商标。
- **不破坏 IDOK-1049 / IDOK-951 底座**：`map-pois.ts` 的兴趣点收集、右侧列表交互与 `map-landmarks.ts` 的 72 处地标坐标是交互与数据底座，图标层只叠加视觉，不得硬盖。

## 验收

```sh
npm run test:gameplay-map-pins
npm run test:unit
npm run check:raf
npm run docs:check
```

通过标准：
- `gameplay-map-pins.test.mjs` 全绿（31 枚矢量图标、≥ 26 类玩法、0 坐标漂移、0 未登记玩法目录）；
- `npm run test:unit` 全绿且 `gameplay-map-pins.ts` 行覆盖率 ≥ 80 %、总耗时 < 30 s；
- `npm run check:raf` 与 `npm run docs:check` 0 报错。