# 笑满天（IDOK-644）移交总卡

> 2026-12-07 写。老板宣布项目 V1 全部结束，整体移交给新 agent。
> **本文是唯一入口。** 工作树根目录的 `HANDOFF-MERRYLAND.md`（12-04/05）和 `CAGE-TASK.md`（12-03）都已过时，以本文为准。
> 全部 68 份项目文档 + 4 本仓库外调度账本的逐份摘要见同目录 [DOC-INDEX.md](DOC-INDEX.md)。

## 0. 三十秒读懂

- **是什么**：「网上桂林（桂林OL）」浏览器 3D 游戏里的子场景「兴安笑满天」主题乐园。玩家在主城站台坐每天 16:00 的旅游专线大巴进园；园内第三人称步行，排队乘坐 23 个项目，玩 7 个额外项目和 13 个互动小游戏，按 Esc 返程回桂林。
- **现状**：分支 `feat/idok-644-merryland` @ `aef52729`，已推 origin。没进 `main`，也没开 PR。12-07 00:30 总验全过，V2 检查点完成度 85%（14.5 / 17）。
- **规模**：约 12.2 万行 TS，182 个单测文件。相对 `main` 有 512 个提交，其中 349 个非合并提交改了 `web/src/merryland/`。
- **最先要处理的**：§5.1 老板 12-07 真机反馈的 4 条。最严重的是 NPC 常常不像人、只剩「骨架」，根因是渲染路线本身选错了，不是参数问题。

## 1. 位置

| 用途 | 路径 / 值 |
|---|---|
| 干活的工作树 | `/Users/pan-work/guilinol/.claude/worktrees/idok-644-merryland`，分支 `feat/idok-644-merryland` |
| 主仓 | `/Users/pan-work/guilinol`（**别在这里改**，那里是别的分支） |
| 代码根 | `web/src/merryland/`（入口 `entry.ts` / `runtime.ts`，园区 `park/index.ts` 懒加载） |
| 本机预览 | http://127.0.0.1:4180/?merryland=park&verify （`dist/` 静态服务，当前挂 `aef52729`，核 `/version.json`） |
| 构建 / 截图 / 验收工具 | `/Users/pan-work/z-rubbish/mld-tools/`、`/Users/pan-work/z-rubbish/mld-orch/`（**仓库外临时区**，见 §2） |
| 收尾拼图与遗留原件 | `/Users/pan-work/z-rubbish/mld-orch/v2-final/`（`collage-{desktop,mobile}.jpg`、`leftover.md`） |
| 私有模块源 | `/Users/pan-work/guilinol-ops-py-fix/private/`（构建时临时叠入，绝不提交） |

## 2. 跑起来 / 验证

```sh
cd /Users/pan-work/guilinol/.claude/worktrees/idok-644-merryland

# 单测（只看汇总行）与类型检查
zsh /Users/pan-work/z-rubbish/mld-tools/mld.sh test .
npx tsc -p web --noEmit            # 缺私有模块会报 TS2307；先 mld.sh prep . 补齐（补的文件都被 git 忽略）
node --test web/src/merryland/park/plan/plan.test.mjs

# 预览构建（输出到 z-rubbish/mld-dist/<名>，起 4250 端口服务）
zsh /Users/pan-work/z-rubbish/mld-tools/mld.sh build . <名>
#   → http://127.0.0.1:4250/<名>/?merryland=park&verify

# 正式构建 + 4180（本机老板预览口）
zsh -o nullglob /Users/pan-work/z-rubbish/merryland-build-20261204/build.sh   # 叠私有模块 → npm run build → 删回
zsh /Users/pan-work/z-rubbish/mld-orch/rebuild-4180.sh

# 全套总验（tsc / 单测 / plan / 构建 / 29 机位双档扫描 / PERF_PLAN），先抢重活锁
/usr/bin/lockf /Users/pan-work/z-rubbish/mld-orch/heavy.lock zsh /Users/pan-work/z-rubbish/mld-orch/verify-feat.sh <输出文件>
```

- 截图一律无头：`ego-browser` 脚本模板在 `/Users/pan-work/z-rubbish/mld-tools/shot-template.mjs`，用 `mld.sh shot <脚本>` 排队跑，全机最多 3 个。页内 API 有 `window.viewer.merryland.getState()`、`teleportInPark(x,z,yaw)`、`getMetrics()`（`drawCalls` / `triangles` / `crowd.{baked,clear,cut,midMin}`）。
- 预览必须带 `&verify`，否则会停在封面和登录页。进园前如果停在主城，按一次 `V`。夜景加 `&time=21`。`&mldTier=mobile` 切移动档。`&mldBake=off` 让园区停在「烘焙未就绪」态。
- 操作：`WASD` 走 · `Shift` 跑 · 拖动转头 · 双击锁定视角 · `F` 互动 · `M` 地图 · `Esc` 返程；乘坐中 `C` 换视角、`R` 回正。
- 12-07 总验基线（`aef52729`）：tsc 0；单测 1274/0；plan 6/0；build OK；29 机位双档 errs 全空。桌面峰值 275,245△（s9）/ 88 DC（s2），移动峰值 143,493△（s14）/ 51 DC。PERF_PLAN 通过（hot_ms 20.81 / 20.61 / 19.90）。
- `z-rubbish` 是临时区，随时可能被清理。如果脚本没了：`mld.sh` 做的事就是「补私有模块与 `rt/`、软链 `public/world`、`public/basis`、`node_modules` → `tsc -p web` → `vite build web`」，照着重写即可。

