# 测试分层

> 状态：现行
> 负责范围：测试分哪几层、各层命令、改什么跑什么；纯逻辑单测的范围和 CI 门槛
> 代码入口：`scripts/unit.mjs`、`scripts/test-wallet.mjs`、`scripts/test-mission-runner.mjs`、`scripts/test-duty-violations.mjs`、`scripts/test-economy.mjs`、`.github/workflows/unit.yml`、`scripts/check-style.mjs`、`biome.json`、`.github/workflows/style.yml`、`.github/workflows/foundation.yml`
> 最后核对：2026-12-12

本文写给改代码前想知道"该跑哪些测试"的人。原则：**规则和数值用单测锁住，画面才用截图**。浏览器回归慢、依赖世界包和 GPU，只用来证明画面和端到端操作。

## 四层测试

| 层 | 证明什么 | 命令 | 耗时 | 依赖 | CI |
|---|---|---|---|---|---|
| 单测（纯逻辑） | 经济、任务、违章判定等规则在边界上算得对，结果可复现 | `npm run test:unit` | 约 3 s | 只要 `npm ci` | 每个 PR，`unit / test` |
| 其他 Node 测试 | 存档迁移、下穿路轨段切分与净空、服务端经济、接口 | `npm run test:save`、`npm run test:underpass`、`npm run test:economy-server`（要 docker）、`npm test` | 1–30 s | 视脚本而定 | `test:save` 与下穿路纯逻辑用例（经 `test:unit`）每个 PR |
| 浏览器回归 | 真实页面里的操作链路：步行、骑车、开车、飞行、交通 | `npm run verify:walk`、`verify:ride`、`verify:drive`、`verify:traffic` 等，全套 `npm run qa` | 分钟级 | 开发世界包（`npm run world:dev`）、Playwright | 否，本地跑 |
| 截图 | 画面、UI、地标外观 | `npm run qa` 产出 `captures/qa/`；各 `verify:*` 的截图 | 分钟级 | 同上 | 否，验收时看 |
| 性能 | 绘制量、内存、帧时间是否超预算 | `npm run perf:route`，每天 10:00 对 main 自动跑 | 约 20 min | 开发世界包 | 每天一次（北京时间 10:00，比较过去 24 小时），`route-perf / measure`，结果推开发群，见 [性能门禁](perf-gate.md) |

浏览器默认用 SwiftShader，能证明画面和逻辑，不能证明真机性能。

## 改什么跑什么

| 改动 | 至少跑 |
|---|---|
| 钱包、商店价格、奖励、罚款（`lib/economy.ts`、`web/src/game/commerce.ts`、`catalog.ts`） | `npm run test:unit`；改结算规则再跑 `npm run test:economy-server` |
| 任务（`web/src/game/missions.ts`、`web/src/missions/*.json`） | `npm run test:unit`、`npm run test:missions` |
| 交通执勤、违章（`web/src/traffic-duty/`、`web/src/traffic/violations.ts` 的违章抽取） | `npm run test:unit`；改交通行为再跑 `npm run verify:traffic` |
| 存档字段 | `npm run test:save` |
| 角色、载具手感、物理 | 对应 `verify:walk` / `verify:ride` / `verify:drive` |
| 画面、UI、地标 | 截图（宽 ≤ 1024 px，最多 3 张），桌面和手机各一 |
| 地基审计（`scripts/audit-connectivity.mjs`、`scripts/audit-connectivity/`、`pipeline/audit_buildings.py`、建筑落座 `pipeline/building_seat.py`） | `npm run test:foundation`；CI `foundation / test` 只在改动 `pipeline/`、审计脚本、`pyproject.toml`、`uv.lock`、`package.json` 或工作流文件本身时运行。改审计口径再按 [全城衔接审计](audit-connectivity.md) 在全城包上跑基线对比 |
| 新物体、特效、加载 | 本地 `npm run perf:route` 对比；合并后看次日 10:00 的 `route-perf` 报告 |

## 纯逻辑单测

`npm run test:unit`（`scripts/unit.mjs`）用 `node --test` 加载下表文件，同时统计覆盖率：

