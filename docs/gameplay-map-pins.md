# 全城玩法地图图标与登记规范

> 状态：现行
> 负责范围：大地图 / 小地图全城可体验玩法的唯一点位登记表、地图图层、专属定制 SVG 图形图标、未来新玩法强制登记门禁
> 代码入口：`web/src/play/gameplay-map-pins.ts`、`web/src/play/gameplay-map-icons/index.ts`、`web/src/play/map.ts`、`web/src/play/map-poi-list.ts`、`web/src/play/play.css`、`web/src/play/gameplay-map-pins.test.mjs`
> 最后核对：2026-12-18

给所有可体验玩法提供一眼可辨的定制图形图标与导航直达入口，并把「**以后每新增可体验玩法都必须同步上地图图标**」固化为 CI 强制守卫。

`gameplay-map-pins.ts` 是大地图玩法点位的**唯一来源**：画布徽章、右侧兴趣点列表（IDOK-1049 的交互：点击居中聚焦、键盘 `↑/↓` 切换、触屏热区）、搜索、点选浮卡、搜索框下的快捷签都只读 `buildGameplayFixedPins(location.search)`，`map.ts` 不再另读商铺表、钓点表或单独的商铺 POI 文件。区域地标（IDOK-951 的 72 处，`web/src/play/map-landmarks.ts`）与公交线路图层是另外两套底图数据，不属于玩法登记。

## 怎么用

- **玩家**：按 `M` 或点击右上角小地图打开大地图。
  - 画布上画出登记表里所有固定玩法：商铺、米粉店、茶饮店、人民医院、十字街地下商业街、小香港、升旗台、广场大屏、14 处码头、39 处钓点、4 处亲水游泳岸、七星公园 6 处游园点、观光直升机、两江机场 T2、解放桥劝导站，加上景册打卡（点亮后才出）和公交站（公交图层）。玩法徽章不受迷雾影响；Tier 1 各级缩放都写名，Tier 2/3 拉近到 `scale ≥ 0.24` 再写名；全名超过 6 字写短名（`mapLabelOf`）。
  - 同一坐标的不同玩法（如杉湖码头与杉湖亲水岸）在街区层级由 `separateCoincidentPins` 在屏幕空间拆开 22 px，点选按拆开后的位置算；小地图与城区总览（`scale < 0.09`）不拆、画小。
  - 右侧兴趣点列表按 5 个家族分组（饮食打工 / 市井休闲 / 山水舟渔 / 出行低空 / 执勤任务），与画布共用同一套矢量图标，点击条目居中聚焦并弹出浮牌（前往 / 标记导航 / 打车去）。条目名字后面用小图标标出和钱包的关系：绿色铜钱 = 能赚钱，橙色购物袋 = 能消费，列表顶部一行图例说明；景册打卡的赏金领过就不再标能赚钱。
  - **合成一行左右切换**：类别上标了 `carousel`（行标题）的同类多处点位——漓行电驴行、漓尚服饰、桂香烟酒、桂柳棋牌室（各 8 家）、钓点（39 处）和码头（14 处）——合成一行（`poiListRows`，按离玩家由近到远排，默认显示最近的一处）。行头是品牌 / 类别名、赚钱消费图标和当前这一处的距离，下面一条「‹ 凤北路店 2/6 ›」（行内名字 `carouselLabelOf`：分店写「街道店」，钓点写水域名）。点箭头、焦点在行上按 `←/→`，或在行上横滑 ≥ 36 px 都会换一处，换了就居中并弹出浮卡；`↑/↓` 照旧换行。触屏下箭头可点区 42 × 42 px。地图上点中某一家时，列表那一行自动切到它。只有一处的不合并。
  - **同类一起高亮**：选中合成行里的任何一处（列表、地图、搜索都算，`carouselGroupOf`），画布上同类全部描细朱红框 + 淡底，选中那处粗框，其余玩法徽章压到 40 %，同类街区层级也写名；屏外的几处贴着可视区边缘（让开搜索框和右侧列表）画小徽章 + 朝外三角 + 离你的距离，落点相距 < 34 px 的并成一枚、角上写总数，点它平移到其中离你最近的一处并选中。选中我的电动车时，几辆车一起描框。
  - **浮卡不出屏**：浮卡横向夹在左边缘和兴趣点列表之间；窄屏放不下时只夹在画布内（盖住一点列表）。连锁总店浮卡副标题写「十字街店 · 总店」，分店写「城北 · 分店」。
  - **点选聚焦**：列表或搜索点选时拉到 `FOCUS_SCALE = 0.45`（约 2.2 m / px，桌面一屏约 2 km 宽），已经拉得更近就不动；能看到这一处周边几个路口。DOM 与交互在 `map-poi-list.ts`，选中什么由 `map.ts` 决定。
  - **我的电动车**：单机层有个人电动车时，列表最上面多一组「我的」，位置取停车位（没骑过就是买车那家店的提车位，`bike-location.ts`）；有几辆就合成一行切换。
  - 搜索：玩法点位走 `searchGameplay`（名字、短名、副标题、关键字，大小写不敏感，如「米粉」「奶茶」「lincheng」「医院」「游泳」「劝导」），另有地标、公交线路号与站名、底图地名。
  - 不上图的：四类任务（米粉外卖 / 同城跑腿 / 街道竞速 / 专车接单）从 `L` 菜单「接取任务」进，接单大厅里挑单，地图只标进行中任务的目标；无人机、龟龟打车随地可玩。
