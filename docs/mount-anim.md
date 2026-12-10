# 上下车动画与下车速度门槛

> 状态：现行
> 负责范围：汽车开门入座 / 推门下车、两轮车跨上跨下的动画阶段，下车速度门槛与输入锁，远端玩家的上下车重演
> 代码入口：`web/src/walk/mount-seq.ts`、`web/src/walk/driver-pose.ts`、`web/src/walk/car-door.ts`、`web/src/walk/two-wheel-pose.ts`、`web/src/walk/remote-mount.ts`、`web/src/walk/interaction.ts`、`web/src/walk/rides-loader.ts`、`web/src/net-players.ts`
> 最后核对：2026-12-10

上车、下车不再瞬移：汽车走到车门、拉门、侧身入座、关门，下车反向；电驴、共享电单车、自行车先站到车左边扶把，再右腿从车座后面跨上去，下车反向。车还在走时不能下车。桌面（`F`）和触屏（上下车按钮）走同一个交互入口，表现一致。

## 怎么用

- 上车、下车：桌面按 `F`，触屏点上下车按钮（都进 `walk/interaction.ts` 的 `onVehicleOrBoatInteract`）。
- 车速 ≥ **0.3 m/s**（前进、倒车都算）时按下车：不下车，现有 `walk:toast` 提示条（屏幕上方居中）显示红字「车还在走，停稳再下车」1.8 s。这条判定排在动画锁前面：入座后边关门边起步时按 `F` 也出红字，不会被动画锁吞掉。汽车取纵向车速与平面速度里较大的一个，两轮取车速绝对值。
- 动画进行中再按 `F` 不响应（上车没坐好、下车没站稳）。
- 船、直升机、无人机不在本文范围，照旧。程序化下车（商店、联机踢人、摔车）不走速度门槛。
- 汽车落水或卡在水边陡岸时下车（`water-rescue`）：车先挪到岸边，人从挪好的车里照常推门下车，同样锁步行 0.82 s；只送人不送车时没有动画。

## 设计与接口

### 时间表（`mount-seq.ts`，纯逻辑，单测覆盖）

| 动作 | 阶段 | 时长 (s) |
|---|---|---|
| 汽车上车 | 走到驾驶门 → 拉门 → 侧身入座 → 关门 | 按距离 0.18–0.85（1.9 m/s）+ 0.36 + 0.56 + 0.34 |
| 汽车下车 | 推门 → 侧身出车 → 关门 | 0.30 + 0.52 + 0.36 |
| 两轮跨上 | 走到车左边扶把（前 45 %）→ 右腿跨过车座坐下 | 0.62 |
| 两轮跨下 | 右腿跨回、站到车左边（前 55 %）→ 迈到落脚点 | 0.50 |

- 汽车入座完成（拉门 + 入座结束）就能起步，关门那 0.34 s 车可以走，门自己合上。
- 拉门前 30 % 是伸手够门把手，门不动；开门先快后慢、末尾轻微回弹，关门先慢后快。
- 落脚点在车身右侧（车局部 x > 0.3 m）时走副驾门：开右门、坐进副驾、关门时挪到驾驶座；下车同理。
- 两轮时长同时写在 `web/src/drive/vehicles.json` 的 `ebike`、`bike` 的 `mountDuration` / `dismountDuration`，单测校验两处一致。

### 模拟侧（固定步长）

- 速度门槛 `canDismount(speed)` 在交互入口判定，输入只经 `walkInput` / 键盘事件，`?replay=` 回放一致。
- 下车后锁步行输入：`createDismountLock()`，汽车 0.82 s（推门 + 出车）、两轮 0.40 s，在 `tick.ts` 的子步循环里按 1/60 s 推进，锁住期间 `busyFootAnim` 为真、`F` 不响应。
- 汽车上车计时 `driverPose.advanceMount(step)`、两轮上车计时 `ridePose.advanceMount(step)` 都在固定步里推进；`mounted` 之前不接受驾驶输入。

### 展示侧（`update`，只读快照）

- 汽车：`driver-pose.ts` 的 `poseCarMount` / `poseCarDismount` 写人物位置、朝向和关节；拉门、关门时用 `helicopter/arms.ts` 的 IK 把手伸到门把手上。
- 车门：`car-door.ts` 的 `openCarDoor(mesh, side, unit)` 只在动画期间挂上：把车壳上的前门切下来挂到铰链上（最大 1.08 rad），补上门内板、车厢（地板、仪表台、方向盘、座椅），结束后还原车壳。上车挂玩家开的动态车，下车挂停下的静态车（溜车时挂动态车）。切好的几何按车壳缓存，换车漆时重切。
- 两轮：`two-wheel-pose.ts` 的 `poseTwoWheelMount`（电驴在 `ebike-fx.ts`、自行车在 `follow.ts` 调用）和 `createTwoWheelDismount`。

### 联机

联机位置走实时服的二进制快照（`rt/` 私有），协议里加不了动画阶段字段，所以不改协议：远端在 `vk` 从空跳到 `car` / `bike` / `sbike` / `bicycle`（或反过来）的那一刻，`remote-mount.ts` 用同一张时间表在本地重演（`net-players.ts` 每帧调用）。

- 汽车只重演驾驶座（座位 0）；乘客座位照旧直接坐上去。
- 刚上车那几帧插值缓冲里还是步行样本，车位姿离最新一包超过 0.3 m 时先用最新一包规划走位。
- 下车后远端不再上报那辆车，重演期间留着车模，门合上后再收。

## 约束

- 车门套件只在动画期间存在：多 2 个 draw call（门扇 + 车厢），开车中零开销。远端同理。
- `web/src/walk/ride.ts` 超过 1500 行，本功能不往里加代码；两轮跨下的展示在 `two-wheel-pose.ts`。
- 车门切割按轿车侧面轮廓（`car-models.ts` 的 `carSideProfile('sedan')`），出租车等同壳车型共用。

## 验收

```sh
npm run test:unit          # 含 web/src/walk/mount-seq.test.mjs：门槛、阶段顺序、门开度连续、两轮时长一致、输入锁步数
npm run verify:car         # 上车动画 40–180 帧、行驶中按 F 拒绝下车并出红字、停稳后下车（等动画走完再判落点）
npm run verify:ride        # 两轮上下车；撞墙下车时跨下动画逐帧位移 < 0.12 m、播完后蹲起和起步不跳
npm run verify:walk
```

验收脚本用 `window.viewer.walk.probe().mountBusy` 判断上下车动画（含关门、跨上跨下）是否还在播，播完再测起步和落点。

通过标准：车速 0.3 m/s 以上按下车不下车且出现红字提示；停稳后下车 1.18 s 内门关好、人站在车旁 1.0–3.2 m；锁步行 0.82 s（汽车）/ 0.40 s（两轮）。
