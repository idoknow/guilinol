# 电摩改装与「炸街」

> 状态：现行
> 负责范围：自家电摩车型、改装件与炫酷值、烧胎、乐群路桂火改装店（改装台）、「炸街」计分挑战
> 代码入口：`web/src/game/catalog.ts`（车型、改装件）、`web/src/game/emoto-flex.ts`、`web/src/game/commerce.ts`（卸回原厂）、`web/src/walk/ebike-mods.ts`、`web/src/walk/ebike-burnout.ts`、`web/src/walk/burnout-smoke.ts`、`web/src/ui/shop/mod-bench.ts`、`web/src/mod-garage/`
> 最后核对：2026-12-11

桂林街上的车基本都是电摩，玩家的车也是。这份文档讲：能买哪些车、能改哪些件、改完怎么算「炫」，以及改完开出去「炸街」怎么计分发奖。车型和改装件的现实依据见 [桂林电摩市场与爆改文化调研](research/emoto-guilin-market.md)。

## 怎么用

1. 去乐群路的「桂火改装 · 乐群路旗舰店」（大地图类别 `mod_garage`），走到店门口按 `F`（触屏点「进店」）打开改装台。
2. 改装台顶部是炫酷值读数：当前分、档位、离下一档还差多少、这台车的上限。四个页签：动力 / 灯光 / 车身 / 炸街。选中一件，镜头会转到那个部位（侧面、车头、轮子、车尾），左边实时预览。选中烧胎烟，镜头站到车头斜前方，展示车每 3.2 s 原地烧一轮胎、松开时滚出一大团该色的烟；选中喇叭，按那款音色响一声（蜗牛、原厂两声短促，三连音整段），车头荡出声波弧。装上有火花、扳手声、顿帧；升档时地面金环、升档音、车身弹一下。已买的件随时「卸回原厂」，不退钱、再装免费。
3. 表头右边「出街炸街」（下面写着当前得分倍率）：关掉改装台，把主力车停到店门口西侧人行道（交车位），地上金色光圈。骑上去倒数 3 秒开始。
4. 90 秒内，在金色光束标着的围观热点里做招式攒热度，热度满了这个热点「炸开」，再去下一个。三个热点：乐群路、中山中路、十字街南口。
5. 时间到、下车超过 4 秒、或骑出街区（离三个热点中心 420 m）就结算：战报卡给档位、分数、最高纪录、各项数据和奖金。`Enter` / 「再来一趟」一键重开，`Esc` / 「收工」退出；战报开着时直接骑上车也算收工。

### 招式

| 招式 | 怎么做 | 分值（基础） |
|---|---|---|
| 翘头 | 有速度时按住 `空格`（触屏翘头键），抬起 ≥ 0.4 s 落地给分 | `120t + 60t²`（t 秒）；≥ 2.5 s 叫「天地翘」 |
| 压弯 | ≥ 18 km/h 时把弯压到抓地极限的 60% 以上，撑 ≥ 0.35 s | `180t`；最深到 85% 叫「贴地压弯」再 +260 |
| 原地弹射 | 低速按住油门 + `Shift` 烧胎蓄力（≥ 0.33 s，满蓄 1.1 s），松 `Shift` 弹出去；弹出后要先刹停才能再烧 | 350 |
| 拉满 | 顶速 92% 以上撑 1.2 s；掉到 70% 以下才能再拿 | 220 |
| 鸣笛 | 连击中按 `H`（触屏喇叭键），每招之后一次 | 30，连击窗口 +1.1 s，不涨连击数 |

- 每招进连击，2.6 s 内接下一招就续上；窗口归零时整串入账：`待入账 × 连击倍率 × 改装倍率`。连击倍率 `1 + 0.25 × (n − 1)`，封顶 ×3。正在做的招（翘着、压着、拉着）不走表。
- 同一串里重复同一招，每重复一次 ×0.75，逼着换花样。
- 在当前热点圈里做的招 ×2，并按 `分值 × 改装倍率` 加热度。
- 连击中翻车：整串作废（战报记一次翻车），已入账的分不动。
- 热点炸开奖励 600 / 1200 / 1800 分；三个全炸开，剩下每秒折 60 分并提前结束。

