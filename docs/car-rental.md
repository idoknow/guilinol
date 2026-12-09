# 路边租车

> 状态：现行
> 负责范围：街边停着的可开车辆在闯荡模式下收费租用（¥8 一次）、互动提示、车顶「租车 ¥8」地点提示
> 代码入口：`web/src/walk/car-rental.ts`、`web/src/walk/vehicles.ts`、`web/src/walk/interact-arbiter.ts`、`web/src/game/commerce.ts`
> 最后核对：2026-12-08

世界包 `rides` 里的路边汽车（`cars` 行）原来走过去按 `F` 就能开走。闯荡模式（有钱包）下改成先付 ¥8 租下再开；观光模式没有钱包，照旧直接开。

## 怎么用

- 步行靠近路边汽车：最近的 4 辆（32 m 内，22 m 外渐隐）车顶飘一块深色圆角小牌「租车 ¥8」；自己租着的那辆显示「我租的车」（绿点）。只在闯荡模式、步行时显示。
- 走到车旁，底部互动按钮显示「租车开走（¥8）」；按 `F`（手机点按钮）扣 ¥8 上车，提示「已付 ¥8 租下这辆车 · 下车后回来接着开不再收费」。
- 余额不足：不上车，提示「余额不足（租车需 ¥8）…」，不扣钱。
- 一次只租一辆：租着的车下车后回来再开不收费（按钮显示「开车」，车顶牌「我租的车」）；租了另一辆，之前那辆就要重新付费。刷新页面后租约不保留。
- GM 车等非世界包车辆（没有 `spawnCoordKey` 或带 `gmVid`）不收费。
- 碰撞体积（IDOK-1226）：路边停放的汽车、电动车 / 自行车都有碰撞 `Solid`，步行不能穿过去（`walk/vehicles.ts` 的 `store()` 按车型注册；滑行中的两轮车除外）。倒地的车高度降到 `.5m`，可以跳越。停放入格、倒地车转标记时先注销旧碰撞把手，避免留下幽灵体积。

## 设计与接口

- `createCarRental(parent)`（`car-rental.ts`）：`prompt(car, solo)` 互动文案、`paid(car)` 是否已租/免租、`rent(car, solo)` 需要时扣费（失败弹提示并返回 `false`，车辆系统不上车）、`note(car, distance)` + `tags(show)` 由 `vehicles.ts` 每帧邻近扫描调用，挂牌。
- 租约：`rent` 成功后在车辆记录的 `userData.rentalSession` 写本次租约键，记录在「下车 → 停回分块 → 再上车」之间原样带着；当前租约键只有一个，租新车时替换。
- 收费：`commerce.rentRoadsideCar({sessionKey, feeYuan})`，与共享电动车解锁同一套原子扣款（`applyFine`，流水 `kind: 'fine'`、`refId: 'car_rental'`，幂等键 `car_rental:<租约键>`，只含 `[\w.:-]`），经 `/api/economy/settle` 由服务端裁定。
- 互动仲裁（`interact-arbiter.ts`）：车辆候选的 `alreadyUnlocked` 对汽车表示「已租或免租」，闯荡模式下未租显示「租车开走（¥8）」。

## 约束

- 车顶牌最多 4 个 `Sprite`（共用 2 张 256×80 画布贴图），只在附近有可租车时出现：最多多 4 个 draw call。
- `vehicles.ts` 超过 1500 行，租车逻辑都在 `car-rental.ts`，`vehicles.ts` 只有几处单行调用（行数不变）。
- 验收脚本（`?verify`，不带 `play=solo`）跑在观光模式，按钮仍是「开车」。

## 验收

```sh
npm run test:unit
npm run lint
```

浏览器里：`?play=solo` 进闯荡模式，走到路边汽车旁，看到车顶「租车 ¥8」和按钮「租车开走（¥8）」；按 `F` 后余额少 ¥8、上车；下车再上不扣钱；余额 < ¥8 时不上车。
