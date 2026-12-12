# 三多路三轮车行

> 状态：现行
> 负责范围：三多路商用三轮车行（场景、租车 / 还车、押金与没收、租约看门狗、倒计时）和租来的电动三轮（载具、联机外观）
> 代码入口：`web/src/stall/rental/`、`web/src/stall/trike/`、`web/src/stall/index.ts`、`web/src/stall/ui/`
> 最后核对：2026-12-12

单机钱包模式下，玩家到三多路的三轮车行租一辆商用电动三轮（后斗就是餐车），付「租金 + 押金」骑走，到点回来还车退押金；超时不还或车丢了，押金没收、车拖回车行。租来的车用来摆摊，见 [摆摊底座](stall.md)。

## 怎么用

- 位置：三多路南侧，田源米粉往东约 55 m，大楼东端和南向支路之间的转角空地（世界坐标约 x −1082、z −24）。临街蓝彩钢瓦铁皮棚：灯箱「三轮车行」、两辆待租三轮、集装箱收银窗口（价目牌、押金单）、维修角、A 字黑板、棚下最东一格黄框交车位。
- 租车：走到集装箱窗口前，[F]「租三轮车」→ 押金单弹层（租金、押金、合计）→ [F] / 点「付 ¥120 租车」。车出现在黄框交车位，按 [F]「骑三轮车」上车。
- 还车：把车停进黄框（离交车位中心 ≤ 4.2 m），下车，到窗口 [F]「还车 · 退押金」。
- 倒计时：租约进行中，右上余额左边显示「三轮 还剩 m:ss」，到点后变成「超时 m:ss」（警示色）。
- 只在单机（有钱包）模式出现柜台互动；漫游模式不显示。
- 新手教学 CG：第一次走到柜台 13 m 内（还没租过车、没骑车）自动播一段约 29 秒的镜头，上下黑边 + 字幕：车行全景 → 价目牌（租金、押金、超时没收）→ 门前演示车翻开后斗变酸嘢摊（下车按 F 出摊）→ 客人一侧近景看五只坛子（做单六步）→ 街上人流（傍晚和晚上客人最多、学校门口不能摆）→ 柜台「按 F 租车」。右上「跳过」或 Esc 随时结束；看过记在本机（`glol.stall.tutor.v1` 的 `rental-cg`），不再播。`?verify` / `?replay` 下不自动播。播放期间城市 HUD 让路（`data-shop-open`）。地址加 `?tutor=reset` 清掉本机新手记号，CG 和各摊种的教学单再来一遍（租着车也播）。

| 项目 | 数值 |
|---|---|
| 租金 | ¥20 / 30 分钟（真实时间） |
| 押金 | ¥100，按时还车全退 |
| 宽限 | 到点后 5 分钟内还车仍全退 |
| 超时没收 | 到点 + 5 分钟仍未还：押金没收，车拖回车行 |
| 丢车提醒 | 车不在交车位、人没骑、离车 > 150 m |
| 丢车没收 | 离车 > 300 m 持续 120 s：押金没收，车拖回车行 |

数值在 `web/src/stall/rental/lease.ts`，价目牌、黑板、押金单的字都从这里读。

## 设计与接口