## 3. 红线与已拍板规则（不能推翻）

- **范围**：只改 `web/src/merryland/*`，不碰主城、`pipeline/`、部署配置。真多人联机要改主城 `main.ts` / `net.ts`（园内 `anyIndoor` 会停 `net.tick`），这越过了范围红线，必须先问老板。
- **预算**（`contract.ts` 中的 `MLD_BUDGET`，按档位）：任意机位桌面 ≤ 95 DC / 280k△，移动 ≤ 60 DC / 160k△；纹理 ≤ 28 MB；不上全屏后处理。每批合并前都要跑 29 机位双档扫描核峰值。
- **坐标**：按 `SCALE-PLAN.md` 压缩到约 1:2.5（外廓 383×364 m），**不是** 1:1。老板 11-30 定的口径是「要像，不要比例，可以夸张」。改坐标要同步改 `contract.ts` 和测试。
- **文案**：招牌文字 100% 用原型原文，不自造新文案。V2-C 定的是珐琅灯牌，招牌字用冬青黑 Hiragino Sans GB 700。UI 图标只用 `brand/icons.ts`，不复用主城的 `--ui-*` 变量。
- **动线**：只走园路、5 座实桥和古画舫，禁止瞬移；第三人称步行，乘坐可切第一人称和自由视角。每个项目都是完整动线：牌坊 → 排队迷宫 → 上客闸 → 上座 → 乘坐 → 离座 → 出口通道 → 单向闸。围合要防插队，离开项目时不能直接出现在楼底。
- **人物**：园内所有人必须是桂林OL人物，不能出现积木人或方块人（`life/no-blocky.test.mjs` 全园扫描把关）。贴脸帧（镜头 1–3 m 内）出现尖刺或碎面就算不过，不能拿「和同档游客一致」放行。
- **地形**：唯一高程源是 `park/relief.ts` 的 `reliefHeight`；园路坡度 ≤ 1:12；台阶旁必须配坡道。
- **Git**：报出去的提交号不许 rebase 或 amend，拿最新 feat 一律用 `git merge refs/heads/feat/idok-644-merryland`。不推 `main`、不开 PR、不上线（包括主站真实票券对接），这些都等老板。4180 只能挂已推送的 feat：先推送、`ls-remote` 核对，再重建。
- **审美**：老板禁止「AI 味」：不要紫蓝霓虹、玻璃拟态、通用胶囊按钮、emoji 当图标。按钮要按匾、印、签特制，小图标取桂林物件。牌局、互动小游戏可以用夸张的漫画风。

## 4. 代码地图（`web/src/merryland/`）