### 档位与奖金

| 档位 | 分数 | 奖金 |
|---|---|---|
| 有点动静 | 3,000 | ¥200 |
| 半条街回头 | 7,000 | ¥500 |
| 整条街沸腾 | 12,000 | ¥900 |
| 乐群路车王 | 18,000 | ¥1,500 |

### 炫酷值

每个改装件有炫酷分，按车型的可装槽位累加（`flexScore`）。档位：素车 0、小改 20、中改 50、大改 90、爆改 135、车王 180。炸街得分倍率 `flexMultiplier = min(2, 1 + 炫酷值 / 200)`。小轻骑满改到不了车王，鬼火战斗街车和象山疾风电摩可以。

## 设计与接口

### 车型与改装件

- 车型 6 款（`PERSONAL_EBIKE_MODELS`）：漓江小轻骑 ¥1,800、鹅卵石复古踏板 ¥2,800、城心续航摩 ¥3,600、大龟王巡城踏板 ¥4,200、鬼火战斗街车 `guihuo_street` ¥5,200、象山疾风电摩 `xiangshan_gt` ¥6,800。`allowedVisuals` 决定每款能装哪些槽。
- 改装件 18 个 `mod:*`，按槽位：轮毂 `rim`（鎏金 / 朱砂红 / 电镀刀锋）、轮胎 `tire`（半热熔街胎 / 直线加宽胎）、刹车 `brake`（对四卡钳）、贴膜 `wrap`（哑光 / 电镀镜面 / 变色龙幻彩）、恶魔眼 `demonEye`、底盘灯效 `glow`（呼吸 / 流水幻彩）、喇叭 `horn`（蜗牛气喇叭 / 三连音乐喇叭）、车把 `bars`、烧胎烟 `smoke`（漓江青 / 桂花金 / 朱砂红）。原有的 `visual:*` 套件（漓江青底盘霓虹、鬼火夜城全套等）照旧。
- 手感件进 `ebikeHandling` / `personalRideMods`：卡钳加刹车力，街胎加抓地，直线胎加起步。外观件进 `personalBikeLook`（车模、贴图、底盘灯、喇叭音色 `setHornTone`、烧胎烟色）。
- 底盘灯带由「灯带套件」（`neon` / `ghostfire`）和「灯效」（`glow`）共用：卸一类不熄另一类，两类都没了才回原厂。

### 钱包与存档

- 买车、买件走钱包 `executePurchase`；卸回原厂走 `revertEbikeSlot(vehicleId, slotKey)`，只改外观不动钱，事件 `garage:mod`。
- 炸街奖金走 `creditReward({source: 'mission_errand', refId: 'street_show', amount, idempotencyKey: 'street_show:<开场时间戳>'})`，服务端规则登记在 `lib/economy.ts` 的 `REWARD_RULES['mission_errand:street_show']`：单笔 ≤ ¥1,500、单日 ≤ ¥12,000、两笔间隔 ≥ 60 s。结算时先核间隔和当天（北京时间）已领总额（`showPayable`，只读存档块的领奖记录：钱包流水只留最近 64 笔，不够算当日已领）：今天领满就不发；离上一笔不到 61.5 s 就不发，战报写「N 秒后再跑才有」；当日余量不足整档按余量发。不延后补发：补发要跨刷新、跨账号保存，容易丢单或发错人。
- 存档顶层字段 `streetShow`（`SAVE_V2_FIELDS` 已登记，样本 `scripts/fixtures/saves/v2-current.json`）：`{version: 1, best, bestModel, plays, lastAt, paidAt, paidDay, paidToday}`。战绩加领奖记录（`paidDay` 是北京时间日序号 `showDay`），`recordStreetShow(score, modelId, paid)` 写盘，返回 `{best, saved}`：没写进去不报新纪录、不发奖金。云端合并只增不减（`mergeStreetShow`；领奖额同一天取大、跨天取新的一天；比当前时间还新的领奖记录先丢掉）。