- 租约存档：`glol.save.v1` 的 `stall` 块（`web/src/stall/save-block.ts`）。`lease = {id, startAt, dueAt, rent, deposit, state: 'active'|'returned'|'forfeited', endAt}`，另记累计 `leases`、`forfeits`。时间用 `Date.now()`（真实时间），刷新页面租约不丢，车拖回交车位。
- 扣款与退款（`web/src/stall/rental/wallet.ts`）：租车记两笔 `service`：`trike_rent:<leaseId>` −20、`trike_deposit:<leaseId>` −100，先 `persistSaveSync` 再 `commitWalletBalance`。还车记 `refund`：`trike_deposit:<leaseId>` +100，幂等键 `trike:<id>:refund`。服务端按 `lib/economy.ts` 的 `CLIENT_REFUND_SOURCES`（含 `trike_deposit`）放行，退款额不超过同 refId 已扣的押金。没收不记账（押金已扣），只把租约标 `forfeited`。
- 看门狗（`web/src/stall/rental/desk.ts`，每 0.5 s）：先从存档重读租约（登录换档、云存档同步会整份换掉存档，柜台不能只认建好时读的那张）；按 F 时也先对齐，早过了宽限还挂着的旧租约当场没收，再弹租车单；存档里还有没还的车时租车提示「先停回棚下黄框还车」。剩 5 分钟、剩 1 分钟、到点各提醒一次；过宽限没收；丢车按 `lostStep` 计时。骑着车时被没收，下车后再拖回。
- 三轮载具（`web/src/stall/trike/`）：沿用 `'bike'` 载具，`userData.trike = true`、涂装 `paint = 12`（`TRIKE_PAINT`）、`ownership = 'test_ride'`（不收共享车解锁费、不进车库）。手感 `mods = {upright: true, accelMul: 0.82, drainMul: 0.3}`：`upright` 让 `walk/ride.ts` 不侧倾、不自动摔车，`walk/tuning.ts` 封顶 28 km/h、不能翘头。车放进停车格（`placeLooseBike` / `removeLooseBike`），碰撞半宽 0.62 m、半长 1.25 m。
- 后斗：`web/src/stall/trike/model.ts` 画车身和不锈钢玻璃餐车，`fleet.ts` 在租来的车上挂摆摊挂点 `StallRig`（`fleet.rig`），出摊时底座往上面装雨棚、招牌和摊种道具，见 [摆摊底座](stall.md)。
- 路边电驴：`web/src/batch.ts` 的 `isExcludedParkedBike` 加了 `inRentalFrontage`（`rental/site.ts`），城市生成的路边电驴不摆在车行门前。
- 出摊期间车模 `userData.noHint = true`，`walk/vehicles.ts` 不在它脚下画「可骑车」提示圈；收摊恢复。
- 联机：本地广播 `vp = 12`；远端（`web/src/net-players.ts`、`web/src/carpool/index.ts`）`bike` 且 `vp ≥ 12` 时画三轮模型，活动描述为「三轮车」。
- F 键：`walk/interaction.ts` 把柜台候选 `ctx.stall.candidate()` 排在其他店铺候选之后，`rawLabel` 让仲裁器直接用「租三轮车」「还车 · 退押金」做标签；`onOpenShop('stall_trike_rental')` 交给 `ctx.stall.interact()`。
- 弹层：`web/src/stall/ui/sheet.ts` 的 `confirmSheet()`，原生 `<dialog>` 模态（自动挡住步行输入和 Esc 菜单），F / 回车确认、Esc 取消，触屏按钮 ≥ 48 px。
- 教学 CG（`web/src/stall/rental/intro.ts`）：一个 `PlayModule`（组 `stall-intro`），`update` 里按镜头表写相机，`stall.cameraLocked()` 为真时 follow 让路；模态 `<dialog>` 挡输入；开场和收尾各压 0.35 s 黑场，黑场里把镜头还给 follow。演示车是临时的 `createTrikeMesh` + `createStallRig` + 酸嘢 `buildProps({remote: true})`，没有碰撞，演完 dispose。验收口：`window.stall.debugIntro()` 马上播（不管看没看过），返回的对象 `seek(n, k)` 跳到第 n 镜第 k 秒、`skip()` 结束。
- 场景：`web/src/stall/rental/shed.ts` 合并成 5 个网格（车身、玻璃、灯箱、字面、夜灯）+ 1 个地面光斑；字面用 1024² 画布图集（`atlas.ts`）。进入 320 m 才建，260 m 外整组隐藏并撤碰撞体。夜里灯泡和灯箱随 `env.night` 变亮。

## 约束

- 选址不占三多路车行道、非机动车道和盲道，不挡田源米粉门面。
- 车只在单机钱包模式租得到；漫游模式不出现柜台互动。
- 押金退款必须走 `refund` + `CLIENT_REFUND_SOURCES`，不能用 `fine` 或奖励规则。

## 验收

```sh
npx tsc -p web --noEmit
npm run test:save
npm run test:unit
npm run verify:ride
node scripts/verify-stall-lease.mjs   # 存档被整份换掉后柜台认出新租约；超宽限的旧租约当场没收、押金不退
```

实机：`/?play=solo&verify` 下 `window.stall.probe()` 返回 `{groundY, lease, trike}`；走到车行窗口按 F 租车、骑走、停回黄框还车，余额先 −120 再 +100。教学 CG：`window.stall.debugIntro()` 播放，逐镜 `seek(n, k)` 截图看机位和字幕，`skip()` 后 `stall.cameraLocked()` 为 false、`dialog.stall-cg` 已移除。