- **开发者（新增玩法必读）**：
  1. 在 `web/src/play/gameplay-map-icons/index.ts` 的 `GAMEPLAY_ICONS` 新增 1 枚独立 24×24 定制矢量 SVG 图形（仅用 `path` / `circle` / `rect` / `polygon`，**禁止 `<text>` 汉字印章、禁止 Emoji、禁止 `--`、禁止复用其他玩法的图标 ID**）；
  2. 在 `web/src/play/gameplay-map-pins.ts` 的 `GAMEPLAY_CATEGORIES` 登记玩法类别（归入 5 大矿物家族之一，指定 `tier`、`placement: 'fixed' | 'anywhere'` 与 `modulePath`；`mapLayer` 默认固定玩法 `badge`、随地玩法 `anywhere`，见下表）；
  3. 固定地点玩法在 `buildGameplayFixedPins()` 读取真实源码布局坐标（严禁瞎编坐标），随地可开玩法挂入 `GAMEPLAY_ANYWHERE_ENTRIES`。登记完大地图自动画出来，不用改 `map.ts`；
  4. 运行 `npm run test:gameplay-map-pins` 与 `npm run test:unit` 验证通过。若新增了非玩法底层设施目录（非用户可体验玩法），须在 `gameplay-map-pins.test.mjs` 的 `NON_GAMEPLAY_INFRA_DIRS` 显式说明并登记。

## 设计与接口

### 地图图层 `mapLayer`

| 值 | 在大地图上 | 现有类别 |
|---|---|---|
| `badge` | 玩法徽章：画布 + 兴趣点列表 + 搜索 + 点选，不受迷雾影响 | 除下面几行外的全部固定玩法 |
| `scenic` | 景册打卡印：点亮后才出，已 / 未打卡双态 | `scenic_photo` |
| `bus` | 公交图层画站点车标与线路 | `bus_stop` |
| `menu` | 不上图，从 `L` 菜单进 | `mission_noodle`、`mission_errand`、`mission_race`、`mission_taxi` |
| `anywhere` | 随地可玩，没有点位 | `drone`、`taxi_ride` |