### 「炸街」模块

- `web/src/mod-garage/street-show.ts`：副玩法模块 `street-show`（`resources: {owner: 'module', renderer: 'main'}`），经 `playModules.enter/exit` 进出，不起循环。阶段 `mount`（取车，120 s 或离交车位 70 m 自动退出）→ `count`（3 s）→ `run`（90 s）→ `result`。
- 只读：骑行遥测 `rides.ebikeTelemetry`（`kmh`、`maxKmh`、`wheelie`、`leanDangerRatio`、`burnoutLaunches`、`hornSeq`、`crashPhase`、`bikeIsDown`）、存档、车位置。改别人的状态只走命令：送车 `rides.spawnPersonalBikeAtBay(MOD_GARAGE_SHOP_ID, vehicleId)`、发钱 `creditReward`、记战绩 `recordStreetShow`。
- `street-show-score.ts`：纯计分（无 DOM、无 three），`createShowScore(flexMult).step(sample)` 返回事件 `trick` / `bank` / `bust`；`flush()` 收尾入账，`bonus(points)` 直接加分。开场第一帧的遥测计数只当基线。
- `street-show-hud.ts` + `street-show.css`：区 2（右上，跟在余额下面；触屏贴小地图左边）时间、分数、热点进度、方向箭头和距离、热度条；区 4（底中，自动让到骑行仪表条上面；触屏挪到顶部居中）弹字、连击倍率、待入账、连击窗口；倒数和横幅在画面上部，不挡中央。战报卡在底中，可点，矮屏改三列。炸街期间收起任务入口和任务简卡（`body[data-street-show]`）。
- `street-show-marks.ts`：热点 = 地面光圈 + 圈边光幕（1.8 m）+ 34 m 交叉光束 + 3 个上飘环；取车点光圈；炸开时冲击圈 + 140 片彩纸（`InstancedMesh`）。全是 `MeshBasicMaterial`（`fog: false`），一个热点 6 个绘制调用，模块退出时全部释放。
- `sfx.ts`：程序化音效（WebAudio，无音频文件）：扳手、升档、招式（按连击五声音阶往上走）、入账、翻车、倒数、热点炸开的人群欢呼、结算。
- 交车位：`site.ts` 的 `BAY_U` / `BAY_D`（门面局部 u +2.4、d 6.6），`storefront.ts` 落位后用 `updateShopTrigger` 登记 `deliveryBay`，车头朝东（`START_YAW`）。

## 约束

- 不新增光源、不新增动画循环；纯视觉随机写 `// rng:visual`。
- 炸街路线全在乐群路—中山中路—十字街一带的大街上，不进学校安静区。
- 没有武器和伤害；翻车只会摔倒爬起，炸街里只是丢掉当前连击。
- 骑电摩时 `H` 是喇叭，不再弹「先下车再叫车」（`taxi-ride/hotkey.ts`）；自行车、乘船时照旧提示。

## 验收

```sh
node --import tsx --test web/src/game/emoto-mod.test.mjs              # 炫酷值、手感倍率、烧胎、卸回原厂（含底盘灯带共用）
node --import tsx --test web/src/mod-garage/street-show-score.test.mjs # 炸街计分、连击、翻车作废、热点 ×2、鸣笛续窗、档位奖金不超上限、存档块、领奖间隔与日上限
npm run test:save                                                       # streetShow 存档字段与样本
npm run test:taxi                                                       # 电摩 H 键是喇叭
npm run test:unit                                                       # 以上两个单测随 unit 跑
```

浏览器里：`/?play` 进城，去乐群路改装店买一台鬼火战斗街车、装几件，点「出街炸街」走完一趟。通过标准：倒数、招式弹字、连击入账、热点炸开横幅与彩纸、战报与奖金入账都出现，控制台除世界包 404 外零报错，`playModules.active()` 收工后为空。
