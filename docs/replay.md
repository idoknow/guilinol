# 随机数、输入录制与回放

> 状态：现行
> 负责范围：模拟用的带种子随机数、每帧输入录制、`?replay=` 确定性回放
> 代码入口：`web/src/sim/random.ts`、`web/src/sim/clock.ts`、`web/src/sim/replay.ts`、`web/src/sim/replay-host.ts`、`web/src/sim/replay-guard.ts`、`web/src/sim/physics-order.ts`、`web/src/ui/feedback-replay.ts`、`scripts/check-random.mjs`、`scripts/verify-replay.mjs`
> 最后核对：2026-12-12

线上反馈里涉及交通、角色物理的问题，靠 `?view=` 跳到坐标往往复现不了。本模块让模拟可重复：模拟里的随机数都来自一个会话种子，客户端始终在内存里录着最近约 60 秒的输入；把录制文件交给 `?replay=`，同一构建、同一世界包上会按同样的输入走出同样的结果。

## 怎么用

### 导出录制

录制默认开着，只存在内存里；只有玩家在「游戏 bug」反馈里打开「附带录制」时才会上传（见下文「反馈单附带录制」）。控制台执行：

```js
__glolReplay.download()   // 下载最近约 60 秒，文件名 glol-replay-<时间>.json
__glolReplay.export()     // 返回同样内容的对象
```

### 回放

`?replay=` 只接受同源路径（以 `/` 开头），跨域地址直接报错、不会去下载——防止有人发一个链接让玩家按别人的输入走。把文件放到同源位置（本地开发可放 `web/public/`，或用 Playwright 的 `page.route` 提供），打开：

```
/?mode=walk&replay=/glol-replay-xxx.json
```

本地文件：打开 `/?mode=walk&replay=local`，把录制文件拖进页面，或点回放条上的“打开文件”；文件只在页面里读取，不上传。

可选参数：`replaySpeed=2|4|8`（每 n 帧只画一帧，模拟照常逐帧推进，用于 SwiftShader 加速）、`replayPaused`（就绪后先暂停）。也可以在已加载的页面里执行 `__glolReplay.load(file)`。

回放先把角色放到起点、恢复天色和红绿灯时钟、按录制的种子重新加载当前交通格，然后逐帧喂回录制的帧时间和输入。平时跨交通格时新格的 `Traffic` 分帧建好再换上（[主循环](game-loop.md)），换上的那一帧取决于机器快慢；放带时（`inputTape.mode === 'replay'`）跨格仍和以前一样，路网下载完当场整份建好换上，不再多出分帧这一段时差。左上角的回放条：

| 操作 | 按钮 | 键盘 |
|---|---|---|
| 暂停 / 继续 | 暂停 | 空格 |
| 暂停时单步一帧 | 单步 | `.` |
| 自由相机（只改画面，不影响模拟） | 自由相机 | `C`；WASD 移动、QE 升降、Shift 加速、拖动画面转向 |
| 倍速 | 1× / 2× / 4× / 8× | — |
| 从头再放 | 重放 | — |

回放期间真实的键盘、鼠标输入不进游戏。结束后 `__glolReplay.result` 给出终点状态，控制台打印 `[replay] done …`；`__glolReplay.divergence` 非空表示输入读取次数和录制时不一致（多半是构建或世界包不同，或用了下面"约束"里没录到的操作）。

### 写模拟代码时

```ts
import {simRandom} from '../sim/random'
const random = simRandom.stream('traffic')   // 模块级拿一次，之后 random() 返回 [0,1)
```

纯视觉、音效、ID、界面挑选可以继续用 `Math.random()`，但同一行要加标记注释：`// rng:visual`、`rng:audio`、`rng:id`、`rng:ui`、`rng:net`，副玩法内部（牌局、米粉店等，不在回放范围）用 `rng:module`。`npm run check:random` 检查 `web/src` 和 `lib` 里没有标记的 `Math.random()`。

### 回放时离线、不留痕

带 `?replay` 的页面（含 `replay=local` 和报错的情况）整页离线，由 `web/src/sim/replay-guard.ts` 在 `entry.ts` 最先加载时装好：

