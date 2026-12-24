# 载具车模与分层材质

> 状态：现行
> 负责范围：33 款原创汽车（30 款民用 / 商用 + 3 款桂林官方车队）× 每款 10 色加权调色板、12 款广西本土两轮车（2 款国标电动自行车 + 10 款广西电摩）× 每款 10 色调色板、车辆双层清漆分层材质、车流夜间地面光池、龟龟打车专用车模
> 代码入口：`web/src/look/vehicle-material.ts`、`web/src/walk/vehicle-parts.ts`、`web/src/walk/car-catalog.ts`、`web/src/walk/car-shapes.ts`、`web/src/walk/car-models.ts`、`web/src/walk/two-wheel-catalog.ts`、`web/src/walk/scooter-shield.ts`、`web/src/walk/two-wheel-models.ts`、`web/src/walk/ebike-mounts.ts`、`web/src/walk/vehicle-model.ts`、`web/src/taxi-ride/model.ts`、`web/src/traffic/models.ts`、`web/src/traffic/light-pools.ts`、`web/src/traffic/car-lights.ts`、`web/src/walk/lens-surfaces.ts`、`web/src/walk/vehicle-lights.ts`
> 最后核对：2026-12-24

步行世界（停放车、玩家驾驶轿车、骑行电动车）和街头车流共用同一套程序化车模与车辆分层着色器。车型比例、涂装与广西电摩造型调研依据 [桂林街头载具实拍参考](refs/vehicles/README.md)；严格去品牌化，不使用任何真实品牌名、车标、英文拼写、商业外卖标识或共享单车品牌色。

## 怎么用

```ts
import {CAR_KINDS, CAR_CATALOG, CAR_PALETTES, buildCarGeometry, buildCarWheel, carLayout, WALK_SEDAN_PAINTS} from './walk/car-models'
import {TWO_WHEEL_MODELS, TWO_WHEEL_CATALOG, TWO_WHEEL_PALETTES, buildTwoWheelGeometry, ebikeBodyStyleFor} from './walk/two-wheel-models'
import {vehicleMaterial, createVehicleMaterial} from './look/vehicle-material'

// 汽车：车头朝 −Z、轮胎最低点 y = 0、未乘 CAR_SCALE；userData.wheels 是 4 个轮胎接地点。
const suv = buildCarGeometry('suv_offroad', {paint: CAR_PALETTES.suv_offroad[0].hex})
const taxi = buildCarGeometry('taxi_ev')                     // 近景（官方涂装）
const taxiFar = buildCarGeometry('taxi_ev', {far: true})     // 远景替身（< 380 三角面）
const sedan = buildCarGeometry('sedan', {paint: WALK_SEDAN_PAINTS[1], wheels: false})

// 两轮车：12 款模型（ebike_std / ebike_shared + 10 款广西电摩）；joint 0 前轮 / 1 后轮 / 2 转向总成 / 3 车身。
const ebike = buildTwoWheelGeometry('ebike', {paint: 0x6e95b8, modelId: 'ebike_std'})
const sharedBike = buildTwoWheelGeometry('ebike', {paint: 0x5e7680, modelId: 'ebike_shared', shared: true})
const guiwang = buildTwoWheelGeometry('emoto', {paint: 0xffffff, modelId: 'emoto_guiwang', joint: 3, painted: true})

new THREE.Mesh(suv, vehicleMaterial())
```

## 33 款汽车 × 10 色加权调色板

- **目录与形态分层**：`car-catalog.ts` 管理 33 款车型的元数据、桂林街面出镜权重、轮毂款式（6 种：`multi` / `twin5` / `aero` / `dish` / `offroad` / `steel`）、卡钳色、牌照类型与每款 10 色加权调色板；`car-shapes.ts` 提供 `plan()` 参数化放样生成器（在前后轮拱外侧与轮拱间补齐水平门槛站位、保持 `SEDAN` / `SUV` / `MPV` 精确轮廓与 `carSideProfile('sedan', z)` 契约不变）；`car-models.ts` 装配 8 种前灯语言、6 种格栅语言、5 种尾灯语言及专属外饰件（激光雷达、悬浮/奶白/全景顶、引擎盖复古双赛车纹 `Extras.stripes`、竖灯暗框 `Feat.tail.frame`、U 型凹槽货斗皮卡、果蔬筐与蓝苫布微卡、车顶空调中巴、桂林官方车队）。
- **6 大类 33 款 `CarKind`**：
  - 轿车 / 轿跑 / 掀背（9）：`sedan`、`sedan_exec`、`sedan_lux`、`sedan_sport`、`sedan_ev_fast`、`hatch_compact`、`wagon_gt`、`coupe_sports`、`retro_mini`
  - 城市微电（3）：`micro_box`、`micro_round`、`micro_pod`
  - SUV / 硬派越野（9）：`suv`、`suv_flagship`、`suv_coupe`、`suv_offroad`、`suv_boxy_lite`、`suv_subcompact`、`suv_lux_full`、`suv_ev_tech`、`suv_classic`
  - MPV / 厢式车（4）：`mpv`、`mpv_exec`、`mpv_family`、`van_cargo`
  - 皮卡 / 商用 / 旅游客运（5）：`pickup_crew`、`pickup_util`、`truck`、`truck_flatbed`、`minibus_tour`
  - 桂林官方车队（3，`fixedLivery: true`）：`taxi_ev`（宝蓝+银灰下裙+暖黄几何块+翠绿顶灯+8 位新能源绿牌）、`taxi_ice`（枣红金属漆+蓝白小标+朱红顶灯+7 位蓝牌）、`police`（白车身+深蓝腰线+红蓝圆角警灯+警牌）
