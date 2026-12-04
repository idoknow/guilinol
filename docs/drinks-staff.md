# 奶茶店打工（走位制作）

> 状态：现行
> 负责范围：奶茶店员工玩法——上岗、五段走位制作、工钱结算
> 代码入口：`web/src/drinks/staff/`、`web/src/drinks/index.ts`
> 最后核对：2026-12-04

玩家在门口立牌应聘上岗后，到吧台后场按小票做饮品。每杯分五段：接单 → 取料 → 制作 → 出杯 → 交付。人物要真实走到每段对应的工位才能操作，手里拿着小票或杯子走过去，到位后做对应动作，画面和音效同步反馈。

## 怎么用

- 门口立牌按 `[F]` 应聘，吧台后场按 `[F]` 做茶（或点挂票）。
- 主键：PC `Space`，手机制作台右下朱印键。料格 `1`–`4`，倒掉按住 `5`，收台 `Esc`（PC 推 WASD 也会收台）。
- 人物不在当前工位时，制作台压暗、主键显示「走向 xx…」，人物自动走过去（远于 2.2 m 小跑），脚下亮一圈朱红地环；到位后镜头连同人物在 0.55 s 内转向台面。

| 段 | 工序（`CraftStage`） | 工位 | 人物动作 | 音效 |
|---|---|---|---|---|
| 接单 | `accept` | 收银台（x = −1.45） | 收银机吐票，右手捏票，按键撕下 | `order_chime` → `ticket_tear` |
| 取料 | `prep` | 加料台 | 捏票走过去，取杯落台；左右手交替铲料 | `cup_drop`、各料格音 |
| 制作 | `pour`、`finish` | 茶奶台 / 冰淇淋机 / 摇杯台 | 端杯走路；提壶倾倒、拉冰淇淋机手柄、双手摇杯、挤奶盖画圈 | `tea_pour` 等、`shaker_shake` |
| 出杯 | `seal` | 封口机 | 双手推杯、压杆 | `cup_seal`、`label_apply` |
| 交付 | `serve` | 取餐台（x = 2.35） | 端杯走到前台，双手扶杯，按键把杯推给顾客 | `cup_handoff`、`call_number` |

制作时退出室内自动第一人称，用第三人称看人物；收台后恢复。

## 设计与接口

- `choreo.ts`：纯逻辑。`resolveStaffWorkSpot(anchors, bench)` 给出当前工序的站点 `{id, label, x, z, faceYaw, cupSlot}`（shop-local 米制，`faceYaw` 0 = +Z 顾客侧）；`StaffStationPresence` 判定到位：≤ 0.32 m 到位，到位后 > 0.7 m 才算离开，走位超过 6 s 强制到位（被挡住也不会卡死）。
- 站立点：后场吧台 z = −2.5，前台 z = −1.1，都在走道内。前台两处朝向斜 45° 朝店堂中央（收银 +π/4、取餐 −π/4），因为正对台面时镜头碰撞射线擦到台面只剩 1.4 m，斜 45° 时 4.1–4.4 m。
- `craft.ts`：`CraftBenchSession.setAway(bool)`，走位中拒绝所有操作输入（计时照走），并松开正在按住的注液 / 点缀。`acceptTicket()` 是新的第一步。
- `shift.ts`：`setChoreography(enabled)`；开启时用玩家位置更新到位状态，关闭时（单测、没有步行器）每道工序直接判定到位。快照新增 `travel: StaffTravelState | null`。到达新工位时补一声 `cup_drop`。
- `controller.ts`：`locomotion` 端口（`DrinksStaffLocomotion`：`isAvailable / drive / release / getFacing / face`）。宿主 `drinks/index.ts` 用 `walker.drive / releaseDrive / face` 实现，方向从 shop-local 转世界。走位只在制作台打开时占用步行器，收台、暂停、卸载都会 `release`。
- `stage.ts`：3D 表现。走位地环、热敏小票（吐票 → 手持）、杯子（未取杯隐藏 → 手持 → 工位杯位 → 取餐台推出），人物姿势只改双臂、前臂、头，叠加在步行动画之后。头像骨架手臂绕 X 正向 = 前抬，文件里按负值书写、写入时取反。
- `hud.ts`：五段签条（`STAFF_PHASES`，`staffPhaseIndex` 把 `pour`/`finish` 合并为「制作」），接单面板显示小票，走位态 `data-travel="1"`。

## 约束

- 不新增动画循环，全部在 `drinks` 每帧更新里推进；新增 3D 物体只有一个地环和一张小票（4 个网格，0 光源）。
- 工钱和防刷规则不变（单杯 < 3.5 s 记 0 元、单班 ¥180 封顶）；走路时间计入单杯耗时。

## 验收

```sh
node --import tsx --test web/src/drinks/staff/staff.test.mjs
node --import tsx --test web/src/drinks/audio/audio.test.mjs
```

通过标准：全部通过；其中「IDOK-947 走位制作」用例走完整杯，验证未到位拒绝操作、离位重新上锁、超时强制到位、到位落杯与递杯音效。

浏览器验收（需私有覆盖层构建）：`?play&verify&mode=walk&flow=0&drinks`，`viewer.drinks.staff` 探针上岗、`openCraft`，逐段操作。2026-12-04 SwiftShader 实测一杯珍珠奶茶 5 次走位全部自然到位（到位距离 0.17–0.32 m，无超时），出 1 杯。