| 目录 / 文件 | 管什么 |
|---|---|
| `entry.ts` `runtime.ts` `bus.ts` `station.ts` `schedule.ts` `transit.ts` | 主城侧：16:00 专线、站台、上车懒加载园区、离园释放 |
| `boarding.ts` `park/transit.ts` `city-figure.ts` | 公交过场（12-10 重做）：**上车**两处（主城站台、园区返程站）共用 `boarding.ts` 编排——玩家本人（桂林OL人物，主城侧由 `city-figure.ts` 在站台 60 m 内预载同款形象）挂到车身上，走上三级踏步 → 过道 → 门侧第 2 排靠窗坐下（`sit` 片段），机位先车门侧前方、再切司机位旁回望过道，关门起步后盖票根幕；车厢尺寸常量 `bus.ts` 的 `BUS_CABIN`。**下车**不演第三人称：揭幕即站在车门里第一人称开门、走下踏步落地，再越肩拉回跟拍（`ALIGHT`）。过场期间园区 HUD 隐藏（`HudView.cut`），主城残留的钱包角标、「载入街区」小签随 `body[data-merryland-cut]` 一并淡出（`runtime.ts` 的 `markCut`）。没借到人物时退回旧空镜 |
| `contract.ts` `types.ts` `kit.ts` `collision.ts` | 坐标契约、`MLD_BUDGET`、共享类型；`kit.ts` 共用材质工具（含镜头让镜 `withCamClear` / `mldClearCut`）；`collision.ts` 碰撞与片区判定 |
| `park/survey.ts` | 园区实测底座（OSM 闭合多边形，纯数据），`SCALE-PLAN` 压缩前的原始坐标 |
| `ui.ts` `merryland-ui.css` `brand/` `led.ts` | HUD、珐琅灯牌、图标、F 提示条 |
| `park/core/` | `park.ts` 园区装配、`budget.ts` 让位分级、`streamer.ts` 分簇流式、`ledger.ts` 资源账本、`content-share.ts` 内容占比 |
| `park/lands/` | 六大片区（中国城、欧洲、南太平洋、海盗村、梦幻世界、曼陀罗 / 西部）立面、地标、片区内项目注册 |
| `park/rides/<片区>.<项目>/` | 23 个乘坐项目，每个一个目录 + `PLAN.md` |
| `park/extras/` | 7 个额外项目：碰碰车、抓娃娃、彩蛋、打靶、剧场、寻宝、水枪 |
| `park/play/` | 乘坐动线状态机 `ride-flow.ts`、会话、印章、拍照，`games/` 下 13 个互动小游戏（舞龙、猜灯谜、抢绣球、套圈、跟彩车、放河灯、打竹鼠、合影、木头人、躲避球、斗陀螺等）；桌的公共接口在 `games/table.ts`，合影一桌整体在 `games/photo/table.ts`（快门签 `cue.ts`、音效 `audio.ts`），躲避球一桌在 `games/dodge/table.ts`，玩法见 `V1-PLAY.md` P13 |
| `photo/` | 拍票根（12-09 横版重构）：`shoot.ts` 离屏分块超清出片（2.25× → 照片 2952×1791、票根 4050×2250，失败逐档降）、`hold.ts` 快门帧满血（人群名额临时拉满）、`portrait.ts` 人像机位（快门时人转身挥手、平视长焦、人在左三分线；手里气球 / 佩戴宠物 / 彩绸随身转、挡脸就镜像到身后）、`lens.ts` 景深（同机位低分辨率深度图 → 弥散分档模糊）、`grade.ts` 胶片调色（曲线 / 分离色调 / 暗角 / 颗粒 / 高光暖晕）、`viewer.ts` 票根相册（保存 / 分享 / 翻页 / 关闭，按键 ≥ 44 px）、`ticket-book.ts` 按玩家票根簿（`mld.postcards.v1`，防刷 1.5 s、每人 40 张）、`ticket-api.ts` 通用「记一张票根」：玩法调 `requestTicket({ source, title?, line?, stamp?, open?, delayMs?, frame?, onDone? })`（window 事件 `mld:ticket`；`frame: { eye, at, fovDeg }` 是玩法指定的固定机位，如合影打卡从木箱相机拍整排，走 `portrait.ts` 的 `frameFixed`，人转身面向镜头挥手），旧 `mld:wish-snap` 照旧等同 `source: 'balloon'`；版式在 `park/play/ticket-postcard.ts` |
| `park/flow-session.ts` `ride-session.ts` | 玩家侧入队 / 离队 / 上座（flow 项目走前者）。12-10 晚起 flow 项目是**F 排队**：排队区里 / 牌坊 3.5 m 内按 F 准备，之后脚本跟着前一个人走（`queueWalk` rider + sim `capLeft`），排队中 F 离队；放行起锁定（自动过闸、自动上座，F 不能取消），落地 F 离座、插进离场单列走出出口闸（`life/platform.ts` `createExitFile`，NPC / 玩家 / 联机真人按离出口剩余米数排一列，前后 0.6 / 0.8 m）；`demand.npcBatch` 每班坐满；人数档 12-10 晚 +20%（`life/sim.ts` `CROWD_TIER` 桌面 480 / 移动 240、`FOLLOW.want` 84 / 43，画人上限 `crowd.ts` `LIFE_DRAW` 不变）；同步事件 `onSync` / `shared()`；sim 侧 `flowPlayerFree` / `flowPlayerDrop` / `flowPlayerPassed` / `setQueuePeers`，Rider 侧 `free` / `follow` / `setPace` / `headLeft` / `gateHold`；联机真人 `play/peers.ts`（`park.flow.peers.set`，实体只挡不推 + 队里按弧长虚位），NPC 接触信号 `onCrowd` / `park.flow.listen`（`cut` 插队越过、`shove` 挤开）。详见 `ARCHITECTURE.md` D10「F 排队」，单测 `park/play/station-join.test.mjs`、`park/life/free-queue.test.mjs`、`park/life/exit-file.test.mjs` |
| `park/life/` | **人群**：`sim.ts` 纯逻辑仿真（游客、排队、放行、同班分组，2.9k 行）；`platform.ts` 站台（座位撒开、上座点错开、离场单列）；`crowd.ts` 人群渲染（1.9k 行）；`looks.ts` 游客外观表（肤色 8 档加权、69 套季节搭配库、轮廓愿望、胖瘦个体差；年龄 / 性别 / 身高哈希被 `extras/talk/pick.ts` 复刻，勿改）；`glol-merge.ts` 模板池（桌面 16 / 移动 10 套，按季节穿主城衣橱）；`glol-people.ts` 主城角色桥接；`glol-bake.ts` 角色烘焙减面；`seated.ts` 乘客坐姿；`festive.ts` 节庆小贩 |
| `park/dress/` | 排队迷宫、围合、整园围墙、路边陈设 |
| `park/relief.ts` `terrain.ts` `bridges.ts` `water*.ts` `shore-*.ts` | 地形起伏、桥、水面、驳岸 |
| `park/player.ts` `cam-clear.ts` `ride-camera.ts` `cam-floor.ts` | 玩家、镜头避墙、乘坐镜头 |
| `park/style/` `park/kits/` `park/atlas*` | 色板、夜景灯光、立面构件、招牌图集 |
| `park/mods/` | 乘坐内操控（`steer.ts` WASD 输入轴，P05/06/07 用） |