- **10 色加权调色板（每款 10 色互不撞色）**：
  - 7 个明度与冷暖阶梯清晰的中性色（合计占 72–78%）：极地珍珠白 `#E6EAF0`、暖瓷象牙白 `#E2D4BC`、曜石黑 `#111418`、午夜黛墨灰 `#262E3A`、液态金属银 `#ABB4BE`、水泥中灰 `#5E6770`、深钛金灰 `#4B4641` / 摩卡枪灰 `#544940`；
  - 3 个车型专属克制金属/莫兰迪实色（合计 22–28%）。
- **车壳法线策略**：车身壳体按材质类 `18°` 焊接法线（腰线、轮拱唇折角锐利）；玻璃面板单独按 `35°` 焊接（曲面风挡顺滑无碎面、不沾染车漆立柱法线）；车头 / 车尾端面独立走平直法线（消除大平尾门 X 形折痕）；窗间立柱贴条 `pillarTrim` 收齐于玻璃上沿，白色/漆色车顶上窗框贯通无断口。
- **龟龟打车（`web/src/taxi-ride/model.ts`）**：按 1:1 真实紧凑轿车比例（`TAXI_SCALE = 1`，车顶高 1.445 m），保留青玉/米白双色哑光（`flatShading`）外观、车顶低模切面发光小龟、对称米白 A/C 柱 + 深色 B 柱、等高 `y = 0.82` 米白门把手、黑门槛、红卡钳与高位刹车灯；前门改为圆角朱印白文单字「龟」；右后门按 `carSideProfile('sedan', z)` 放样，开门后车厢地板/座椅/头枕/顶棚/内壁完整封闭不漏天空。

## 12 款广西电动车 / 电摩 × 10 色调色板

- **目录与护板分层**：`two-wheel-catalog.ts` 定义 12 款广西本土两轮车（2 款国标电动自行车 + 10 款广西街头主力电摩）与每款 10 色加权调色板（7 个中性色含冷珍珠白、暖香槟米灰 `#D8CCB6`、曜石黑、液态银、水泥灰、墨夜黑、深钛灰约占 71% + 3 个克制点缀色；共享车 `ebike_shared` 严格锁定石板青 `EBIKE_SHARED_COLOR = 0x5e7680`）；`scooter-shield.ts` 提供 8 套带 12–16 cm 闭合颊壁与内膝储物腔的前护板曲面（含胶囊灯贴片 `shieldCapsule` 与 `shieldInnerZ`）；`two-wheel-models.ts` 装配 24 段圆润轮胎、4 mm 实心打孔前刹车盘与卡钳、3D 螺旋弹簧减震（运动款带外置气瓶）、铸铝圆头后平叉、无悬空灯杆转向灯、内嵌尾灯与 `桂C` 笔画牌照。
- **12 款 `TwoWheelModelId`**：
  - 国标电动自行车（2）：`ebike_std`（经典低跨 U 管国标小电驴、铁丝车筐、立式电池、无干涉脚踏曲柄）、`ebike_shared`（石板青 `0x5e7680` 粗主梁内置电池、圆管防盗车筐、把心与尾座扫码盒、零商业品牌色与字样）
  - 广西主流电摩（10）：`emoto_commuter`（平踏实用通勤电摩）、`emoto_guiwang`（复古大圆灯+全周镀铬防撞护杠+双人沙发坐垫龟王）、`emoto_mecha`（硬核机甲双层贴壳装甲电摩）、`emoto_halo`（极简圆环光圈大灯+粗管防撞条）、`emoto_pebble`（软萌宽胶囊灯+暖奶油前饰框与侧带+隐藏式尾把）、`emoto_xunying`（俯冲鹰嘴双灯+分体羊角扶手+红簧气瓶）、`emoto_guihuo`（上翘鸭尾+阶梯坐垫+短尾牌架+红圈轮鬼火）、`emoto_cargo`（加长平踏载货板+粗管前杠+带侧翼重型钢网尾架）、`emoto_delivery`（外卖专用双斜撑方管托架+纯色无标保温箱+前挡手机架）、`emoto_cruiser`（长途巡航三连矩阵灯+实心双面平滑中高风挡+带托架斜撑一体尾箱）