- 同源 `/api/*` 的所有写请求（非 GET/HEAD，经 `fetch`、`XMLHttpRequest`、`sendBeacon`）在页面内拦下，`fetch` 返回 503 `{"error":"replay"}`：云存档 `PUT /api/me/save`、`POST /api/economy/settle`、遥测 `/api/t`（漏斗、任务、性能都走它）、rt 取票等都不会发出。读请求（世界数据、NPC 设置）照常。
- 不建任何 WebSocket：联机连接不会建立，位置不广播；`net.ts` 在回放时也不尝试连接。
- 遥测模块在回放时整体关闭，不排队。
- 本地存档只留在内存，不写 `localStorage['glol.save.v1']`，所以下次正常进游戏时既不会读到回放里的进度，也不会把它同步上云。
- 被拦下的请求记在 `window.__glolReplayBlocked`，方便核对。

这样回放出来的接单、完成、首次移动不会进 IDOK-938 / IDOK-939 的面板。

## 设计与接口

### 随机数服务（`web/src/sim/random.ts`）

- 会话种子 `simRandom.seed`；每个命名流的起始状态 = FNV-1a(种子, 流名) 再打散，生成器是 mulberry32（32 位状态）。
- 流按系统分开，一个系统多抽少抽不影响别的系统：

| 流名 | 使用者 |
|---|---|
| `traffic:<格>` | 每个 512 m 交通格的 `Traffic` 模拟（`traffic/index.ts` 的 `trafficRandom`） |
| `traffic` | `Traffic` 构造的默认随机源 |
| `traffic:vehicle-appearance` | 车辆外观抽样 |
| `crowd` | 行人、骑手外观与步态相位，被撞倒的方向（`crowd.ts`、`rider-pool.ts`、`knock.ts`） |
| `weather` | 雨丝分布（`look/rain.ts`）；天气本身由服务端全服时间决定 |
| `missions` | 执勤违章生成和逃逸、共享电驴转弯打滑、公交换座（`traffic-duty/*`、`traffic/duty-traffic.ts`、`walk/shared-ebike-logic.ts`、`bus/*`） |

- `stream(name)` 返回的函数始终读同一个流；`reseed(seed)`、`restore(snapshot)` 会把已经发出去的流一起倒回，系统不用重建。`snapshot()` 返回 `{seed, streams}`，`draws()` 返回自上次 reseed/restore 起各流抽了几次。
- 性能门禁的 `?verify&perfSeed=N` 仍用原来的线性同余序列，保证 route-perf 与 main 可比。
- 外观类流（名字以 `appearance` 结尾）只跟着画面走：抽多少次取决于相机看见谁，不参与模拟，回放比较时忽略。

### 模拟时钟（`web/src/sim/clock.ts`）

- `simNowMs()`：主循环每个固定步加 1000/60 ms；主循环还没跑（Node 测试、工具脚本）时退回 `performance.now()`。模拟里的计时用它，不用墙钟。交通的让行停车 `holdUntil`（`traffic/sim.ts` 的 `stopActor`、`traffic/contact.ts` 的 `trafficCommands.hold`）已改用它。
- 世界时钟 `worldNow()`（`global-time.ts`）在回放时被钉住：`pinWorldClock(锚点 worldMs)` 之后 = 锚点时间 + 模拟时钟走过的时间。公交车队按时刻表走、读的就是它；钉住时 `onWorldClockPinned` 通知公交把每辆车按时刻表重置到该时刻（`lib/bus-fleet.mjs` 的 `resync`），本地步进的 dt 也改由世界时钟给。

### 录制（`web/src/sim/replay.ts` 的 `inputTape`）

主循环每帧调用 `replayHost.frame(elapsedMs)`（`main.ts` 的 `animate`）。录制模式下帧时间先量化到 0.01 ms 再交给 `gameLoop.beginFrame`，所以录下来的就是模拟实际用的值。每帧记录：

- 帧时间；
- 本帧开始前发生的事件：按键按下/松开（输入框里的打字不录）、视角拖动 `rotate(dx,dy)`、缩放、视角切换；
- 角色每次读取的移动输入 `walkInput.read()`（左右、前后各保留 3 位小数，奔跑/下蹲/跳跃/上浮/下潜按位存：1/2/4/8/16）；
- 每次读取的载具操控 `readRideControls()`（只存非零字段）。

每 10 秒取一个锚点（只在上一帧角色读过输入、即玩家在操控时取）：角色位置、相机朝向、载具、时刻与天气、世界时钟、红绿灯时钟、固定步余量 `alpha`、所有随机流的状态。保留覆盖最近 60 秒的最早锚点之后的帧，导出从该锚点开始。

