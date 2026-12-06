# 寻宝挖铲 V2-DIG（IDOK-644，12-06）

目标：NPC 挖 / 甩时两手都握在铲杆上（近景骨架、中景烘焙、移动档都成立）；本机挖时俯身下蹲，下一帧复原。0 新 DC / 三角 / 材质，每帧 0 分配。

## 接线

- 帧序：`mods.step → … → crowd.step → mods.postCrowd?.(dt, t, night) → stepAudio`（`core/park.ts` 只加这一行）。`crowd.step` 每帧重写 GLOL 骨骼（mixer）和烘焙格的 aGait 四分量，所以在 `mods.step` 里摆手会被冲掉，只能放在它后面。
- `mods/host.ts` 只加 `postCrowd` 转发：没有插件实现时什么都不调，行为与改前一致（单测 `host-postcrowd.test.mjs`）。
- 人群姿态桥（`life/crowd.ts` +61、`glol-people.ts` +7）：ModCtx 只给 `agents`，拿不到人群实例；按 agents 数组登记 WeakMap，`crowdPoseOf(ctx.agents)` 取。`rigOf(id)` = 本帧占真身槽的 GLOL 实例；`nearOf(id)` = 本帧烘焙 / 方块近模的那一格（`nearStamp !== frame` 返回 null，防用上一帧的格子）。只读本帧画法、只改本帧已写好的那一格 aGait，不改人流 / 名额 / 画法。中景 `mid` 低模没有肢体，不锚。
- 借骨记账 `createBoneLease` 放在 `arm-ik.ts`：`player.ts` 依赖 DOM / addons，Node 单测引不进来。postCrowd 里借（记原 position / quaternion），寻宝 `step()` 第一行 + `reset()` 还；crowd 下一帧本来也全量重写，双保险。

## 做法

- 本机（`player.ts` 只加 `poseTorso` 及还原）：`digBend` 按铲子姿态出俯身 0.1–0.5 rad、下蹲 0.02–0.12 m、甩沙右扭 ≤ 0.22 rad；骨盆下移、两腿 IK 保脚不动；再两骨 IK 让右手握横把、左手握杆中段。方块小人没腿链，只俯不蹲。
- 近景 NPC（GLOL 骨架）：同一套 `applyDigBody + gripShovelWithBody`，朝向取铲子槽世界矩阵。
- 烘焙 / 移动档 NPC：shader 只有 aGait 四分量（步相、摆幅、左臂前抬、侧抬），没有骨架。右臂用 `gait.x = π/2, gait.y = swing`（0–0.5，10 档取右掌离杆最近，腿跟着成弓步）伸向铲杆，单测假模型铲子平移量 0.35 → 0.14 m；左臂 z / w 抬到杆上（横把端点总要测，深挖时不一帧掉下）；铲子再平移贴右掌。从人群本帧值按权重混合、swing 夹到 ≥ 0，坐着（`gait.y < −0.5`）不碰。
- 铲子：`view.regrip` 从挖铲前的基矩阵重算握点，有改动才 `batch.flush()`（只传缓冲，0 DC）。

## 取舍

- 不做「真身槽优先给挖铲的人」：要改 glol 分配（越界），烘焙档已能握住。
- 甩沙仍从挖铲前的铲尖扬出（扬沙在 `step` 里生成，早于 regrip），偏差 ≤ 手到铲的平移量，肉眼看不出。
- 探针 `rush()` 把 NPC 规则位置直接放到沙堆、画面里的人还在走过去（宿主目标点最多领先 6 m），那几帧铲子平移量探针会到 3–10 m：人已画成近模时铲子跟着手走（拔出时按 s 从小长出来，不瞬移），不设平移上限（设了反而铲子离手）；人还画成中景低模时（`nearOf` 为 null）铲子照旧立在沙堆上，和改前一样（移动档截图 npc1 / npc2 就是这种）。正常对局 NPC 走到沙堆才开挖，不出现。
- 方块小人一节直棍，近处够得着时掌心穿过握点，按超出臂长算差。

## 预算 / 验收

- 双档 29 机位（终版 282b4f3c 构建）：桌面峰值 88 DC / 276,953△，移动 52 / 140,705△（feat 现峰值 88 / 276.9k、52 / 141.0k；同一构建两轮桌面 275,659–276,953，波动来自人群走位）。没有新几何 / 材质，桌面增量 0△；console 0 错。
- 挖铲同机位 9 张：改后桌面 49–65 DC / 179.7–216.7k，移动 35–47 / 101.5–116.7k；改前桌面 50–66 / 179.8–217.5k，移动 35–47 / 101.8–116.7k，持平（±2 DC 随人群）。探针：本机 pitch ≤ 0.5、crouch ≤ 0.12、右手离杆 ≤ 0.001 m；近景真身右手 0、左手 ≤ 0.09 m；烘焙档 swing 0.5、稳定挖时左手离杆 0.02–0.2 m。
- Carbon 快审：r1「需修后合入」4 条（poseArms 每帧数组字面量、左手横把端点漏测 → 已修；dispose 漏还原、sp.pose 共享 → 误报，dispose 先走 reset 还骨、shovelDig 每次返回新对象），r2「可合入」。原文 `/Users/pan-work/z-rubbish/mld-v2-dig/carbon-{1,2}.txt`。
- 截图（`/Users/pan-work/z-rubbish/mld-v2-dig/shots/`）：`npc-dig4-{desktop,mobile}.jpg`、`mid11m-{desktop,mobile}.jpg`、`me-bend4-{desktop,mobile}.jpg`。

## 审美自判

- 本机：改前站得笔直、铲子像拎在旁边；改后铲进去时腰弯下来、膝盖跟着屈，甩沙往右扭，两手都在杆上，节奏跟铲子一致，不僵。
- NPC 近景：两手握杆，铲进去整个人压下去，像在干活。
- 烘焙 / 移动档：改前人站直、手垂着，铲子在身前半米自己晃；改后前脚弓步、右臂前伸握杆、左手搭上杆，铲尖扎进沙堆，读得出是在挖。弓步摆幅 0.5 rad 偏大（腿和右臂共用一个摆角，拆不开），远看像跨步挖土，可接受；近处细看左手偶尔离杆 0.1–0.2 m（着色器左臂只有两个角）。
