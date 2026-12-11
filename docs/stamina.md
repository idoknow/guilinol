# 跑步体力

> 状态：现行
> 负责范围：步行冲刺的体力消耗、力竭锁止与回充数值，以及左下「体力匣」HUD
> 代码入口：`web/src/walk/stamina.ts`、`web/src/combat/stamina-hud.ts`、`web/src/combat/combat.css`、`web/src/walk/tick.ts`、`web/src/walk/tick-present.ts`、`web/src/walk/walker-api.ts`
> 最后核对：2026-12-10

步行时按住 `Shift`（触屏把摇杆推到底）就是冲刺。体力只有一段：有体力就全速跑，中途不降速；体力用完才力竭，回到走路速度，回充到一定量后自动解锁。HUD 是气血匣旁边的一条体力槽。

## 怎么用

| 情况 | 结果 |
|---|---|
| 冲刺 | 全速 9 m/s（32.4 km/h），满体力可连续跑 40 s（约 360 m） |
| 体力用完 | 力竭：降到走路速度 1.65 m/s，冲刺锁止 |
| 力竭后解锁 | 体力回到 8 s（20 %）：站着约 1.5 s，边走边回约 2.1 s |
| 停止冲刺后回充 | 先等 0.5 s，然后站着 8 s/s（空到满 5.5 s）、走路 5 s/s（空到满 8.5 s） |
| 骑车、开车、坐船、坐公交、无人机、倒地、蹲下 | 不耗体力，按站立速度回充 |
| 原地按住 `Shift` 不动 | 不耗体力 |

七星公园亭椅小憩调用 `walker.stamina.recover()` 直接回满（见 [七星公园](qixing-park.md)）。

## 设计与接口

数值都在 `web/src/walk/stamina.ts` 顶部常量，单位是「秒体力」（全速冲刺 1 s 耗 1 s）：

| 常量 | 值 | 含义 |
|---|---|---|
| `STAMINA_MAX_SEC` | 40 | 满体力 |
| `STAMINA_DRAIN_RATE` | 1 /s | 冲刺消耗 |
| `STAMINA_REGEN_DELAY_SEC` | 0.5 s | 停跑后开始回充前的等待 |
| `STAMINA_REGEN_RATE_IDLE` | 8 /s | 站立或非步行时回充 |
| `STAMINA_REGEN_RATE_WALK` | 5 /s | 走路时回充 |
| `STAMINA_RESTART_MIN_SEC` | 8 s | 力竭后解锁冲刺的门槛，防止按住冲刺键时走跑来回抖 |
| `STAMINA_LOW_RATIO` | 0.25 | HUD「偏低」提醒线，只改颜色，不降速 |

`createStaminaController(overrides?)` 返回控制器：

- `step(dt, {onFoot, wantsRun, moving, walking?, canRegen?})`：每帧推进，返回 `StaminaSnapshot`；
- `resolveRunSpeed(wantsRun)`：`{running, speedMs, tier, multiplier}`，能跑时 `speedMs` 就是 `runSpeed`；
- `reset()` / `setValue(sec, exhausted?)`。

`StaminaSnapshot` 字段：`value`、`max`、`ratio`、`tier`（`1` 能冲刺 / `0` 空或力竭锁止）、`speedMultiplier`（1 / 0）、`speedMs`、`draining`、`recovering`、`exhausted`、`canRun`、`low`、`phase`（`full | draining | delay | recovering | exhausted`）、`regenDelay`。

- 体力由 `walker`（`player` 拥有者）持有；别的系统只能经 `walker.stamina.recover()` 改它。
- `walk/tick.ts` 每帧 step 后派发 `walk:stamina` 事件（`detail` 是快照）；`combat/stamina-hud.ts` 订阅它更新 HUD，只写变了的属性。
- 游泳的自由泳冲刺经 `canSprint` 读同一份体力（见 [游泳系统](swimming.md)）。

体力匣 DOM（`.cb-st`，在 `.cb-vitals` 里紧挨气血匣）：

- `--st`：剩余比例 0..1，体力槽按它从右往左缩；
- `aria-valuenow` 剩余秒数（向上取整），`aria-valuetext` 为 `充足` / `偏低` / `力竭恢复中`；
- `data-stamina-tier|phase|exhausted|draining|recovering|low`，布尔值写 `1` / `0`。平时青玉色，`low` 转赭黄，力竭时匣面转朱砂。

`?verify` 下另有 `walker.stamina.setValue(sec, exhausted?)`、`reset()`、`setUnlimited(on)`，回归脚本用 `setUnlimited(true)` 排除体力干扰。

## 约束

- 体力匣宽度与旧三格版一致（桌面 66 px、竖屏 34 px、横屏 40 px 槽宽），不改 `.cb-vitals` 的定位和避让。
- 上车、倒地、无人机遥控、直升机乘客时体力匣隐藏。
- 体力目前在主循环 present 阶段按帧推进（帧长夹到 ≤ 0.12 s），尚未挪进 `fixedUpdate`。

## 验收

```sh
npm run test:unit
```

其中 `web/src/walk/stamina.test.mjs` 与 `web/src/combat/stamina-hud.test.mjs` 检查：满体力全速跑 40 s 且全程 9 m/s；剩 10 s 出现偏低提醒；力竭解锁站立 1.5 s / 走路 2.1 s；空到满站立 5.5 s / 走路 8.5 s；HUD 全程耗尽只切一次档、读数每秒写一次。
