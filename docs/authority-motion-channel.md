# 联机运动通道：可靠状态 + 关键帧 + 可丢样本

> 状态：草案
> 负责范围：权威联机的运动通道分层——可靠状态/关键帧、可丢运动样本、客户端逐实体播放头。
> 代码入口：`web/src/net-motion.ts`、`web/src/net-motion.test.mjs`
> 最后核对：2026-12-11

## 为什么换

现有 v5 快照把“世界状态”和“每帧运动”放在同一条可靠 WebSocket 上：丢一帧就要等重发，客户端要么停顿要么回拉，密集场景下带宽和延迟一起顶到上限。参考同类产品的成熟做法，把两者拆开：

1. **可靠通道**只管“世界长什么样”：tick、实体 base、per-entity version、关键帧名单。
2. **运动通道**只管“它现在在哪”：高频、小包、**可丢可迟到**，过期直接扔，不回放。
3. **客户端**按实体维护轨道：版本变了/收到关键帧 → 以新基线重建；否则在相邻样本间插值，每个实体独立播放头。

结果是：丢运动样本只影响平滑度，不影响状态正确性；状态一旦错乱，关键帧立刻兜底，而不是让玩家看角色瞬移或橡皮筋。

## 数据模型

- `applyState({tick, bases, versions, keyframes})`：可靠帧。`bases` 中缺席的实体视为离场；`versions` 变化或 `keyframes` 命中时清空该实体的旧样本（旧样本属于旧基线，绝不跨版本插值）。
- `applySamples([{id, tick, x, y, z, yaw, v}])`：可丢帧。超过 `ttlMs`（默认 1500ms）、重复 tick、未知实体一律拒绝并计数。
- `sample(id, nowMs, delayMs)`：逐实体播放头，在相邻样本间线性插值，yaw 走最短弧；样本不足时停在最新样本，**不外推**。
- 统计：`accepted / expired / rejected / keyframes / resets / removed`，用来判断“是网络丢了，还是服务端没发”。

## 线上格式

| 帧 | magic | 内容 |
|---|---|---|
| 状态/快照 | `0x53` | tick、base、full/delta、逐实体行与离场（现有 v5） |
| 运动样本 | `0x56` | tick、keyframe 标志、逐实体 `x/y/z/yaw/v`（f32，可整帧丢弃） |

服务端默认每 2 个 tick（100ms）发一帧 `0x56`，每 40 个 tick（2s）标一次关键帧；
只有 join 时声明 `motion5` 的客户端才会收到。客户端迟到样本按 TTL 丢弃，绝不回放。

## 传输载体（分两步，不一次赌死）

1. **现在**：继续用可靠 WebSocket 承载两类帧。运动帧只是更小、更频繁，客户端仍按 TTL 丢弃迟到样本 —— 丢包语义由“应用层样本过期”实现。
2. **之后**：在同一份数据模型上加 datagram 通道（WebTransport / WebRTC data channel）。只有在能力协商成功时启用，失败永久回落 WS；UDP 端口、证书、CDN 支持需要单独的基础设施批准，不作为上线前提。

## 与 v5 的兼容

- v5 快照可以无损映射成 state 帧：`players` → `bases`，每次全量 `version+1`；`removed` → 缺席。
- 服务端在 v5 客户端上继续发原快照；新客户端才订阅运动帧。
- 关键帧 = 周期性全量 base（默认每 2s 或跨区/重连时强制），保证任何时刻都能重建。

## 统一移动实现（进行中）

客户端预测最终要跑 `lib/sim` 的同一份 locomotion，而不是 `walk/` 里另一套控制器。前置验证已完成：
`scripts/test-authority-adopted.mjs` 证明 **adopted 模式**（复用真实 Walker 的 world/body/capsule/controller）
与自建世界走同一段输入的位移误差 < 0.02m。剩下的接线是让 `authority-client-adapter` 在权威模式下：
用 `createSimulation({physicsWorld: ctx.sim.world, body, capsule, controller, groundSurface})` 建立共享模拟，
把预测检查点换成 `sim.snapshot()`，`present()` 只负责呈现；legacy 路径完全不动。

## 验收

- 单测：`node --test web/src/net-motion.test.mjs`（版本重建、关键帧、TTL、重复、容量、逐实体播放头、最短弧 yaw）。
- 真实 WS：两人互见 + 运动帧推进（已有 `rt/authority/e2e-ws-test.mjs`，双人用例在 AOI 基线握手后启用）。
- 弱网：20% 运动样本丢弃时，位置不倒退、不瞬移，只能靠关键帧恢复；记录 `expired/recoveries`。
- 带宽：100 人密集场景下运动通道字节数 / 人 / 秒，与 v5 全量快照对比。

## 不做

- 不在本阶段引入 UDP/WebTransport 依赖；不复制任何外部实现，只沿用公开的插值/过期/关键帧思路。
- 不用客户端坐标做权威状态；运动帧仍来自服务端模拟结果。
