# IDOK-644 V2 上下客遗留 NPC 篇（ridenpc）第一段决策记录

## 1 NPC 走线脚高 + 从真座位起身
- 根因：`sim.flowSeat` 不带脚高，crowd 上下客按 `footFloor` 画；loadY 0.4 的台面（飞翔）上 NPC 脚踩地面、身子插进台面。NPC `env.seat` 读不到登记的 SeatFn，起身点是上座点，离真座位 2.0 m，靠 `UNSEAT_SNAP_M` 吸附。
- 修：`FlowSeatInfo.h = max(0, pose.y)`；crowd 上下客画 `footFloor + h`；`readRiderSeat` 兜底同口径，双档同一路径。`flow-session` 给 `SEATED_RIDES` 登记 `npcSeat`（`npcSeatOf` 读 SeatFn，换 NPC 位姿，ride 段不读）。不带 h 时逐位不变。
- `UNSEAT_SNAP_M` 保留：未登记项目和 SeatFn 返回 false 时靠它兜底，`ride-flow-fuzz` 用例也依赖它。登记项目的起身点已经是真座位，不再触发吸附。

## 2 梦幻旅程无玩家时车不发
- 根因：`journeyNpcMoving` 只在玩家这一趟报 true，其余时间报 null，sim 就按 rideS 计时，让 NPC 坐在不开的停站车里"乘坐"。
- 修：NPC 班期，每 60 s 一期，τ 0.6 s 发车、跑 30 s。
  - 每期首次观察时定开不开：上次发车（NPC 期次或玩家一趟，取晚的）之后有 NPC 上过座、且玩家没占用才跑；空车停站。
  - 钩子按本期 `[start, end)` 报在开，发车前 0.6 s 车还在站里，NPC 已经坐好。
  - 玩家进 ride 时沿用正在跑的 NPC 期次，不另开一趟。
- 上座窗：`left` 只在下次发车前 30 s 内开（车已回站），窗外给 0，NPC 在上座点等。坐好后干等 ≤ 30 s < RIDE_S 40，guardHook 不会因等太久退回 null（修前真园区 sim「NPC 在班期外开乘 t=284.70」）。

## 3 起身不随车
- NPC 的 landed / unseating 读停站位姿 `carAtS(PARK_S − car·CART_GAP)`，不会被玩家这一趟带走。修前 s0=4 时起身帧被带偏 3.96 m。

## 4 离站闩（发车时还有人没坐好）
- `unsettled` 改用 `rider.seatS`（本次落座时长：NPC 走线为 len/v + 0.6 s，不走线的为 blendS），替掉固定 0.8 s，慢座位不再被提前当成已坐好。
- 旅程：`left` 上限 `NPC_LEFT_MAX_S` 26.2 = RIDE_S − ARRIVE_PAD − 12 − SETTLE_S，小于玩家这一趟被 `npcBoardEnd` 推迟后的夹值 run.end − 12 = 26.8，所以玩家这一趟不会在同班 NPC 坐好前开走。单测互锁：同班进 ride 的帧号一致。
- 玩家占车：期闩只要玩家 1.5 s 内读过座（seating / ride / landed 任一段）就不开 NPC 期次，玩家回站后坐着不下车也不会被 NPC 期次再开走（npc-run 6）。
- 已知边界：玩家占车太久（中途放弃上座、回站久坐），NPC 可能干等超过 rideS，guard 退回 null 后在停站车里短坐一班。不穿模，不卡死。

## 5 活动件进镜头三角（第一段）
- `mld-ride-rig` 的静态骨（STATIC_BONE 15）按 24 m 格分块，每块 ≤ 2048 三角，登记时一次性进 occ，之后不重建。每帧只做门控：先判 `shown && boxNear`，近圈内再问 `live()`；近圈内暂时不可用的动骨只停用不释放，回站不重建。块表是平铺数组，下标遍历，不分配。读 `userData.mldRideOcc`（bone / 停站矩阵 / live）的消费端已就绪，骨号越界（负数、≥ RIDE_MAX_BONES − 1）直接丢弃。
- 船身和飞翔中心鼓是动骨，tag 要写在 `life/rides.ts finishRideLayer`。该文件本单不许改，留到第二段。建议写法：`mesh.userData.mldRideOcc = list.map((e, i) => ({ bone: i, m: rest × 停站位姿, live: () => !rideMoving(e.ride, clock) }))`。
- camClip（F 入队到入座，逐帧；均值 / 峰值 ms，occ 均值 / 峰值，网格挡帧，最小 reach；改后为 a0786ce4 构建）：
  - 桌面海盗船：改前 0.0744 / 0.4，occ 0.0103 / 0.3，1357，−0.15；改后 0.0700 / 0.4，occ 0.0101 / 0.2，1358，−0.15。
  - 桌面飞翔：改前 0.0716 / 0.6，occ 0.0106 / 0.7，570，0.45；改后 0.0604 / 0.3，occ 0.0103 / 0.5，570，0.45。
  - 移动海盗船：改前 0.0743 / 0.4，occ 0.0087 / 0.2，1355；改后 0.0751 / 0.4，occ 0.0132 / 0.2，1357，−0.15。
  - 移动飞翔：改前 0.0626 / 0.3，occ 0.0091 / 0.4，1218，0.41；改后 0.0560 / 0.3，occ 0.0108 / 0.4，1219，0.44。
  - 结论：峰值都不变差；均值只有移动海盗船 +0.0008 ms，在两次跑之间的波动内（b72a57d4 那次是 +0.003）；挡帧差 ≤ 2 帧（约 8,000 帧里），reach 不变差。