- **街头配比（电摩大占比、新国标小占比）**：车流常规两轮车按 `street` 权重约 **90.6% 各类广西电摩 + 9.4% 新国标电自**（违章无头盔/改装两轮 `wideScooter` 同步 88% 电摩 + 12% 新国标）；路边停放非共享私家车约 **75% 电摩 + 25% 新国标**；共享电车仍 100% 锁定 `ebike_shared`（石板青 `0x5e7680`）。
- **物理与握把契约（严格不变）**：轮轴 `EBIKE_AXLES = {front: 0.660, rear: 0.620, radius: 0.228}`、转向轴 `steeringZ = −0.43`、握把 `(±0.264, 1.128, −0.262)`、坐垫顶高 `TWO_WHEEL_SEAT_TOP = 0.79`、4 关节（`0/1/2/3`）、`minY = 0`（`|minY| < 0.003`）、`ebike-mounts.ts` 改装件全系适配且风挡 `screen()` 为 12×6 实心 4 mm 双层平滑曲面。

## 分层材质与夜间地面光池

- **顶点属性**：步行世界统一为 `position / normal / color / aMat`（`PAINT=0, GLASS=1, METAL=2, RUBBER=3, TRIM=4, LAMP=5, PLAIN=6`）；车流 `BatchedMesh` 的 `aMask` 为 `(车漆, 车灯, 警灯闪烁 ±1, 材质类别)`，零拷贝按 `BatchedMesh.setColorAt` 对齐全部 33 款汽车 × 10 色与 11 款非共享两轮车 × 10 色。
- **双层车漆与玻璃着色（`vehicle-material.ts`，cache key `r6`）**：
  - 车漆：金属底漆随视角冷暖翻转（flop）+ 锐利清漆 Fresnel；对水平朝上面（`vehWN.y`）的低明度深黑/墨灰车漆同时压实广角天空反射与直接镜面泛白，俯视角下引擎盖与车顶保持深邃钢琴烤漆；高明度珍珠白经 `vehPaintKnee` 软膝保留正午明暗层次。
  - 玻璃：深墨绿蓝底色 + 陡 Fresnel；压低水平地平线带并把主天际反射上移到 `r.y ∈ [0.18, 0.55]`，消除竖直侧窗腰部乳白条带。
  - 灯罩：白天常态尾灯发光降至 `0.12`（夜间随 `uNight` 升至 `1.85`），并经 `vehSoftKnee` 保饱和限幅。
- **车灯贴合**。车流和玩家载具从模型的 `LAMP` 面提取灯罩三角形。车流使用车轮贴地后的车身矩阵，玩家汽车灯组跟随悬挂，电动自行车前灯跟随车把，电摩前灯跟随护板。切换车型时重建灯面、光晕和光束挂点。切远近光只调整照射范围和亮度，灯距保持不变。新增车型时需沿用对应的灯色常量，仪表和装饰件应与灯罩区分。
- **夜间地面光池（`traffic/light-pools.ts`）**：1 个共享 `InstancedMesh`、0 个动态光源，相机 95 m 内 ≤ 48 辆车投射高斯暖白前光扇与车尾红微映，`uNight < 0.08` 整块隐藏。

## 约束与实测指标

- 玩家驾驶家用轿车 `vehicleModel('car', 0..3)` 三角面为 **2,960**（满足 `scripts/car.mjs` `[1500, 3000]` 预算）；所有 33 款汽车远景替身 `< 380` 三角面；12 款两轮车远景替身 `< 300` 三角面。
- 不新增任何 Three.js 实时光源（0 `PointLight` / `SpotLight` / `RectAreaLight`）。
- 此前版本的车流 `trafficModels()` 共 162 组几何（`1,154,664` 顶点 / 约 `60.04 MB`），当时的 `main` + `world-dev-e4b2685294d1` 实测（0 WebGL/console 错误）：
  - 桌面 `1440×900`：解放桥白天 **55.5 FPS** / 夜间 **58.8 FPS**，中山中路白天 **54.5 FPS** / 夜间 **56.6 FPS**，十字街夜间 **57.7 FPS**；
  - 移动 `844×390 DPR=2 4×CPU` 节流（中山中路）：**52.2 FPS**（117 draw calls）。
- 改装件对骑行车 draw call 增幅 ≤ 3。

## 验收

```sh
npx tsc -p web
npx vite build web --config web/vite.config.ts
node scripts/check-style.mjs --base origin/main
npm run check:random
npm run test:unit
npm run test:save
npm run test:replay
node --import tsx --test web/src/traffic/car-lights.test.mjs web/src/walk/vehicle-lights.test.mjs
node --import tsx scripts/check-car-physics.mjs
node --import tsx scripts/check-ebike-stage1c.mjs
node --import tsx scripts/test-shared-ebike-v1.mjs
node --import tsx scripts/test-ebike-visual-ownership.mjs
npx tsx scripts/verify-ebike-grip.mjs
```