## 5. 遗留与未完成总表

### 5.1 老板 12-07 真机反馈 4 条（最新、最高优先，只查了根因，**没有开始修**）

截图里排队机位约 13 人，玩家身边有一个被网点渐隐的「幽灵」NPC。

**① 最严重：NPC 常常不出人物模型，只剩「骨架」。老板判断是底子错了，所以一直修不通。判断成立。**

- **主城的做法**（`web/src/traffic/crowd.ts:205` 起）：视距内的路人全部是真带骨骼角色（`SkinnedMesh` 克隆 + `AnimationMixer`，播真的走路和待机动作）。桌面最多 28 个，140 m 内；移动 12 个，80 m 内。外形从 20 / 10 个随机模板里取（`randomPasserby`，12 类穿搭，`LOOK_WEIGHTS` 在第 39 行）。
- **园区的做法**（`park/life/glol-bake.ts` 文件头、`glol-people.ts:52-80`、`crowd.ts`）：
  1. 主城角色只用来「拍快照」：取待机姿势，在 CPU 上求一次蒙皮顶点，烘成静态几何。
  2. 用 QEM 减面到桌面 440△、移动 210△（贴镜头 8 人 1100△）。
  3. 走路靠 shader 按「肢码」把整条胳膊、整条腿绕肩和髋刚性甩动。没有肘和膝，也没有真的动作片段。
  4. 真带骨骼的人桌面最多 2 个、14 m 内；移动档 0 个。
  5. 离相机 30 m（移动 24 m）外画 28△ 的「方块身 + 八面体头」色块。
  6. 烘焙没就绪时近处干脆不画人。
  7. 挡在相机与玩家之间、或贴镜头 1.2 m 内的人，被 `web/src/merryland/kit.ts:168` 的 `withCamClear` / `mldClearCut` 逐片元网点渐隐。截图里的「幽灵」就是这个。
- **结论**：减面后的四肢塌成细条、刚性甩动、远处八面体头、网点渐隐，这四样叠在一起，就是老板看到的「骨架」。之前的修法（`c528bbb6` 聚类改 QEM、BLOCKFIX 四轮、近景 1100△ 名额、借位）都是在这条路线上调参，治不了根。
- **建议方向**（未实施）：
  - 推荐做法：改成「GPU 实例化蒙皮」。每个外形模板保留主城角色的蒙皮网格（单材质，顶点色沿用 `glol-bake.ts` 已有的衣服着色规则），把走路、待机、坐姿等片段的骨骼矩阵烘进一张 DataTexture。按模板用 `InstancedMesh` 绘制，每个实例带「片段 + 相位 + 速度」属性。这样每个模板只占 1 个 DC，动作是真骨骼动画。
  - 远景可以保留现在的烘焙体，但必须是同一模板的减面版，而且减面时保留蒙皮权重。
  - 退一步的做法：照主城那样，把近处的人直接换成真 `SkinnedMesh`，先把每个角色的子网格合成单材质、降到每人 1 DC。
  - 两种做法都要先实测主城角色的面数（代码注释记的是「每个带骨骼 NPC ≈ 7 DC / 1.3 万△」）。现行预算 95 DC / 280k△ 如果装不下，要拿实测数找老板定，不要再靠降面数硬塞。
  - **不要在 QEM 减面和甩肢 shader 上继续调参。**

**② 排队时后面的 NPC 直接穿过玩家，要真正的队伍、跟着人流走。**（代码核实，未逐帧实机复现；12-10 晚 F 排队：玩家按 sim `capLeft` 停在前人 0.8 m 后、身后的人停在玩家 0.8 m 后，见 `ARCHITECTURE.md` D10）

