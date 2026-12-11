# 打油茶 · 金龍寨

> 状态：现行
> 负责范围：解放西路金龍寨一楼打油茶玩法：门面、进出店、灶台一屏操作、客流、计价、钱匣入账
> 代码入口：`web/src/youcha/`、`web/src/boot/venues.ts`、`web/src/walk/interaction.ts`、`lib/economy.ts`
> 最后核对：2026-12-11

解放西路 7 号（湖光路口东南角）那栋楼的一楼开了一家打油茶店，门朝解放西路。玩家站到门口进店，在灶台前一屏打完一单恭城油茶：接单、炒、捶、煮、滤、配料、端茶，客人喝完付钱、打赏，还会要续碗。钱进主钱包。只开放一楼，楼上不进。

## 怎么用

- **进店**：步行走到门口 2.6 m 内，提示「进店 · 金龍寨」，按 `F`（触屏点提示）。城市暂停，切到店内画面。
- **离店**：左上「离店」或 `Esc`，回到门口。
- **一单的流程**（底部提示条一直告诉你下一步）：

| 步 | 桌面键鼠 | 触屏 | 判定 |
|---|---|---|---|
| 接单 | 点客人，或 `Enter` | 点客人 | 30 s 内不接，客人走 |
| 炒 | 按住空格或按住画面画圈翻炒，香了松手 | 按住画圈 | 火候进度在 72%–95% 松手最好，过 106% 糊 |
| 捶 | 圈碰圈按空格；红圈是重锤，按住蓄力、碰圈松手 | 点 / 按住 | 8 拍，间隔 0.6 s，第 4、8 拍是重锤，判定窗 ±0.2 s |
| 煮 | 按住空格倒水到线；`F` 加柴 | 按住倒水，点柴 | 守住「滚而不溢」区间 70%–100%，累计 4 s 算好，16 s 封顶 |
| 滤 | 按住空格倾锅，往上拖倒得快 | 按住拖 | 每碗倒到 85%–100% 线，过 108% 溢 |
| 配 | `1`–`5` 撒米花 / 花生 / 葱花 / 香菜 / 粑粑 | 点料碗 | 按单加，忌口的别放 |
| 端 | `Enter` 端给对应桌 | 点客人 | 等上茶耐心 95 s |

- **加彩**：客人喝完会举碗要续（最多 3 回，耐心 16 s），从锅里余茶直接续，每碗 ¥4。

## 设计与接口

### 计价

- 一碗 ¥8，加粑粑 ¥5，续碗 ¥4。一桌 1–3 碗。
- 质量 `q` = 炒 20% + 捶 25% + 煮 20% + 滤 15% + 配 20%（`rules.ts` 的 `quality`）。
- `q < 0.35`：只付六折、不打赏；否则付全价，小费 = 全价 × 0.6 × q² × 等候系数（耐心剩一半以上为 1，之后线性降到 0.5）。续碗小费 0–2 元。
- 一桌三碗 + 粑粑 + 打赏约 ¥47 封顶。

### 客流

每分钟来几桌 = `clamp(1.1 × 人流潮汐 × clamp(门口热度, 0.6, 1.8) × 饭点系数, 0.4, 4)`：

- 人流潮汐：`sampleCityTide(hour, 'clear', 'commercial').pedFactor`；门口热度：`sampleSpatialHeat(门口).pedBoost`，进店时各取一次。
- 饭点系数：基线 0.75，早 7:48、午 12:12 各一个小峰，傍晚 19:12 最大（+0.9，宽 2.2 h）。傍晚到夜里客人最多。
- 下一桌间隔服从指数分布，压在 4–90 s。随机数走 `simRandom.stream('youcha')`。
- 4 张矮桌，满座时新客不进。

### 钱

