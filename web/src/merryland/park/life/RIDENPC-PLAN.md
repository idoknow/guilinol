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