- 12-10 补（老板木马截图「外来行人插入队伍又出去」）：NPC 园路接入点按上客闸找、到点直线走去牌坊斜穿迷宫，已改为牌坊外点接入（`life/join-road.ts`，`no-cut-queue.test.mjs` 锁住），见 `ARCHITECTURE.md` D10「NPC 入队走法」。

- 根因 a：队里每个人（`play/ride-flow.ts` 的 Rider）只朝自己的队位目标走（`walkStep` 第 680 行、`slotS` 第 664 行），没有「不许走进前一个人身后」的约束。NPC 步速 1.1–1.65 m/s（`life/sim.ts:1362`），玩家 1.65 m/s（`FLOW_WALK_MPS`，第 88 行）。队伍一往前挪，后面走得快的人就会叠到前面的人身上。
- 根因 b：`sim.ts:2497` 的 `playerSlot()` 在队伍超过 `rounds` 批时，把玩家**插到第 rounds 批末尾**。结果是玩家从牌坊一路穿过一串 NPC 走到插队位，后面的 NPC 再整体后退一位，从玩家视角看就是「人从我身上穿过去」。
- 根因 c：`slotS` 把超出迷宫长度的队位全部夹到牌坊口，排满时多人叠在同一点。调度台以前记过「sim.ts 排队同点叠人」，当时列为禁改，没结案。
- 修法草案：
  1. Rider 增加队内弧长 `qArc` 和 `cap(arcMax)`。
  2. `sim.ts` 每帧按队序从前往后传递「前一人 qArc − 0.4 m」作为后一人的前进上限。玩家的 qArc 由 `flow-session.ts` 上报，玩家自己也受前一人约束。
  3. 去掉 `playerSlot` 的插队逻辑。
  4. 后退时保持面朝队首、小碎步，不要原地转 180°。

**③ 只要在队伍里就能按 F；前面空着时，自己跑到队尾那个人身后按 F 就地排队。**（12-10 老板两次改口：先改成走进排队区自动入队；当晚又改回按 F 准备 + 自动跟随 + 放行后锁定，已落地）

- 现状：`flow-session.ts:155` 只在离迷宫中心线 0.9 m 内、或靠近牌坊时才判定可入队。`ride-flow.ts:863` 就地上轨的阈值也是 0.9 m。入队位永远是队尾，或者是上面的插队位，没有「按站的位置插入」。站在迷宫里但偏离中心线时，会被从牌坊开始牵着走完整条空迷宫。
- 修法：判定改成「在该项目排队车道或围合内」。入队位 = 物理上排在他前面的人数。迷宫里就地上轨，跟住前一个人走。

**④ NPC 服装要合理、多样（主城衣服裤子很多）。**

- 根因：全园只有桌面 6 套、移动 4 套外形（`glol-people.ts:57/72`，固定种子 `PASSERBY_SEED`，年龄序列 `PARK_AGES` 在第 93 行）。烘焙时衣服颜色写成固定顶点色（`TINT_FIXED`，「同捏脸同穿搭」），所以同一模板的人穿得一模一样。`crowd.ts:282` 的按人换色表只作用在远处色块人身上。
- 修法：模板池按主城 `LOOK_WEIGHTS`（12 类穿搭）和年龄档扩到十几到二十个；烘焙时保留衣、裤分区码（`TINT_SHIRT` / `TINT_PANTS`），让 shader 按人换色，同一模板也能穿出不同颜色。模板数量直接影响 DC，要和第 ① 条一起设计。

建议顺序：先做 ①（同时把 ④ 的模板池设计进去），再做 ②③。②③ 主要改 `sim.ts` / `ride-flow.ts` / `flow-session.ts`，和 ① 的文件不重叠，可以并行。

### 5.2 12-07 总验遗留 23 条（原件 `/Users/pan-work/z-rubbish/mld-orch/v2-final/leftover.md`）

**V2-PLAN 检查点没做完的**
1. 乘客侧倾没做：`life/seated.ts` 的 `seatedMatrix` 没有 roll，过山车压弯、大摆侧摆时人不歪。
2. 乘客画人缺 2 项：月老阁补画后验收帧里没有同行乘客入镜，证据不足先没放出；威尼斯商店没做（全模块共用一个时钟，不接排队流程）。
3. 上下座走线：9 项还是直线插值（旋转、神马、木马、尖叫、惊涛、镭射、冲浪、卡丁车、游湖）。
4. 排队横穿园路：3 项豁免（游湖是公共栈桥；月老阁缺排队桥；惊涛空地 1.6 m < 1.98 m），见 `dress/QUEUE-V2.md`。

