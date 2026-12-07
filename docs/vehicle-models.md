# 载具车模与分层材质

> 状态：现行
> 负责范围：汽车（出租车、家用轿车、SUV、MPV、警车、轻卡）、国标电动自行车、宽体踏板电摩的程序化车模，车辆分层材质，车流夜间地面光池
> 代码入口：`web/src/look/vehicle-material.ts`、`web/src/walk/vehicle-parts.ts`、`web/src/walk/car-models.ts`、`web/src/walk/two-wheel-models.ts`、`web/src/walk/scooter-shield.ts`、`web/src/walk/ebike-mounts.ts`、`web/src/walk/vehicle-model.ts`、`web/src/taxi-ride/model.ts`、`web/src/traffic/models.ts`、`web/src/traffic/light-pools.ts`
> 最后核对：2026-12-07

步行世界（停放车、玩家驾驶的轿车、骑行的电动车）和街头车流共用同一套程序化车模与同一段车辆着色。造型比例、色板和桂林本土涂装依据 [桂林街头载具实拍参考](refs/vehicles/README.md)；不使用真实品牌车标、店招和共享单车品牌色。

## 怎么用

```ts
import {buildCarGeometry, buildCarWheel, carLayout, WALK_SEDAN_PAINTS} from './walk/car-models'
import {buildTwoWheelGeometry, ebikeBodyStyleFor} from './walk/two-wheel-models'
import {vehicleMaterial, createVehicleMaterial} from './look/vehicle-material'

// 汽车：车头朝 −Z、轮胎最低点 y = 0、未乘 CAR_SCALE；userData.wheels 是 4 个轮胎接地点。
const taxi = buildCarGeometry('taxi_ev')                     // 近景
const taxiFar = buildCarGeometry('taxi_ev', {far: true})     // 远景替身
const sedan = buildCarGeometry('sedan', {paint: WALK_SEDAN_PAINTS[1], wheels: false})

// 两轮车：joint 0 前轮 / 1 后轮 / 2 转向总成 / 3 车身；painted 过滤车漆件。
const ebike = buildTwoWheelGeometry('ebike', {paint: 0x6e95b8})
const sharedBike = buildTwoWheelGeometry('ebike', {paint: 0x5e7680, shared: true})   // 共享车差异件
const scooterBody = buildTwoWheelGeometry('emoto', {paint: 0xffffff, joint: 3, painted: true})
const scooterBoxed = buildTwoWheelGeometry('emoto', {paint: 0xffffff, grabRail: false})  // 装尾箱 / 尾翼时去掉 U 型扶手

new THREE.Mesh(taxi, vehicleMaterial())
```