### 文件格式（JSON）

```jsonc
{
  "format": "glol.replay", "version": 1,
  "build": "<40 位构建 SHA>", "world": "world-563865fdfc09", "seed": 123456789,
  "recordedAt": "2026-12-06T12:00:00.000Z", "durationMs": 61234.5,
  "start": {"x": 0, "y": 0, "z": 0, "yaw": 0, "pitch": 0.38, "vehicle": "foot", "hour": 13.5, "weather": "clear",
            "worldMs": 1796572800000, "signals": 812.4, "alpha": 0.42, "rng": {"seed": 123456789, "streams": {"traffic:3_-2": 2861541234}}},
  "frames": [[16.67], [16.7, [["k", "d", "KeyW", "w", 0]], [[0, 1, 0]]], [16.66, 0, [[0.5, 1, 1]], [{"horn": true}]]],
  "end": {"x": 0, "y": 0, "z": 0, "yaw": 0, "vehicle": "foot", "frames": 3600, "draws": {}, "traffic": "9c1f03aa"}
}
```

`frames[i] = [帧时间 ms, 事件[] | 0, 移动读取[] | 0, 载具读取[] | 0]`，末尾空项省略。事件：`["k", "d"|"u", code, key, repeat]`、`["o", dx, dy]`、`["z", delta]`、`["v"]`。`end` 是导出时现场的终点，用于比较回放与原会话。60 秒步行约 3600 帧，文件约 100–200 KiB（gzip 后约 20 KiB）。

### 回放（`web/src/sim/replay-host.ts`）

1. 下载文件，`simRandom.restore(start.rng)`。
2. 等角色就绪，`walkTo` 到起点；设时刻与天气；等起点周围分块和碰撞就绪。
3. 等交通模块载入，再次 restore 随机流，交通系统 `replay.reset()`：丢掉当前格（作废还在下载的旧格）并暂停，从恢复后的流重新加载交通格；暂停期间新格既不步进也不做展示（展示会回写 actor）。加载完后再 `walkTo` 一次，等分块和地标全部下载完。
4. 按固定顺序重建物理世界（见下节），在新世界上同步把角色重新放到起点（`walker.resumeAt`：从录制的起点高度把胶囊落到地面，清掉准备阶段按墙钟时间残留的速度、落地和贴地状态），恢复相机朝向，钉住世界时钟（公交按时刻表重置），`replay.release(signals)` 重置红绿灯时钟，第三次 restore 随机流，`gameLoop.reset(alpha)`，开始逐帧喂入。准备阶段角色收到的输入恒为零。
5. `?verify` 下每帧记一行 trace（随机流抽取次数、交通哈希、相机位置），`__glolReplay.trace` 可读；`verify:replay` 用它报告两次回放第一次分开的帧。

### 物理世界按固定顺序重建（`web/src/sim/physics-order.ts`）

Rapier 只有在碰撞体创建顺序相同时才逐位一致。正常游戏里碰撞体随分块、地标异步下载的先后加入，中途还有移除留下的句柄空位，所以同一份录制回放时角色物理偶尔在开头几帧差几毫米并累积。回放就绪时 `physicsOrder.rebuild(x, z)` 调用步行物理（`walk/physics.ts` 的 `rebuildOrdered`）：

- 丢掉旧的 Rapier 世界，新建世界、角色控制器（沿用当前的爬坡、台阶、贴地设置）、角色刚体和胶囊；
- 从当前已加载的数据重新建碰撞体：障碍体积按 id、地标按 `entry.id`、山体按中心坐标、模型山按名字排序，分块按网格顺序，路面/人行道/桥面不再分帧延后，一次建完；
- 之后本页的 `sync()` 一直保持这个固定顺序（正常游戏不受影响，只有回放页会进入这个模式）。

`?verify` 的 trace 第 0、1 帧记录分块/地标列表和碰撞体顺序（句柄、类型、位置到 1 mm）的哈希，两次回放如果在这里就不同，说明起点的加载结果不一样。

交通系统对外的回放接口（`traffic()` 返回值的 `replay`）：`signalNow()`、`reset()`、`loaded`、`release(signalNow)`、`hash()`（交通模拟 actor 数、模拟时间和每个 actor 位置按 1 cm 取整的哈希）。

## 约束