**人 / NPC**
5. 正门 6 个摊主没做；现有摊主 120△ 有面片感。
6. 海盗船 NPC 上下座用直线兜底。
7. 秋千满批 48 人时，远座 9–10 个人在停稳窗内走不到。根治要改 `life/crowd.ts` 步频、`life/sim.ts` 批量上限、`lands/china/rides.ts` 闸口方位三者之一。
8. 秋千上座会穿两道围栏，根治要改 `lands/china/rides.ts`（建议 diff 在 `life/RIDENPC-PLAN.md`）。
9. 梦幻城堡起点 / 终点多人站同一点时只画一个（`SEAT_SAME_M` 去重）。

**空车**
10. 大设施（过山车、秋千、轰天雷、尖叫、镭射）瞬移进园后来不及补满乘客。
11. 轰天雷桌面：从闸口走到上座要 42 s，赶上的是下一班。
12. 木马被排队 `slots` 封顶在 27；神马、镭射被 `reachM` 截断；神马实拍 2 人，探针却是 26/32，差异待查；`seatX` 渲染预算会丢掉一部分在座的人。

**乘坐镜头**
13. 海盗船：移动档第一人称船舷占屏；桌面环绕需要单独的 `orbitYaw`（CAMFIX 2B 的方案引入整屏船体，已撤回）。
14. 梦幻城堡环绕 1 / 廊下：门是贴在立面上的 0.1 m 平板，需要在浏览器里按位姿探挡区，没做。
15. 轰天雷移动档上座帧镜头钻进人群；飞翔桌面上客时红座淡出仍占左下约 40%。
16. 过山车：移动档入座 1.8 s 时左缘有白衣半身约占 12%；入座 3 s 近处淡出有网点颗粒；第一人称 3 s 树冠约占 45%。
17. 熊猫：手机 S66 有黄柱约占 27%，塔内环绕 2 左下木板约占 30%（都比修前好）。惊涛邻楼顶还没拿到浏览器同位姿帧。
18. 飞翔 `core/paths.ts` 改动没合，建议 diff 在 `/Users/pan-work/z-rubbish/mld-v2-ridesite/flying-suggest.diff`。
19. 福满云天：桌面第一人称和环绕两帧都是满屏灰白地面，移动第一人称约 70% 是地面。终验拼图实锤，机位 / 相位没查。
20. 梦幻水世界第一人称双档贴脸：前方同行 ≤ 3 m，碎面尖刺约占屏 60%。按贴脸帧规则判不过；做完 5.1 ① 后应该会自然消失。
21. **移动档梦幻旅程入队后一直停在 queue 不发车**（复现 2/2，桌面正常）。怀疑是 `49532a71..aef52729` 之间引入的回退，嫌疑提交为 emptycar 改 `sim.ts`、ridepax 改 `seated` 三表。还没二分。

**未核**
22. 游湖桌面湖心片区匾跳「欧洲区」；11 项乘坐的瞬移没逐项核。
23. 魔术城堡桌面乘坐中 DC 偏高 —— 12-10 V3 三帽藏鸽重做后已解：演出段只画大厅 1 + 演出 4 DC、场外隐藏，无头实测整园演出段桌面 73–82 DC（同机园路步行 91），移动 50–51 DC。V3.1 五个戏法只在飞牌 / 穿环两幕各多 1 DC（大牌 / 铜环）。

### 5.3 等老板拍板

- `aef52729` 什么时候推 `main`、开 PR。
- `play/glol-link.ts` 什么时候对接主站真实账户和票券（抓娃娃 `spendTickets` 也挂在这上面）。属上线范畴，不能代定。
- 真多人同园（要改主城 `net.ts`，越范围红线）。
- 飞翔 `flying-suggest.diff` 合不合。
- 5.1 ① 如果超出现行预算，预算怎么调。
- 主城 `shizijie/crowd/crowd.test.mjs` 4 处、`traffic/duty-traffic.test.mjs` 1 处裸墙钟断言，不在笑满天范围，要不要转给对应项目。
- 调度台在老板外出期间代定的事项（`/Users/pan-work/z-rubbish/mld-orch/desk2-decisions.md`、`pending-boss-1205.md` 第 1–11 条），老板回来后还没逐条确认。

### 5.4 没合进 feat 的分支 / 半成品

| 分支 | 提交 | 内容 | 处理建议 |
|---|---|---|---|
| `origin/mld/r-pirate-storm` | `e74a5fe3`（12-05 15:53） | 惊涛骇浪恢复假人，并按空座分配 | 从没合入。先核对 RIDEPAX / EMPTYCAR 是否已覆盖，没覆盖就补合 |
| `claude/mld-r-pacific-bungee-490f0a`（本地 + origin） | `95cda62a` | 蹦极精做半成品（本机 codex 中断） | 蹦极后来走远端补丁合入，这个分支基本作废，核对后删 |
| `codex/mld-mobile-budget`（`z-rubbish/mld-codex/wt-budget`） | `e9e5e5a9`（12-04） | 移动档减面，改 `core/park.ts` | 后续预算单可能已替代，核 diff 后定 |
| `claude/mld-v2-realqueue` | 等于 `aef52729` | 12-07 叫停的排队修复，零改动 | 空分支，直接删 |