- 车型 `CarKind`：`sedan`、`taxi_ev`（新能源宝蓝 + 银灰下裙、后门暖黄几何块、白壳梯形顶灯前后两面翠绿发光、8 位绿牌）、`taxi_ice`（通体深枣红 `#842225`、前门原创蓝白小标识条、顶灯朱红、蓝牌）、`police`（白车身 + 等高平直深蓝腰线（前轮拱顶上方 2 cm、外凸 7 mm，不被轮拱截断）、黑底座红蓝圆角灯罩、白牌红标）、`suv`（沿车壳实际轮拱开口折线走的 5 cm 黑色轮眉 + 窄黑下裙、贴顶低矮双纵轨、8 位绿牌）、`mpv`（短斜机盖、腰线 1.12 m、0.62 m 轮径、尾门角部红白竖灯、蓝牌在尾门中上部）、`truck`（倾斜前挡 + 黑色胶条框 + 双雨刮、侧窗胶条框、门缝线 + 内凹拉手、前轮眉 + 踏板、驾驶室下深色发动机挡块 + 前桥、底盘纵梁通到前保险杠 + 侧防护栏 + 油箱、货箱立筋 + 后门锁杆、嵌入式尾灯、细臂 + 竖支杆的双镜面后视镜、带胎面沟槽的 18 段轮胎 + 五孔钢圈、黄牌）。
- 乘用车前脸：格栅宽约车头宽的 46–50 %，在大灯下方不与灯腔重叠；大灯是 1.2 cm 厚的平贴灯腔（各层错开 2 mm），尾灯 ≤ 1 cm 厚，外缘都收在车头 / 车尾端面轮廓以内。轿车在 A 柱根部（z = −0.70）有一个过渡站位，前挡下缘圆顺地从机盖升起；车壳法线折角阈值 34°。
- 两轮车 `TwoWheelStyle`：`ebike`（国标电动自行车，车宽约 0.33 m、20 段闭合截面细胎 + 倒角轮圈（任意角度透过辐条都看得到对面半圈）、0.29 m 宽踏板、贴着中轴到后轮毂前的椭圆细链罩 + 曲柄脚踏、镀铬灯圈复古圆灯、下移 4 cm 的通透金属网车筐、缩短的后货架与尾灯牌照位）和 `emoto`（宽体踏板电摩，车宽约 0.49 m、盾形前护板内嵌双透镜 LED 大灯 + 日行灯眉 + 角部薄转向灯、护板顶缘直接伸进把头壳底部（不另做颈部护罩，无豁口无穿出）、宽胖胎、踏面 y = 0.236 m 的低平踏板 + 斜切内收底护板（最低 0.16 m）、一体双人长坐垫、齐平内嵌尾灯、收窄的锥形平叉、可选 U 型扶手）。
- 牌照字符是原创方块笔画字（`vehicle-parts.ts` 的 `PLATE_GLYPHS` / `plateStrokes`）：「桂」左右结构、开口环 C、分隔圆点和互不相同的 D / T / 1 / 3 / 5 / 6 / 7 / 8 笔画，每笔一个四边形，合并在车身同一 draw call 里。两轮车牌底色比汽车牌暗一档，全部是哑光 `TRIM`。
- 共享国标车 `shared: true`：主色仍是石板青 `EBIKE_SHARED_COLOR = 0x5e7680`，另有暖白下梁护板、车筐正面浅灰提示牌（原创小方框 + 两道短横条，无文字）、车尾深灰智能锁，无任何商业字样和品牌色。
- 停放电动车默认车型按漆色槽：`paint % 4 < 2` 为 `ebike`，否则 `emoto`；共享车一律 `ebike`；个人车按型号：`lijiang_light` → `ebike`，`city_range` / `xiangshan_gt` → `emoto`（`ebikeBodyStyleFor`）。`StaticBikeVisualOptions.bodyStyle` 可显式指定。
- 骑行电动车 `createDynamicEbike(paint, mods, type, style)` 返回的 rig 有 `bodyStyle` 和 `setBodyStyle(style)`；`applyMods` 传入带 `bodyStyle` 的配置也会切换，且 `setBodyStyle` 切换车型时同步按新车型重建改装件挂点；共享车强制 `ebike`。切换车型、共享 / 普通、装卸尾箱或尾翼（隐藏 / 恢复 U 型扶手）只替换 6 个车身网格的几何和灯组几何，不增加 draw call。电摩的大灯在不转向的前护板上，所以它的灯组和光束挂在车身（`ebike-body-lamps`），国标车圆灯仍随车把转。
- 改装件 `accessories(cfg, paint, emit, style)`（`ebike-mounts.ts`）按车型分流：国标车强光灯是圆灯两侧小射灯、天使眼贴圆灯镀铬圈；电摩强光灯是前护板下部一对射灯、天使眼是贴护板内嵌大灯的发光灯框（`body` 关节）。风挡是 6 × 4 格的双面复合曲面（水平环包 + 越往上越后仰 + 下缘两角微微上翘的 4 条横向弧带）+ 黑色细支脚：国标车风挡下缘 y = 1.135 m、贴在圆灯前上方（避开灯圈、天使眼和射灯），电摩风挡下缘抬到 y = 1.195 m 并前移到 z = −0.49，完全避开悬浮仪表。发射时 alpha 为透明 0.36 / 茶色 0.62：骑行车走 `frontModMat` 半透明，停放车单独挂一个半透明子网格 `bike-windscreen`（只在装风挡的车上 +1 draw call）。底盘灯条贴在踏板外侧下沿、比踏板侧面外露几毫米（不超出车身最宽处），前 45° 和后 45° 都能看到。金色避震下端落在平叉 / 后下叉上表面的深色固定座上，不穿过平叉。尾箱 / 外卖箱带黑色金属托架、圆角箱体、箱盖缝、锁扣与反光条；装了尾箱时不再生成尾翼。
- 电摩前护板截面、内嵌灯位置都在 `scooter-shield.ts`（`SHIELD_ROWS`、`SHIELD_LAMP`、`shieldPoint`、`shieldPatch`），车模、改装灯框和动态灯组共用，灯件贴在护板曲面上。最低一排截面沉进踏板，下两排内凹较浅，骑手鞋尖离内护板 ≥ 1.5 cm；最高一排（y = 1.07）伸进把头壳底面以内。
- 龟龟打车（`taxi-ride/model.ts`）的右后门按 `carSideProfile('sedan', z)` 车身截面放样（门底贴门槛 y = 0.226）：外板青玉（最下一段深青玉，与车身下沿同色）、内板深灰、窗框玻璃贴合车窗线，门把手跟门转。车身原位右后门整块（门槛到窗框上沿，含右后车窗玻璃、窗下镀铬条和原门把手）收成零面积，关门时由门扇补上；车厢常显：地板、门槛、后排坐垫 / 靠背 / 头枕、对侧内壁、顶棚和顶棚侧轨、前排座椅背板与后搁板隔板、深色 B–C 柱内门框，开门后门洞上下贯通。车顶小龟是焊接平滑法线（不再是折纸感的平面着色）。
- 玩家轿车 / 龟龟打车的灯组透镜（`createDynamicCar`）贴在车模灯位上：前灯是双透镜一条 + 琥珀角灯，尾灯是红灯块 + 倒车窗 + 琥珀段，全部平贴在车头 / 车尾端面、收在端面轮廓内。