| 块 | 被测代码 | 单测 |
|---|---|---|
| 经济 | `lib/economy.ts`（服务端结算规则）、`web/src/game/commerce.ts`（钱包：收入、罚款、购买、升级、服务、余额上下限、幂等） | `scripts/test-economy.mjs`、`scripts/test-economy-authority.mjs`（目录核价、退款、成就分批、上限对齐）、`scripts/test-wallet.mjs`、`scripts/test-missions-economy.ts` |
| 任务 | `web/src/game/missions.ts`（`MissionRunnerEngine`：接单、计时、洒汤、超时、完成、失败、放弃） | `scripts/test-mission-runner.mjs`、`scripts/test-missions-economy.ts` |
| 违章判定 | `web/src/traffic-duty/types.ts`、`arbiter.ts`、`fine-terminal/engine.ts`、`handover/ledger.ts`（违章解析、数罪并罚、可开单判定、[F] 优先级、执勤区、重复开单），以及 `web/src/traffic/violations.ts` 的 `pickTwoWheelProfile` 在固定种子下可复现 | `scripts/test-duty-violations.mjs`、`web/src/traffic-duty/fine-terminal/fine-terminal.test.mjs` |
| 下穿路净空（附加单测） | `web/src/street-worker.ts` 覆顶下穿轨段切分与路堤裁剪、`pipeline/data/landmarks/guilin_station.json` 净空元数据（无世界包时跳过真瓦片子项；本地含世界包可另跑 `npm run test:underpass`） | `scripts/test-guilin-station-underpass.mjs` |
| 地图玩法 | `web/src/play/gameplay-map-pins.ts`（全城玩法唯一点位登记表与定制 24×24 SVG 图标守卫、固定玩法必须上大地图、坐标零漂移、屏幕空间聚散与同点防遮挡、搜索与距离格式化） | `web/src/play/gameplay-map-pins.test.mjs` |
| 服饰街拍 | `web/src/boutique/snap/rules.ts`、`game.ts`（街拍局出题保证有解、同种子可复现、评级与加时、酬劳上限与 `REWARD_RULES` 对齐、四类 bot 收入排序与一组时长、停表与读秒），见 [漓尚服饰](boutique.md) | `web/src/boutique/snap/snap.test.mjs` |
| 全城分店（附加单测） | `web/src/game/shop-branches.ts`（每品牌 7 家、同类间距、安静区、店门朝向、提车位与试驾点、铺面落点与进店触发点），见 [商铺与全城分店](shops.md) | `web/src/game/shop-branches.test.mjs` |
| 行走与车辆支撑（附加单测） | `web/src/walk/support.ts` 的取层竞争（人行道斜裙、立交、隧道、公交桥面、射线预算、桥头车行道高于桥模型踏步、水面按胜出层豁免），以及 `walk/ride.ts`、`walk/car.ts` 的上下车落点探针 | `web/src/walk/traffic-support.test.mjs`、`web/src/walk/mount-support.test.mjs`、`web/src/walk/collision-align.test.mjs` |
| 上下车动画（附加单测） | `web/src/walk/mount-seq.ts`（下车速度门槛 0.3 m/s、汽车上下车阶段顺序、车门开度连续、两轮时长与 `vehicles.json` 一致、下车输入锁按固定步计数），见 [上下车动画](mount-anim.md) | `web/src/walk/mount-seq.test.mjs` |
| 路边停车格（附加单测） | `web/src/walk/parking-cells.ts`（下车开门期间车身留单画网格、播完换回批次记录且碰撞实体不增不漏；中途重新上车、交给共乘时撤干净；溜车挪位后原地不留实体），见 [上下车动画](mount-anim.md) | `web/src/walk/parking-cells.test.mjs` |
| 公交站桂花装饰（附加单测，IDOK-1212） | `web/src/traffic/bus-stop-osmanthus.ts` 纯数据/算法层（固定站命中、档位与多 seed 统计、确定性掷骰与 URL 覆盖、紧凑候车亭尺寸/碰撞体/让车净空、路缘切槽与护栏避让），不依赖 three.js / 世界包 | `scripts/test-bus-stop-osmanthus.mjs`（另可单跑 `npm run test:bus-stop-osmanthus`） |
| 公交车身位姿（附加单测） | `web/src/bus/polyline.ts` 的 `samplePose`（自行车模型：后轴沿线路、车头外摆、朝向连续、直路即线路） | `web/src/bus/axle-pose.test.mjs` |
| 街边店招图集（附加单测） | `web/src/city-upgrade/fascia-atlas.ts`、`props.ts`（桌面和移动端选图、成对切换、忽略过期请求、限次重试与取消、跨分片网格和 UV 复用） | `web/src/city-upgrade/fascia-atlas.test.mjs` |
| 服务端行人（附加单测） | `lib/traffic-core/sidewalks.mjs`、`city-peds.mjs`（人行道网连通且不压车行道、自由走动、停留掉头过街、回收）与 `wire.mjs` 行人航位推算，见 [行人与非机动车核心](traffic-pedestrians.md#服务端行人) | `scripts/test-city-peds.mjs` |

门槛（任一不满足则失败）：所有测试通过；每块行覆盖率 ≥ 80 %；整套耗时 < 30 s。输出末尾按块列出覆盖率。

写单测的约定：

- 只放不需要浏览器、世界包、数据库和私有模块（见 `PRIVATE_MODULES.md`）的测试；公开仓库单独 clone 就要能跑。
- 存档用内存 `localStorage`，每个用例前 `setSaveStorageForTest` + `resetSaveForTesting(余额)`。
- 随机用带种子的函数（测试里用 mulberry32），断言具体值，不断言"大概"。
- 不改规则和数值来迁就测试；测出规则本身的问题另开单。
- 新单测文件加进 `scripts/unit.mjs` 的 `UNIT_TESTS`；新的纯逻辑模块要算进覆盖率就加进 `BLOCKS`。

渲染和逻辑分开放：任务路标的画面在 `web/src/game/mission-beacon.ts`，状态机 `missions.ts` 不引用 three.js。

当前没有玩家通缉等级玩法（`setWanted` 未被调用），所以没有"通缉升降、甩掉、被拦下"的单测；做这个玩法时，判定写成纯函数并加进违章判定块。

## 代码风格与 lint

格式化和 lint 用 [Biome](https://biomejs.dev/)（配置 `biome.json`：2 空格、单引号、不加分号、行宽 120）。仓库没有做过全仓格式化，为了不和在途 PR 冲突，**只拦新问题**：

| 检查 | 规则 | 不过时 |
|---|---|---|
| 格式 | 新文件、或 base 里本来已格式化的文件，改完必须仍符合格式；旧的未格式化文件只提示 | `npm run format -- <文件>` |
| lint | 每个改动文件按规则计的 Biome 诊断数不比 base 多 | 修掉新增的问题 |
| 大文件（AGENTS.md 规则 6） | 超过 1500 行的文件行数不能变多 | 先按"系统 + 它拥有的状态"拆；确需例外给 PR 加标签 `large-file-ok` 并写原因 |

```sh
npm run lint                      # 对比 origin/main，检查已提交和未提交的改动文件
node scripts/check-style.mjs --base <ref> [文件...]   # 指定 base 或文件
```

Windows 路径使用 `fileURLToPath` 解析，支持带空格的仓库目录。检查器通过 Node 启动 Biome 的包入口，并统一诊断路径分隔符，确保 Windows 与 CI 比较同一批文件。

CI：每个 PR 跑 `style / changed-files`（`.github/workflows/style.yml`）。被拆分或整体改写的旧文件，拆完顺手 `npm run format -- <文件>`。

## 验收

```sh
npm run test:unit
```

通过标准：退出码 0，每块行覆盖率均 ≥ 80 %，耗时 < 30 s（2026-12-10：经济 86.6 %、任务 97.8 %、违章判定 94.4 %、地图玩法 99.6 %、落点铺装 98.1 %、服饰街拍 97.5 %，约 11 s）。