- 本地分支 `worktree-agent-a648ad2215c4dbf8d` 现在指向 `186fd6a3`（IDOK-1155 主城地形审计），已不属于笑满天，别动。
- 其余本机笑满天工作树（`mld-play-07bb56`、`mld-r-mtl-*`、`mld-v2-brand-8fae75`、`mld-v2-p06b`、`z-rubbish/mld-codex/wt-flow`）都是 0 改动、0 领先 feat。按规矩要等合进 `main` 之后再清理。

### 5.5 长尾遗留（各文档自记，细节见 DOC-INDEX.md 各条「遗留」）

- **片区色板 / 图集**（`park/lands/*/TODO-palette-atlas.md`、`TODO-r4.md`、`dress/TODO-r4.md`）：各区硬编码颜色还没并进 `style/palette.ts` 的 `MLD_LAND_PALETTE`；骷髅崖、梦幻等色差待审美拍板。
- **地形**（`TERRAIN-PLAN.md`）：`r1-ringradius.patch` 待定（桌面 ≥ 94 DC 时作为储备再启用）；`dream-grand` 缺颊墙收口；3 处坡脚入水段没立临水矮墙；天然陡壁有插值痕迹；装饰件跨墙脚有半埋或悬空；NPC 上台阶一顿一顿；移动档观景台上台 NPC 为 0。
- **排队 / 围合**（`pending-boss-1205.md`）：过山车围合残留 6 处；HUD 片区名在秋千牌坊一带显示「南太平洋区」（`collision.ts:684` 调 `park/plan.ts` 的 `zoneOfPlan`，取最近片区种子）；2 处地面毛刺（`crowd-feet.test.mjs` 的 `KNOWN_TERRAIN_SPIKES` 白名单，修完要删）。
- **触屏**：竖屏线索单压住摇杆；水枪转头扇区写死；左拇指偶发遮住线索单第 3 行。
- `plan.test` 偶发超时，要改成确定性测试，禁止靠调大超时解决。

## 6. 制作过程

### 6.1 时间线

| 日期 | 阶段 | 做了什么 |
|---|---|---|
| 11-29 | Phase 1 | 独立 3D 园区 + 每日 16:00 旅游专线（`BLUEPRINT.md`）：主城站台、大巴、上车懒加载、离园全部释放 GPU 资源 |
| 11-30 | 比例 | `SCALE-PLAN.md`：老板定「要像不要比例」，坐标压到约 1:2.5；笑满天允许用本机 Opus 额度 |
| 12-03 | R1 / R1b | `ARCHITECTURE.md`：8 条诊断、风格圣经、分阶段路线；比例重构、南太平洋设备补全、夜间关阴影、双档预算回收 |
| 12-04 上午 | R4 / R5 | `R4-AUDIT.md` 审计 → 六区立面、色板汇总、路边带扩到六区、预算让位四级、内容占比 ≥ 0.55、夜灯、集印合影、交互实测 |
| 12-04 | V1 立项 | 老板真机 8 条（骨架渲染、排队真 NPC 和围合、NPC 换桂林OL人物、乘坐自由视角、背后物体消失、多人互动、全动线）→ `V1-PER-RIDE.md`（逐项目清单）、`V1-RIDE-FLOW.md`（动线框架）、`V1-PLAY.md`（互动）。统筹会话 + 3 个子会话（渲染修复 / 项目动线 / 新互动） |
| 12-04 至 12-05 | V1 执行 | 动线框架（`[V1-FRAMEWORK]`）→ 旋转木马样板 → 23 个乘坐项目逐个精做（`[V1-RIDE]` 22、`[V1-FLOW]` 17 个提交）。6 个额外项目、9 个互动、5 个彩蛋、小地图玩法印。部分项目走 Multica 远端单（IDOK-990 至 1002） |
| 12-05 | V2 立项 | `V2-PLAN.md`：A 真人乘客、B 排队不穿园路、C 自有文字图标（老板选珐琅灯牌）、D 整园围墙、E 地形起伏、F 乘坐内互动（WASD 输入轴、P05 至 P17）。B / D 走远端 IDOK-1008 / 1009 |
| 12-06 | V2 大批量 | 197 个 V2 提交：PLAY 45、TERRAIN 34、NPC 13、RIDENPC 11、STYLE 10、CAMFIX 16、BLOCKFIX 7、RIDEPAX 7、RIDESITE 6、KART、QUEUE、ENCL、DIG、QFLOW、NIGHT、EMPTYCAR 等。老板外出，由调度台按「推荐 / 最好方案」代定（记在 `desk2-decisions.md`）。21:50 老板令「3 小时内收尾、能本地预览」 |
| 12-07 00:30 | V2 收尾 | 分 3 批合入，`aef52729` 总验全过，4180 重建，双档全园拼图，遗留 23 条，完成度 85% |
| 12-07 | 移交 | 老板真机又提 4 条（§5.1）。查完根因后宣布 V1 全部结束，不修，整理本交接包 |