## 预算（29 机位，a0786ce4）
- 桌面：三角峰值 s9 275,712（基线 276,068）；DC 峰值 s2 88（基线 88）。
- 移动：三角峰值 s14 141,642（基线 141,433，+209，属人群抖动）；DC 峰值 s2 52（基线 52）。
- occ 三角只参与避障、不渲染，各机位 +328～+1,300。0 新 DC，0 新渲染三角，console 0 错。

## 观感自判（截图 `/Users/pan-work/z-rubbish/mld-v2-ridenpc/composite/`）
- 飞翔台面：改前离座 NPC 脚踩地面、身子插进台面（deck4）；改后站在台面上，沿走线下台，步态连贯，没有弹跳或瞬移。
- 旅程站台：外景观感不变，队伍照常走进门；馆内发车与停站由真园区 sim 单测守。
- 上客镜头：第一段不动动骨，海盗船 seating 镜头仍贴着船身（第二段 tag 后解决）；飞翔 reach 桌面 0.45 不变，移动 0.41→0.44。

## Carbon 快审
- R1（b72a57d4，`review-carbon-R1.txt`）需修后合入。
  - 采纳：occ 先判近圈再问 live；近圈内动骨只停用不释放；骨号越界拦截；新循环改平铺数组。
  - 相邻真问题：玩家回站坐着不下车时会被 NPC 期次开走，已修，补 npc-run 6)。
  - 不成立：npcSeat 二次插值跳座、sim unseating 读活座位。sim 的 unseating 不读座，补 ridenpc (f) 实测连续。
- R2（a0786ce4，`review-carbon-R2.txt`）可合入，8 项全过。

# 第二段：秋千 china.swing（6 打滑 / 7 椅数 / 10 闸杆穿身）

## 6 远座小跑打滑（764f8ab7，部分修）
- 根因：旧分座按「离上客点最近的空椅」取座，没算真实走线（上客点 → 闸外 → 栅栏缺口 → 平台 → 椅前）。远座要 2.7–2.8 m/s 才能在 12 s 停稳窗里走到，而人群步频固定按 1.6 m/s 画，所以脚底打滑。
- 改法：每个停稳窗 n 按该窗停稳姿态 `swingFrame(n·C + SWING_NPC_REST_S)` 算每把椅子的真实上座走线长度，外圈 / 内圈各自从短到长排，slot k 取排第 k 的椅子。`boardPathLen` 和 `buildBoardPath` 逐点同构，零分配；两槽缓存，每窗只排一次；玩家与 NPC 用同一张表，不撞座。
- 效果（真实几何，`npc-rank.test.mjs` 诊断行）：外圈前 30% 座 ≤ 1.81 m/s，内圈前 30% 座 ≤ 1.94 m/s，接近 1.6 m/s 的画面步频。小批（玩家不在场时 sim 批量小）基本不再打滑。
- 遗留：满批 48 人时，最远几座仍要 2.7–2.8 m/s。每窗有 9–10 座在 12 s 窗里怎么排都走不到；ride-flow 已让这些 NPC 留在上客点等下一窗，不瞬移。根治必须改禁区文件，三选一或叠加：
  - (a) `life/crowd.ts`：步频按实际走速缩放（`life/seated.ts` ctx 把 v 传进去），去掉小跑打滑。
  - (b) `life/sim.ts`：秋千每窗批量上限取「本窗可达座数」（NpcWalk 加可选字段），不派走不到的人。
  - (c) `lands/china/rides.ts` swing()：闸口方位改到上客点 / 站台方位，见第 10 条建议 diff。最长走线从 35.9 m 降到 29.5 m，48 座一窗全部走得到（最高 2.69 m/s，`npc-walk.test.mjs` 现用的就是这套简化几何）。