## 设计与接口

- 顶点属性统一为 `position / normal / color / aMat`（步行世界）。`aMat` 取值见 `VEHICLE_MAT`：`PAINT` 清漆车漆、`GLASS` 强天空反射玻璃、`METAL` 合金镀铬、`RUBBER` 轮胎、`TRIM` 哑光塑料 / 皮垫、`LAMP` 灯罩、`PLAIN` 非载具（骑手、行人、船、自行车）。`vehicleModel()` 返回的所有几何（含 `bicycle`、`raft`、`rowboat`、`boat`）都带 `aMat`，`net-players.ts` 在同一网格上换几何不会缺属性。
- 车流 `BatchedMesh` 的 `aMask` 是 4 分量：`(车漆, 车灯, 警灯闪烁 ±1, 材质类别)`。`trafficModels()` 产出的全部几何（汽车、两轮车、骑手、行人）都是这个布局，`duty-traffic.ts` 不用改。`trafficMaterial()` 即 `createVehicleMaterial({batched: true})`。
- 车辆着色的声明注入在片元着色器的 `#include <fog_pars_fragment>` 之后：开雾时 `uHorizon` 由 `atmosphere.ts` 的雾块声明，不开雾时由 `#ifndef USE_FOG` 兜底；放在 `#include <common>` 后会在主世界（有雾）编译失败、车辆全部隐形。
- 材质分层：车漆 = 底漆 + 近镜面清漆瓣（地平线亮带 + 下方暗带 + 太阳锐高光）；玻璃 = 深炭墨蓝底（漫反射 × 0.14）+ 陡 Fresnel（`0.04 + 0.96 (1 − N·V)^4.8`）+ 专用玻璃反射 `vehGlassEnv`（压低均匀天空雾底，突出天际亮线、锐利斜向反射带和太阳高光；夜间深蓝夜幕 + 暖金细长街灯倒影）；橡胶粗糙度 0.88、饰件 0.72，夜间保留微弱漫反射与掠射轮廓，轮胎在夜里再多一点轮廓光；灯罩发光走保饱和软膝（`vehSoftKnee`：白灯可到 2.2，红 / 琥珀 / 顶灯色封顶约 1，不被色调映射洗成荧光粉）。
- 汽车车身是按 z 截面站位放样的一整张壳：玻璃、窗框、A 柱黑三角、出租车 / 警车涂装都按壳上的四边形分类上色，不叠玻璃片；车头车尾端面的扇形三角一律取车漆色（不再有车尾黑三角）。灯组、格栅、牌照、后视镜、门把手、雨刮、轮拱腔体（内衬 + 内壁）、SUV 轮眉、警车腰线和出租车门标是合并进同一 draw call 的小件或贴着车壳计算的贴片。
- 灯组平贴在车头 / 车尾端面上：熏黑灯腔 + 镀铬反光圈 + 双透镜 + L 形 LED 日行灯带 + 琥珀转向，各层沿法线错开 2 mm；尾灯是熏黑边框 + 宝石红灯块 + 刹车芯 + 白色倒车窗。牌照有凸起边框、底色和原创笔画字：7 位蓝牌「桂C·D3851」、8 位新能源渐变绿牌「桂C·D38561」、轻卡黄牌「桂C·T3681」、警车白牌「桂C·1381警」（末字红色）。
- 轮拱：深色轮罩内衬的每个弧点都夹在实际车壳以内（门槛以下车壳向车底收，内衬跟着收），不会从侧板或前下角穿出黑色三角；SUV 轮眉贴着车壳实际开口折线走（`builtSide` / `sillY`），两端封口。
- 车轮：18 段轮胎（圆润外胎肩）、抛光轮辋唇、深色凹陷轮毂腔、向外倾斜的立体五辐、亮银刹车盘、贴盘缘的深灰卡钳；轻卡用带胎面沟槽的轮胎 + 五个通风孔的锥面钢圈 + 轮毂凸台，后轴内侧双胎简化为闭合圆柱。
- 玩家轿车 `createDynamicCar`：轮位前 `z = −1.34`、后 `z = +1.31`、轮心 `y = 0.306`、轮距 `x = ±0.795`，整体乘 `CAR_SCALE = 0.85`。龟龟打车 `createTaxiModel()` 按 `aMat === PAINT` 把车漆换成青玉 / 米白双色（`y > 1.02` 为米白）。
- 两轮车轮轴 `EBIKE_AXLES = {front: 0.660, rear: 0.620, radius: 0.228}`，转向轴 `steeringZ = −0.43`，把手抓握点 `(±0.264, 1.128, −0.262)`，坐垫顶高 0.79 m，车底离地 ≥ 0.15 m，`ebike-mounts.ts` 改装件挂点两种车型通用。
- 车流两轮车：普通骑手约 45 % 国标电动自行车、55 % 宽体电摩（按 actor 的 `u, v` 确定，可复现）；超载一家人只用国标车；外卖箱、非法改装、戴盔 / 不戴盔都有两种车型的近景和远景。
- 夜间地面光池（`traffic/light-pools.ts`）：1 个共享 `InstancedMesh`、0 个动态光源；相机 95 m 内的车（≤ 48 辆，含路口排队停车，只跳过行人和倒地的车）画车头光扇和车尾高斯红色微映。汽车光扇 3.5 m × 8.5 m：两灯中心在保险杠处 ±0.16（约 ±0.56 m），随距离 y 缓慢外移（`0.16 + 0.1 y`），高斯宽度随 y 线性放大（`σ = 0.10 + 0.28 y`），车前 1.5–2 m 处交汇成一片无中缝的暖白宽光扇；两轮车光扇 1.9 m × 4.5 m，单灯近窄远宽（`σ = 0.09 + 0.26 y`）。边缘高斯衰减、无硬矩形边；`uNight < 0.08` 时整块隐藏。