### 6.2 工作方式（流水线）

1. **派单**：统筹会话（本工作树）写任务包。模板在 `/Users/pan-work/z-rubbish/mld-orch/brief-*.md`：乘坐类照 `brief-china-swing.md`，额外项目照 `brief-watergun.md`。每单开独立工作树和分支 `claude/mld-v2-<名>`，基于 feat 头。
2. **编制**：
   - 要老板看、拍板、改方向的活，开左侧独立对话。
   - 照说明精做的活和机械活，交子代理。
   - 编码吞吐交 agy：Gemini Neon 写码，Carbon 做快审和硬 bug，Hydrogen 做摘要。
   - 审美判图和架构拍板由本机 Opus 做。
   - Cage 做过整区铺装，后来暂停；Qoder 只用 Qwen4-Max；Multica 远端 agent 有 mac local codex 和 sg claude lite。
   - 本机并发默认 3 路，最多 6 路；内存空闲低于 40% 就停止加派。
3. **收货**：子会话交提交号、单测、截图 → 统筹看拼图判审美 → agy Carbon 快审，判需修就先修、复审后再推 → 用 `git merge` 合进 feat。
4. **总验**：抢 `heavy.lock` 跑 `verify-feat.sh`（tsc / 单测 / plan / 构建 / 29 机位双档扫描 / PERF_PLAN）→ 推 origin feat → `ls-remote` 核对 → `rebuild-4180.sh` → 拼图发老板。每批推送都定一个保底 sha，下一批不过就 `revert -m 1` 回保底。
5. **记账**：滚动队列在 `mld-orch/queue.md`（12-06 起）、`mld-tools/queue.md`（12-04 至 06）；代定决策在 `desk2-decisions.md`；待拍板在 `pending-boss-1205.md`；遗留在 `v2-final/leftover.md`。每单的方案和验收数字回填进对应的 `PLAN.md`。

### 6.3 踩过的坑（教训，接手别再犯）

- **底子选错时，补丁越打越多**：NPC 走「烘焙快照 + 减面 + 甩肢」路线，从 12-04 一直修到 12-07（QEM、BLOCKFIX 四轮、近景名额、借位），老板还是看到骨架。遇到同类问题，先对照主城的成熟做法核路线，再动手。
- 报出去的提交被 rebase 过，feat 里出现两份同样的改动。规矩：只 merge，不改写。
- 4180 挂过 feat 里没有的本地代码，老板看到的预览和分支对不上。规矩：先推送，再重建。
- 并发跑构建、扫描、perf 时测出来的性能数不算数；PERF 的 idle 是开跑前机器的空闲率，不是性能指标，要看 hot_ms 和人群每帧 A/B。新旧对比前，两个 dist 的 `world/` 必须一致。
- 子代理按模型名 `pkill` 误杀过全机的 Carbon。规矩：停 agy 只杀自己的 PID。
- 报进度按队列估出「剩 3%」，实际是 82% 加 11 单。规矩：百分比只用验收清单逐条核的数。
- Multica 的 issue 上任何评论都会重新触发负责 agent。交付或评论后要查 `issue runs` 并取消多出来的任务。f-qoder 推不了代码也传不了附件，别派它。
- 测试里禁止裸墙钟断言，性能统一走 `MLD_PERF=1` 和 `perf-plan.sh`；测试里的循环必须每个分支都有进展，或者有次数上限（曾经卡死过主线程，见 `[V2-TPFIX]`）。
- `npm run build` 在本机缺私有模块会报 21 个 TS2307。必须用叠加脚本构建，补进来的私有文件绝不提交。vite 的 `emptyOutDir` 会清掉 `dist/` 里的子包，脚本已经先备份再还原。

## 7. 文档怎么读

1. 本文。
2. `V2-PLAN.md`（总路线）→ `V1-RIDE-FLOW.md`（动线状态机和上下车时序，改排队前必读）→ `ARCHITECTURE.md`（分层与风格）→ `SCALE-PLAN.md`（坐标）。
3. 改人群前读 `park/life/BLOCKFIX-PLAN.md`、`RIDENPC-PLAN.md`、`QFLOW-PLAN.md`、`ALINE-PLAN.md`。
4. 改哪个项目，就读那个项目目录下的 `PLAN.md`。
5. 其余文档先查 [DOC-INDEX.md](DOC-INDEX.md)，看「状态」和「遗留」再决定要不要读原文。