## 7 移动档 16 椅 < capacity 48（98110939）
- 根因：`swingLayout(false)` 只给 8 + 8 = 16 椅，spec capacity 48。sim 满批 48 人只能坐 16 椅，其余回绕叠座。
- 改法：双档同 24 + 24 = 48，与 `CHINA_SPEC` 秋千 capacity 对齐；加实座 = capacity 互锁单测。
- 影响面：
  - 移动椅子仍是同一个 InstancedMesh `mld-china-swing-chairs`，+0 DC。实例从 16 增到 48，多 32 份 chairGeo 三角（移动档不画椅背装饰板），实测见下。
  - 每帧多写 32 个椅子矩阵。
  - 移动档秋千最多 48 名 NPC 同时落座，会挤占 life 的近模人群预算（平时 34 / 峰值 16 + 借），归 life 单评估。
  - 移动档也继承第 6 条遗留：每窗 9–10 个远座走不到。

## 10 闸杆穿身（砍，需禁区文件）
- 根因：秋千所有上座走线（玩家和 NPC）都要穿两次围栏：上客点 → 闸外，再从闸外 → 闸内。`lands/china/rides.ts` 把秋千围栏缺口放在支路方位（`spurBearing`，aGate = −2.747 / aIn = −3.071），不在站台围合的站区里。站区在围合栅栏和秋千圈之间收窄到约 0.17 m，所以只改 `china.swing/*` 找不到不穿栏的路。另外排队等候点离上客闸杆只有 0.61 m。
- 试过只挪 `flow.ts` 的 load：候选点要么让 `dress/enclosure-walk.test.mjs` 判穿栏失败，要么离栏 0.12 m 贴身，全部回退。
- 建议 diff（禁区，需改 `lands/china/rides.ts` 后再跑 dress 围合测试复核）：
  ```ts
  -  const aGate = spurBearing(p, 'swing', FR) ?? Math.atan2(ix, iz)
  -  const aIn = spurBearing(p, 'swing', PR) ?? aGate
  +  const [lx, lz] = toLocal(p, swingFlow.load[0], swingFlow.load[1])
  +  const aGate = Math.atan2(lx, lz)
  +  const aIn = aGate
  ```
  备选：在 `dress/queue-dress.ts` encGate 加闸杆开合动画，人走到前 0.8 s 抬杆。二选一，归 lands / dress 单。

## Carbon 快审（第二段）
- P2R1（98110939，`/Users/pan-work/z-rubbish/mld-v2-ridenpc/p2/review-carbon-P2R1.txt`）判 5 条。
  - 采纳 1：玩家分支 NaN / ±Infinity 时刻不拦截，有限性校验提到分支前。
  - 采纳 2：玩家 seating 0.8 s 就切 ride，窗内卡顿 > 1.5 s 重分座按 ride 回溯到上一窗，换椅 1.10 m 并可能撞 NPC。改为重分座非 landed 取当前窗，时钟回拨也算新一趟（2b51d577，npc-rank 测 3 先挂后过）。
  - 驳回 3：unseat 窗号是第一段已审逻辑，sim 只在落站时调一次，落站区间内 landed 回溯 = 上座窗、seating = 当前停角，两者都对。
  - 驳回 4：swingUnseatPath 只给玩家用，玩家每趟进 seating 必重写 refs。
  - 部分采纳 5：补测 3 覆盖 seating → ride 与窗内卡顿。
- P2R2（2b51d577，`/Users/pan-work/z-rubbish/mld-v2-ridenpc/p2/review-carbon-P2R2.txt`）可合入：两处修复正确，驳回 3 / 4 成立。

## 预算与观感（第二段，2b51d577 构建，29 机位双档）
- 桌面：三角峰值 s9 275,218（基线 feat cf1ef989 275,335，−117）；DC 峰值 s2 88（基线 87，桌面秋千本来就是 48 座，差 1 属阴影 / 人群抖动）。
- 移动：三角峰值 s14 143,805（基线 142,104，+1,701，≤ 160k）；DC 峰值 s15 52（基线 51，≤ 60）。秋千同机位实测 +1,343△、+0 DC，与 32 椅 × 42△ 吻合。
- console 0 错，无 hook-missing；perf-plan 统筹代跑。
- 观感自判（`/Users/pan-work/z-rubbish/mld-v2-ridenpc/p2/shots/ba-swing-{mobile,desktop}.jpg`，停稳窗同机位）：移动改前座圈稀疏、缺口大；改后 48 椅满圈，与桌面一致，没有叠座。桌面改前改后一致。打滑属动态问题，截图看不出，以 npc-rank 诊断步速为准。