- 客人付的钱先进店里的钱匣（`till.ts`，`localStorage` 键 `glol.youcha.till.v1`，不进存档），至少隔 15 s 合成一笔调 `creditReward({source: 'mission_errand', refId: 'youcha_jinlongzhai', ...})` 入主钱包。
- 服务端上限（`lib/economy.ts` 的 `REWARD_RULES`）：`mission_errand:youcha_jinlongzhai` 单笔 ¥300、每天 ¥8000、间隔 15 s。钱匣按当天余量截断，离店时还有没入账的，等间隔到了再补一笔；刷新页面后下次进店接着入。
- 离店时提示本趟进账。

### 模块与帧

- 门面 `storefront.ts`：画在主画布上的店面道具（红金大匾「金龍寨」、两块长匾、门亭瓦檐、一对灯笼、四跨木格窗、门帘、地面暖光、门口热气）。不改楼体网格，挂在原楼北墙外。合并成 4 个 draw call；150 m 外整组不画（`THREE.LOD`）；热气在 `onBeforeRender` 里动，不起循环。门亭两根柱子经 `walker.syncObstacleVolume` 登记成碰撞体（id `youcha-storefront`）。
- 门口 `door.ts`：`boot/venues.ts` 按需 `import('../youcha/door')` 挂门面和门口；`walk/interaction.ts` 用 `youchaDoorCandidate` 出提示，`enterYouchaDoor` 进店。进店再 `import('./index')` 加载玩法。
- 店内 `index.ts`：`PlayModule` 名 `youcha-shop`，`runsWhileCityPaused`，自建 WebGLRenderer。城市暂停期间主循环只给 `update`，所以模拟在 `update` 里按 1/60 s 固定步长推进，每帧最多 6 步。退出时 `dispose` 释放渲染器、几何、材质、贴图和 DOM，并 `forceContextLoss`。
- 进店时 `walker.hold(true, 'shop')` 锁住角色，`document.body.dataset.youchaOpen = '1'`；`main.ts`、`entry.ts` 见到这个标记就暂停城市（同牌桌、桌游馆）；`walk/input-guard.ts` 把 `.yc` 算作模态浮层，触屏不穿透。城市环境声在店里静音，出店恢复。
- 店里客人用人物卡通着色，进店 `setCharacterLight` 换成灶火暖光，出店 `resetCharacterLight`。
- 低功耗（触屏或 ≤4 核）关阴影、像素上限 1.2 MP。

### 文件

| 文件 | 内容 |
|---|---|
| `site.ts` | 店址、门口坐标、提示登记 |
| `door.ts` | 门面挂载、进出店、钱匣入账 |
| `storefront.ts` | 门面道具与碰撞柱 |
| `rules.ts` | 纯规则：配料、各步判定、计价、客流 |
| `shop.ts` | 一单状态机与客人桌次 |
| `till.ts` | 钱匣：攒钱、限额、合笔入账 |
| `index.ts` | `PlayModule`、输入、固定步长 |
| `view.ts`、`hud.ts`、`icons.ts`、`youcha.css` | 画面同步、界面、图标 |
| `audio.ts` | 灶火、捶茶、倒水等音效 |
| `scene/` | 店内场景、灶台、客人、镜头 |

## 约束

- 只开放一楼；楼上和楼体不改。门面是道具，不算地点修补；楼体或地面要改时走 `pipeline/fixes/`。
- 店名用「金龍寨」，招牌字形自绘，不用真实商标。
- 米粉店菜单里的油茶套餐与本玩法无关，不联动。
- 不加存档字段。

## 验收

```sh
node --import tsx --test web/src/youcha/rules.test.mjs web/src/youcha/shop.test.mjs   # 随 npm run test:unit
```

规则与状态机单测全过。`?verify` 下进店后 `window.__glolYoucha` 指向当前店（`inspect()` 读状态、`earned` 本趟进账），离店清掉，供无头脚本驱动一单。实机：`/?verify&mode=walk&flow=0&time=19.5` 进步行后 `viewer.walkTo(-1091.9, -183.6, 0, 'youcha')`，门口出现「进店 · 金龍寨」，按 `F` 进店、打完一单后 `Esc` 离店，控制台 0 报错，钱包到账。