`mapPoiPins(pins, {contains, unlocked})` 给出兴趣点（`badge` 全部 + 已点亮的 `scenic`，可玩区外不出，按家族、类别登记顺序排）；点位上的 `shopId` / `dockId` / `spotId` 让浮卡「前往」走 `goShop` / `goDock` / `goSpot`，其余走 `goPoint`。类别上的 `money`（`'earn' | 'spend'`）只算进出服务端钱包的钱：能赚钱的必须有 `lib/economy.ts` 的 `REWARD_RULES` 或任务表入账来源（单测检查），能消费的是 purchase / service 扣费；米粉店经营用店内资金（`mifen/state.ts` 的 `funds`），不进钱包，不标。现有标记：茶饮店（当店员 / 点单）、钓点（卖鱼 / 买饵）、桂柳牌局、漓尚服饰（街拍局酬劳 / 买衣服）赚钱又消费；电驴行、烟铺、观光直升机、公交、打车只消费；景册打卡、劝导站、四类任务只赚钱。点位上的 `landmarkId` 表示它顶替的区域地标（现有：`hospital` → `renmin-hospital`、`airport_hall` → `liangjiang-t2`、`qixing-huaxia-plaza` → `qixing-park`、`merryland` → `merryland-express`）：`landmarksReplacedByPins` 给出这张表，大地图街区层级不画这些地标、点不中，搜索命中也指向玩法点位；城区总览照常画地标。`buildGameplayFixedPins(search)` 接 `location.search`：`?drinksSite=` 换茶饮店落位，`?drinks=0` 下架茶饮店。

### 5 大矿物家族与 33 类玩法 · 38 枚图标

| 家族 | 宣纸底 / 街头底 | 覆盖玩法类别（独立 24×24 矢量图标） |
|---|---|---|
| 饮食打工 `food_work` | `#b84735` / `#b23a24` | `mifen`（田源米粉店）、`drinks`（蜜雪林城）、`youcha`（解放西路金龍寨打油茶：浅口油茶锅斜插木槌，见 [打油茶](youcha.md)）、`stall_luosifen`（三轮车螺蛳粉摊，随地：碗沿斜靠一只螺，见 [螺蛳粉摊](stall-luosifen.md)）、`stall_bbq`（三轮车烧烤摊，随地：炭槽上斜搭三串，见 [烧烤摊](stall-bbq.md)）、`stall_suanye`（三轮车酸嘢摊，随地：玻璃坛里泡着菠萝角、青梅、芒果丁）、`trike_rental`（三多路三轮车行，固定：侧看货三轮带方后斗），见 [摆摊](stall.md)、[三轮车行](tricycle-rental.md) |
| 市井休闲 `city_life` | `#b57214` / `#9c5a06` | `ebike_shop`、`mod_garage`（乐群路桂火改装：锻造轮毂 + 扳手 + 火花，改装台与「炸街」挑战）、`clothing_shop`、`smoke_shop`（桂香烟酒）、`cards`（8 家桂柳棋牌室，门前发牌/麻将，聊天邀请直进牌桌）、`hospital`（桂林市人民医院，门急诊楼 + 底托色镂空医疗十字）、`shizijie_b1`、`xiaoxianggang`、`flag_raise`、`square_screen`、`merryland`（笑满天旅游专线站台，摩天轮）、`fujia_board`（甲天下桌游馆，棋子 + 等轴骰子） |
| 山水舟渔 `scenic_water` | `#1d6f67` / `#0e7266` | `boat_dock`（14 处自由划船码头，表在 `web/src/walk/free-docks.ts`，和 `walk/boat.ts` 拉船用同一张）、`fishing`（39 处钓点，本家族排第一；钓点间、码头间至少 500 m，钓点离码头至少 250 m）、`scenic_photo`（10 处景册打卡，含已/未打卡双态）、`swim`（4 处亲水游泳岸）、`qixing_park`（七星公园游园）、`rongdong`（普陀山西壁脚七彩溶洞：孤峰剪影下镂空拱形洞口、两根钟乳石、一颗菱形晶光，坐标读 `rongdong/site.ts` 的 `RONGDONG_DOOR`，见 [七彩溶洞](rongdong.md)） |
| 出行低空 `transit_air` | `#26558a` / `#1e5fa8` | `helicopter`、`airport_hall`、`bus_stop`、`drone`（随地）、`taxi_ride`（随地） |
| 执勤任务 `duty_mission` | `#694a80` / `#7347a0` | `traffic_duty`（解放桥文明交通劝导站，交通锥 + 两道反光带图形）、`mission_noodle`、`mission_errand`、`mission_race`、`mission_taxi` |

