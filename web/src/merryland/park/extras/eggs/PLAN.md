# 园区小惊喜合集（extra.eggs）

全园公共彩蛋，一个插件管五个；各乘坐项目自己的彩蛋归各项目会话。

## 点位（园区局部坐标）

全部离 MLD_SITES 围合、排队线、项目出入口、集印 / 合影点 ≥ 4 m，不压园路（离路缘 ≥ 件半径 + 0.9 m）。候选脚本与地图在 `/Users/pan-work/z-rubbish/mld-x-eggs/`（cand.mts / map.png）。

| 彩蛋 | 位置 | 说明 |
|---|---|---|
| 1 吉祥物偶遇 | 园路巡游（家在钟楼前 137, 247.5） | 走园路图，避开渡船 / 排队 / 台阶边；55% 目的地取玩家 25–80 m 环带 |
| 2 钟楼整点 | 145, 241.5（大门片区，入园主路旁） | 面朝最近园路；半径 3.2 m 圆形碰撞 |
| 3 锦鲤喂食 | 142, 121.5 起找（中华区湖岸） | 运行时按 isWater 找朝水方向，木台吸到岸线、前沿悬出水面 ≈ 1 m；鱼在台前 4.5–12 m 水面 |
| 4 夜场烟花 | 湖心 136, 152.5（离岸 ≈ 20 m、离园路 ≈ 30 m） | 只放点精灵，不建发射台 |
| 5 隐藏印章 | 170.5, 169.5 中华 · −74, −78 曼陀罗 · 167.5, −84 梦幻 | 角落、离路 3.5–16 m；每枚给下一枚线索 |

## 预算（五个合计）

守则：桌面 ≤ 3 DC / 10k △，移动 ≤ 2 DC / 4k △。

- 场景件全进一份 CPU 合批动态网格（batch.ts）：**1 DC**。只把玩家显示半径（桌面 70 m / 移动 40 m）内的件紧排进缓冲、drawRange 截断，远处彩蛋不占三角形。
- 夜场烟花：一组 `THREE.Points`（kit 的 glowMaterial，加色点精灵）：夜里开场、玩家在视距内才可见，**1 DC**，0 △。
- 合计最多 2 DC；三角形按显示半径内件数，实测最坏（钟楼 + 皮索同屏）桌面 2324 △、移动 1808 △；锦鲤台 + 鱼群桌面 ≈ 1.1k、移动 ≈ 0.5k。

## 复用（只读引用，不改）

- 皮索几何：`park/life/mesh.ts` 的 `mascotGeometry()`，按肢码拆 5 件 CPU 摆姿态（与人流吉祥物同款外形）。
- 合影：`player.enterPhoto(frame)`，退出交给 `park/play/session.ts`（F / Esc / 走动）。
- 印章持久化：`park/play/stamps.ts` 的 `createStampBook`（独立键 `mld.eggs.seals.v1`，不混进 22 印）。
- 奖券 / 成就：`park/play/glol-link.ts` 的 `createLocalLink`。
- 夜光：`kit.ts` 的 `glowMaterial`；时刻 `look/time` 的 `env.hour` / `env.night`。

## 文件

- `logic.ts` L0：点位、预算、状态机、时刻表、线索（`logic.test.mjs` 单测）
- `batch.ts` L1：CPU 合批器
- `mascot.ts` L1：彩蛋 1 吉祥物偶遇
- `clock.ts` L1：彩蛋 2 钟楼整点
- `koi.ts` L1：彩蛋 3 锦鲤喂食
- `fireworks.ts` L1：彩蛋 4 夜场烟花（独立 Points）
- `seals.ts` L1：彩蛋 5 隐藏印章
- `index.ts`：挂载、HUD / F 链、`?verify` 探针 `globalThis.__mldEggs`
