# 极限旋转 `china.spin`（欢乐中国城）

> 状态：在用（12-10 自查重做）
> 负责范围：`web/src/merryland/park/rides/china.spin/**`；本体造型在 `body.ts`，由 `lands/china/rides.ts` 的 `extremeSpin()` 挂骨骼并画站台 / 围栏 / 售票亭；时钟在 `lands/china/spec.ts` 的 `spinState`
> 代码入口：`index.ts`（插件总装）、`body.ts`（本体造型）、`rider.ts`（骑手）、`gameplay.ts`（纯逻辑）、`seat.ts`（座位 / 走线 / 镜头）
> 最后核对：2026-12-10

照真设备做：一台 24 座朝外的大摆锤（摆臂 19.5 m，满摆 58°，车盘 10.5 rpm，整趟 90 s）。

## 一趟怎么玩

| 段 | 周期内时刻 tau | 玩家看到的 |
|---|---|---|
| 上客窗 | 88 → 4 s（跨周期，约 6 s） | 车停稳、压杠打开，排到的人上座；10 s 没按 F 也自动上座 |
| 落锁 | 4 → 8 s | 气缸声，提示「压杠已落锁 · 马上起摆」 |
| 摆 | 8 → 88 s | 起摆、正转、反转、再正转、刹停；F 切「握杠 / 举手」，大摆（摆幅 ≥ 0.5）时举手计秒 |
| 抓拍 | 满摆顶点之一（约 45–61 s） | 倒数 3-2-1、快门；票根只记进票根册（不弹窗），角落提示一句 |
| 落地 | tau ≥ 88 s 后 1.5 s | 自动松压杠起身，走 −x 下客梯出栅口；底栏提示本趟最高摆角和举手秒数 |

- 车在甩时到站台：提示「车在甩 · 约 N 秒后停稳上客」，人在台上等（`rideMovingHook` 挂 `spinMoving`）。最长约 84 s，真设备也是这样。
- 不卖座位、不发券、不打分：没有付费档、G 值、能量条、排行榜、海报弹窗。
- 镜头：默认环绕，吊在骑手正前方 5.5 m 回看（`rider.orbitYaw` 跟车盘转，有 21° 左右滞后）；C 切第一视角，只把头缩成点，身子、手脚、影子都留着（低头看得见自己和压杠）。
- NPC 上下座：`seat.ts` `spinNpcWalk` 给框架走线（上座点 → 进口 → 上客梯 → 台面 → 本座；离座走 −x 下客梯出栅口），按 (座号, 停站窗) 缓存；限时到车盘起摆（τ 8 s，盘从 τ 88 停到 τ 8 共 10 s），远座来不及就等下一窗。座位回调对 NPC（`ctx.npc`）只给活座位、不动玩家的走位和平滑状态。

## 文件

| 文件 | 管什么 |
|---|---|
| `index.ts` | 总装：站台陈设显隐、开机铃 / 气缸 / 风声、抓拍触发、提示带、`?verify` 探针 `globalThis.__mldSpin` |
| `body.ts` | 本体造型：车盘（紫碗黄带红缓冲圈 + 中心鼓楼）、24 个玻璃钢桶座带过肩压杠、黄色梯臂 + 钟罩、橙红 A 字架 + 红绿月牙翼；握把位置 `SPIN_GRIP` 给骑手对手 |
| `rider.ts` | 借玩家角色坐进座位（坐姿、脚踩踏板 IK、双手握杠或举手）、抓拍机位换算、环绕角 |
| `gameplay.ts` | 停稳窗、满摆顶点、选抓拍顶点、倒数、举手计时、票根字样 |
| `hud.ts` | 底栏 F / C / R 三键和一行提示（无 DOM） |
| `spectacle.ts` | 抓拍机位（座位系），0 DC |
| `seat.ts` | 分座、上客梯走位、NPC 上下座走线 `spinNpcWalk`、第一视角眼位、下客走线、环绕基准角 |
| `audio.ts` | WebAudio 合成音效，全部有距离衰减；尖叫走园区声景 |
| `layout.ts` / `props.ts` | 花伞廊、出口「极限留影」取相车（只是陈设）、不倒翁 |

## 本体

照参考实拍（`harvest_v3/02_chinatown/chinatown_rides_baidu_08.jpg`）：橙红 A 字架、黄梯臂配灰紫扁踏板、黄碗带紫红火纹的车盘、红绿月牙翼挂白灯泡；座背后中鼓盖绿琉璃盔顶。不用方块拼：车盘、鼓楼、钟罩用车削，座椅是侧剖面挤出的玻璃钢桶座，压杠和扶手用管，腿和梯臂用收分方管。

- 骨骼：车盘是 `extremeSpin` 的第 1 根骨（`seatOf` 读它），姿态 `Rz(phi)·T(0, −(R−hOff), 0)·Ry(psi)`；梯臂第 2 根，只 `Rz(phi)`。
- 包络：车盘 + 骑手外沿 ≤ 4.1 m（A 字架离摆面 `SPIN_AZ` 5 m）；梯臂只在 z ±1.35 m 内。
- 座椅模板所有座共用（`owned = false`），每座桌面约 0.7k △、手机约 0.34k △；手机 12 座、车削段数 24。整盘桌面约 18.9k △、手机约 5.3k △；梯臂 + A 字架 + 翼灯桌面约 2.5k △。`body.test.mjs` 卡上限。
- 骑手握把 `SPIN_GRIP`（座位系 x ±0.2、y 座面 + 0.65、z +0.3）同时给 `body.ts` 画握把和 `rider.ts` 定手位，改一处两边一起动。

## 预算

站台陈设 + 不倒翁合并为 `root.userData.budget`（静态 DC / △），桌面 72 m / 手机 42 m 外整组隐藏；骑手是借来的玩家角色，不新增 DC。旧版 4 DC 着色器奇观（冠塔、彩灯翼、丝绸尾迹、星芒粒子）已撤，`uTime` 撞名问题随之消失。

## 验收

```sh
node --import tsx --test web/src/merryland/park/rides/china.spin/*.test.mjs
node --import tsx --test web/src/merryland/park/life/seated.test.mjs
npm run test:merryland
```

实机：`http://127.0.0.1:4194/?merryland=park&verify`，控制台看 `__mldSpin.spinState`（stage / tau / handsUp / handsS / maxDeg / shot / photos）。