两套底图剪影统一暖白 `#fbf8f0`；街头夜色底另加浅奶油护盾 + 深炭锁边托住对比度。

另附 5 枚辅助地图矢量图标替代原有单字汉字：`owned_ebike`（个人电驴停放）与 `lm_hub` / `lm_scenic` / `lm_civic` / `lm_campus`（4 枚低权重区域地标几何微徽，保留 `map-landmarks.ts` 的 `glyph` 数据兼容既有测试）。共 34 枚图标。

### 徽章样式与同步 Sprite 缓存

- **三明治底托**：`gameplayBadgeStyle(colors, tier, palette)` 按三级权重出形状（Tier 1 切角八角徽 / Tier 2 圆徽 / Tier 3 方徽），宣纸底带轻投影、街头底带护盾锁边；景册打卡 `scenicBadgeStyle(done, palette)` 双态（已打卡实心朱砂 + 右上打勾角标）；个人电驴 `ownedEbikeStyle`、区域地标 `landmarkBadgeStyle` 低权重浅底托。
- **同一份矢量数据两处渲染**：`renderIconSvg` 出纯 SVG 字符串（兴趣点列表 DOM、单测），`getBadgeSprite` / `drawBadge` 用 `Path2D` 同步画 2×/3× DPR 离屏位图并做 LRU 缓存（上限 320 张），画布重绘仅 `drawImage`，无 `Image.onload` 闪烁。
- **纯函数工具**：`clusterGameplayPins` / `separateCoincidentPins`（屏幕空间聚散与同点防遮挡）、`searchGameplay` / `searchAnywhere`、`formatDistance` 均为纯 Node 可导入的确定性函数，供后续地图交互扩展复用。

## 约束

- **严禁单字汉字印章与 Emoji**：画布图标与 DOM 图标均须走 `GAMEPLAY_ICONS` 纯矢量定义，单测自动拒绝 `<text>`、汉字、Emoji 与 `--`。
- **不新增 `requestAnimationFrame`**：地图重绘由主循环 `mapView.tick(dt)` 驱动，满足 `npm run check:raf`。
- **纯 Node 可导入**：`gameplay-map-pins.ts` 禁止顶层引入 Three.js 或 DOM，供 CI 零浏览器直接校验。底层设施目录（非用户可体验玩法，如 `sim`；新手带玩 `newbie` 只串联已有玩法、没有自己的地点，也登记在这里）须在 `NON_GAMEPLAY_INFRA_DIRS` 显式登记。
- **零真实商标 / 合规图形**：劝导站禁止警徽/盾徽/国徽，茶饮与商铺严禁真实商业商标。
- **唯一来源**：大地图上的玩法点位只从本登记表来，`map.ts` 不得再直读商铺表、钓点表或另建点位文件（单测检查）；`map-landmarks.ts` 的 72 处地标是另一套底图数据，不得与玩法登记混用。

## 验收

```sh
npm run test:gameplay-map-pins
npm run test:unit
npm run check:raf
npm run docs:check
```

通过标准：
- `gameplay-map-pins.test.mjs` 全绿（38 枚矢量图标、≥ 33 类玩法、0 坐标漂移、0 未登记玩法目录、除四类任务外每个固定玩法都进大地图、`map.ts` 不再直读其他点位来源、茶饮店随 URL 参数联动）；
- `npm run test:unit` 全绿且 `gameplay-map-pins.ts` 行覆盖率 ≥ 80 %、总耗时 < 30 s；
- `npm run check:raf` 与 `npm run docs:check` 0 报错。