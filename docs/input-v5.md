# 输入二进制协议 v5

> 状态：现行
> 负责范围：输入帧的无坐标二进制编码、严格解码，以及每个连接的 uint16 序号去重窗口
> 代码入口：`lib/input-v5.mjs`、`lib/input-v5.d.mts`、`scripts/input-v5-test.mjs`
> 最后核对：2026-12-11

`encodeInput(frame)` 把控制输入编码为 `Uint8Array`，`decodeInput(bytes)` 严格还原控制输入。协议只承载输入意图，不承载世界坐标、位置、速度或时间戳。普通帧固定 12 B，带车载扩展的帧固定 19 B；所有多字节整数均为小端序。

## 字段表

普通帧（12 B）：

| Offset | 大小 | 类型 | 字段 | 编码范围 / 含义 |
|---:|---:|---|---|---|
| 0 | 1 B | `u8` | `magic` | 固定 `0x49`（`I`），不同于位置快照 `0x51` 和车流帧 `0x54` |
| 1 | 1 B | `u8` | `version` | 固定 `5` |
| 2 | 2 B | `u16le` | `seq` | `0…65535` |
| 4 | 1 B | `u8` | `kind` | `0` 普通、`1` 车载；其余位必须为零 |
| 5 | 3 B | `i12` × 2 | `ax`, `az` | 24-bit 小端字：低 12 位 `ax`，高 12 位 `az`；各为二补数 |
| 8 | 2 B | `u16le` | `yaw` | 把 `[-π, π)` 映射到 `0…65535` |
| 10 | 2 B | `u16le` | `buttons` | `0…65535` 位掩码 |

车载扩展在普通头之后追加 7 B，且 offset 4 的 `kind` 必须为 `1`：

| Offset | 大小 | 类型 | 字段 | 编码范围 / 含义 |
|---:|---:|---|---|---|
| 12 | 1 B | `u8` | `extension` | 固定 `1` |
| 13 | 2 B | `i16le` | `vehicle.steer` | `[-1, 1]` |
| 14 | 1 B | `u8` | `vehicle.throttle` | `[0, 1]` |
| 15 | 1 B | `u8` | `vehicle.brake` | `[0, 1]` |
| 16 | 2 B | `u16le` | `vehicle.flags` | `0…65535` 位掩码 |

所有必需字段均包含在上述长度内，没有删字段或借用 `seq` / `buttons` / `vehicle.flags` 的位。车载标志位于普通头中，因此车载帧被截成 12 B 时也会报截断，而不会误当成普通输入。

## 数值量化

- `ax`、`az`、`vehicle.steer` 在编码前必须是有限 `number` 且在 `[-1, 1]` 内。负值分别按负端点 `-2048` / `-32768` 量化，非负值分别按正端点 `2047` / `32767` 量化；解码使用同一不对称比例，两个端点都可精确还原。
- `vehicle.throttle`、`vehicle.brake` 必须是有限 `number` 且在 `[0, 1]` 内，按 `round(value × 255)` 编码。
- `yaw` 单位是 rad，必须是有限 `number`。任意有限角度先规范到 `[-π, π)`，再四舍五入为 16 bit；`π` 与 `-π` 是同一方向。解码结果始终位于 `[-π, π)`。
- `seq`、`buttons`、`vehicle.flags` 必须是 `0…65535` 的整数。编码不会把 NaN、Infinity、字符串、小数或越界数值截断成看似合法的数据。

量化误差上界：`ax` / `az` 约 `0.000489`，`vehicle.steer` 约 `0.0000306`，`throttle` / `brake` 约 `0.001962`，`yaw` 约 `0.0000960 rad`。

## API 与错误

```js
import {
  createInputSequenceWindow,
  acceptInputSequence,
  decodeInput,
  encodeInput,
  uint16SeqDelta,
} from './lib/input-v5.mjs'

const bytes = encodeInput({seq: 65535, ax: 0, az: 1, yaw: 0, buttons: 0})
const frame = decodeInput(bytes) // 不含 vehicle 属性

const window = createInputSequenceWindow(64)
if (acceptInputSequence(window, frame.seq)) {
  // 每个 seq 至多进入模拟一次。
}
```

- `encodeInput(frame)` 返回新分配的 `Uint8Array`；`frame.vehicle` 省略或等于 `undefined` 时输出普通帧。
- `decodeInput(bytes)` 接受 `Uint8Array`（包括非零 `byteOffset` 的视图）或 `ArrayBuffer`，返回新对象。`ArrayBuffer` 视图中的额外字节不会被忽略。
- `uint16SeqDelta(from, to)` 返回 `(to - from) mod 65536`，范围 `0…65535`；例如 `65535 → 0` 为 `1`，`0 → 65535` 为 `65535`。
- `createInputSequenceWindow(size = 64)` 创建一个连接私有的接收窗口，`size` 必须是 `1…32768` 的整数。
- `acceptInputSequence(window, seq)` 对首次见到的窗口内序号返回 `true`；重复、过旧序号返回 `false`。无效序号或伪造窗口抛错。

错误为 `InputV5Error`，带稳定的 `code`：

| `code` | 情况 |
|---|---|
| `type` | 容器、字段或窗口类型错误 |
| `range` | 数值非有限、非整数或超出字段范围；窗口大小越界 |
| `magic` | magic 不是 `0x49` |
| `version` | version 不是 `5` |
| `flags` | kind / 保留位不是协议允许值 |
| `extension` | 车载扩展标记不是 `1` |
| `truncated` | 比 kind 所声明的帧长短，包括车载帧截成 12 B |
| `trailing` | 比 kind 所声明的帧长，含任何多余字节 |

解码器先检查帧头和精确长度，再读取字段；不会 Clamp 非法编码，也不会返回 NaN / Infinity。所有整数位组合映射到有限且范围内的控制值，非法 kind、扩展标记和长度直接拒绝。

## 序号与重放策略

窗口以“绝对回绕代数”保存最近序号，而不是只保存 16 bit 值，因此完整回绕后不会把新一圈误判为旧一圈。令 `delta = uint16SeqDelta(newest, seq)`：

1. `delta = 0`：当前最新序号的重放，拒绝。
2. `1 ≤ delta < 32768`：较新序号，接受并推进 newest。
3. `32768 ≤ delta ≤ 65535`：按旧序号处理，年龄为 `65536 - delta`；年龄 `≥ size` 拒绝，否则仅在未见过时接受。`delta = 32768` 方向有歧义，且年龄不小于任何合法窗口大小，所以拒绝。

乱序只允许在 newest 之后的 `size - 1` 个序号内补收。接受操作先把序号写入环状窗口再返回 `true`，同一序号永远至多成功一次。模拟层必须在每次固定步进前调用 `acceptInputSequence`，返回 `false` 时不得推进该输入对应的移动；重连必须新建窗口，不能跨连接共享。

此机制防止同一连接内重放增加移动次数，但不替代消息认证、传输加密或服务端速度 / 加速度约束；攻击者仍可能伪造尚未使用的序号，所以物理内核必须独立限制每个固定步的最大位移。

## 验收

```sh
node --test scripts/input-v5-test.mjs
```

覆盖精确字节布局、12 B / 19 B 长度、端点与回绕往返、NaN / Infinity / 越界值、错误 magic / version / kind / 扩展、所有截断位置、多余字节、非零视图偏移，以及重复 / 乱序 / 过旧 / 回绕序号和“重放不增加模拟步数”。