- 同一构建、同一世界包才保证一致；版本不同时控制台警告，仍会尝试回放。
- 回放从锚点开始，锚点时如果在载具上，回放从同一位置步行开始（控制台警告），后面的载具输入会分叉。上下车、交互键（F 等）通过录下的按键事件重放；屏幕上的触摸按钮（非摇杆）目前没录。
- 交通是从种子重新生成的，和原会话锚点时刻的车流不是同一批车；要复现"某辆车"的问题，录制要从会话开头开始（锚点前没有交通历史）。
- 回放途中走进新区域时，分块、地标、交通格是异步下载的。为了让它们每次都在同一个模拟帧加入，回放期间只要还有分块在下载、还有地标在排队，或当前交通格没载完（`settled`、`physicsOrder.pending` 加上交通的 `loaded`；交通会读所有已加载分块的地面，所以不只看碰撞范围），模拟就原地等待：画面照画，帧不前进。单帧最多等 30 s，超时就继续，并在控制台警告一次（这一次回放可能和别的不一致，多见于负载很高的机器）。准备阶段同样要等流式加载全部结束（`settled`），300 s 内没加载完时也会警告。
- 仍有读墙钟的模拟逻辑（如格斗硬直的 `performance.now()`、部分玩法计时的 `Date.now()`、坐公交时换座的计时），回放到这类状态时可能分叉；遇到就改成读 `simNowMs()`。
- 联机多人不回放：回放时其他玩家的位置不在录制里。

## 反馈单附带录制

「游戏 bug」类反馈的位置条上有「附带录制」开关（`web/src/ui/feedback-replay.ts`）：

- 默认关闭，由玩家自己打开；选择记在本机（`localStorage['glol.feedback.replay']`），下次沿用。只对新反馈出现，补充资料时不出现。
- 提交时把最近约 60 秒的录制（`__glolReplay.export()` 同样的内容）gzip 后 `PUT /api/feedback/:id/replay`，`Content-Type: application/gzip`，上限 1 MiB（`lib/feedback-contract.ts` 的 `REPLAY_MAX_BYTES`；60 秒步行约 20 KiB），计入每人 24 小时 300 MiB 的反馈上传额度。上传失败或超限只在控制台警告，不影响提交。
- 录制里没有输入框打的字、没有其他玩家，只有本人的按键、视角和移动输入，以及起点位置、天色和随机种子。
- 服务端存在反馈桶 `fb/<反馈 id>/replay.json.gz`，删除草稿时一并删除。只有「游戏 bug」类、草稿或需要补充状态下能上传。
- 读取：`GET /api/feedback/:id/replay`（本人、管理员、bridge 令牌），以 `Content-Encoding: gzip` 返回 JSON，所以可以直接回放：

```
/?mode=walk&replay=/api/feedback/<反馈 id>/replay
```

  管理后台反馈详情的「游戏视角」卡片在 `has_replay` 为真时给出「回放最近 60 秒操作」和「下载录制」两个入口；下载的文件可以拖进 `/?mode=walk&replay=local` 打开。

## 验收

```sh
npm run check:random                     # 没有未标记的 Math.random()（CI unit 工作流也跑）
npm run test:replay                      # 随机流、模拟时钟、录制往返的单测（约 1 s，CI 也跑）
CHROMIUM=/usr/bin/chromium npm run verify:replay   # 开着交通和公交录一段步行，再回放 5 次
npm run test:api                         # 含反馈录制上传/下载、权限和类型检查（scripts/feedback-test.mjs）
```

通过标准：跨域 `?replay=` 被拒绝；每次回放期间浏览器没有发出任何指向 `/api/t`、`/api/economy/*`、`/api/save*`、`/api/me/save`、`/api/rt/ticket` 的请求，也没有建立 WebSocket（脚本还会在回放页里主动调这些写接口，确认返回 503 / 被拒）；5 次回放的终点（位置、朝向、载具、帧数、交通哈希、模拟随机流的抽取次数）完全一致，且没有 divergence。脚本同时打印每次回放终点与原会话的距离（保真度，仅报告）。可用 `REPLAY_FILE=<文件>` 回放已有录制，`REPLAY_RUNS`、`REPLAY_RECORD_S` 调整次数与录制时长，`REPLAY_TRAFFIC=0` 关掉街道交通，`REPLAY_QUERY=&busFleet=empty` 追加参数。