## 约束

| 车模 | 近景三角面（按构造计算） | 远景三角面 |
|---|---|---|
| 家用轿车 `sedan`（含 4 轮） | 约 2825（`scripts/car.mjs` 要求 1500–3000） | 约 340 |
| 出租车 / 警车 | 约 2865 / 约 2970 | 约 340–352 |
| 紧凑 SUV | 约 2950 | 约 340 |
| MPV | 约 2945 | 约 400 |
| 轻卡 | 约 2980 | 约 400 |
| 国标电动自行车 `ebike` | 约 1580，共享车约 1630（不含脚撑，上限 1650） | 约 230 |
| 宽体电摩 `emoto` | 约 1635（不含脚撑，上限 1650） | 约 240 |

- 不新增实时光源；车灯发光、天空 / 太阳 / 夜灯反射都在着色里解析计算。
- 车流几何总量从旧版 59 组（368,304 顶点 / 16.86 MB）增至 79 组（513,852 顶点 / 25.48 MB，+8.62 MB，且不再下载旧 `traffic-cars.bin`）；实机中山中路/解放桥/十字街桌面 1440×900 实测 55.5–59.3 FPS、移动 844×390 DPR=2 4×CPU 节流 58.2 FPS，见 [性能预算](perf-budget.md)。
- 改装件对骑行车的 draw call 增幅仍 ≤ 3（`drawCallStats()`）。

## 验收

```sh
npx tsc -p web
node --import tsx scripts/car.mjs
node --import tsx --test web/src/walk/vehicle-lights.test.mjs web/src/walk/vehicle-launch.test.mjs web/src/walk/two-wheel-ground.test.mjs web/src/walk/kickstand.test.mjs web/src/carpool/seats.test.mjs web/src/traffic/wheel-pose.test.mjs
node --import tsx scripts/check-car-physics.mjs
node --import tsx scripts/check-ebike-stage1c.mjs
node --import tsx scripts/test-shared-ebike-v1.mjs
node --import tsx scripts/test-ebike-visual-ownership.mjs
```

通过标准：类型检查零错误；`vehicleModel('car', 0..3)` 三角面在 [1500, 3000]；上面各测试全部通过；浏览器里夜间车流有地面光池、白天无。
