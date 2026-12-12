# 权威快照二进制协议 v5

> 状态：现行
> 负责范围：服务端权威玩家快照的共享二进制编码、严格解码、字段布局、资源上限与版本策略
> 代码入口：`lib/snapshot-v5.mjs`、`lib/snapshot-v5.d.mts`、`scripts/snapshot-v5-test.mjs`
> 最后核对：2026-12-11

`encodeSnapshot(snapshot)` 把权威快照编码为 `Uint8Array`，`decodeSnapshot(bytes)` 严格还原快照。实现只使用 `Uint8Array`、`DataView`、`TextEncoder` 和 `TextDecoder`，Node 20 与浏览器均可运行，不依赖 `Buffer`。本模块仅定义 codec，尚未接入 AOI、WebSocket 或模拟主循环。

## API 与示例

```js
import {decodeSnapshot, encodeSnapshot} from './lib/snapshot-v5.mjs'

const bytes = encodeSnapshot({
  tick: 120,
  ackSeq: 65535,
  base: 119,
  full: false,
  players: [
    {id: '玩家-1', x: 110.25, y: 152.5, z: -63.75, yaw: 1.5, v: 2.25, grounded: true, mode: 'foot'},
  ],
})
const snapshot = decodeSnapshot(bytes)

const noInput = decodeSnapshot(encodeSnapshot({
  tick: 121, ackSeq: -1, base: 120, full: true, players: [],
}))
// noInput.ackSeq === -1；ackSeq 65535 是有效序号，不与“无输入”冲突。
```

- `tick`：当前权威模拟 tick，必须是 `0…Number.MAX_SAFE_INTEGER` 内的安全整数。
- `ackSeq`：最后处理的 uint16 输入序号，允许 `0…65535`；`-1` 表示尚未处理输入。其他数值、小数、字符串和非有限数均拒绝。
- `base`：本增量所依赖的快照基线版本，必须是 `0…Number.MAX_SAFE_INTEGER` 内的安全整数。发送方和接收方必须为每条快照流分别维护其单调性；无状态 codec 不跨帧保存或检查单调性，也不计算或应用增量。
- `full`：必须为 boolean。`true` 表示全量快照，`false` 表示相对 `base` 的增量。
- `players`：玩家行数组，顺序原样保留。每行字段为 `{id,x,y,z,yaw,v,grounded,mode}`；`x/y/z` 单位为 m，`yaw` 为 rad，`v` 为 m/s。五个数值字段必须是有限 `number`，编码为 f64，不做量化或静默截断。
- `removed`：可选的离场 ID 数组。只要提供该字段（包括空数组），就启用 flags bit2，并在玩家行之后编码 `u16le removalCount` 和连续的 `u8 idLength + UTF-8 id`；不提供则保持无扩展的旧二进制布局。新增行与离场 ID 不得重复，避免同帧加入与删除含义冲突。
- `decodeSnapshot` 接受 `Uint8Array`、其他 `ArrayBufferView` 或 `ArrayBuffer`，正确处理非零 `byteOffset`，返回新对象和新数组。

## 字节布局

所有多字节整数和浮点数均为小端序。固定头为 24 B：

| Offset | 大小 | 类型 | 字段 | 编码 / 含义 |
|---:|---:|---|---|---|
| 0 | 1 B | `u8` | `magic` | 固定 `0x53`（`S`），不同于输入 `0x49`、旧位置快照 `0x51`、车流 `0x54` |
| 1 | 1 B | `u8` | `version` | 固定 `5` |
| 2 | 1 B | bit mask | `flags` | bit0 = `full`；bit1 = `noAck`；bit2 = 存在 `removed` 扩展；bit3…7 必须为 0 |
| 3 | 1 B | `u8` | `reserved` | 固定 0 |
| 4 | 2 B | `u16le` | `ack` | `noAck=0` 时为 `0…65535`；`noAck=1` 时必须为 0，解码结果为 `ackSeq=-1` |
| 6 | 2 B | `u16le` | `count` | 玩家行数 `0…256` |
| 8 | 8 B | `f64le` | `tick` | 非负安全整数 |
| 16 | 8 B | `f64le` | `base` | 非负安全整数基线版本 |
| 24 | 变长 | rows | `players` | 连续 `count` 行，无对齐填充 |

例如，空玩家数组、增量、`ackSeq=65535` 的前 8 B 为 `53 05 00 00 ff ff 00 00`。空玩家数组、全量且无输入的前 8 B 为 `53 05 03 00 00 00 00 00`。

每行以其起始 offset 为 `r`，令 UTF-8 ID 字节数为 `N`：

| 相对 offset | 大小 | 类型 | 字段 | 编码 / 含义 |
|---:|---:|---|---|---|
| `r+0` | 1 B | `u8` | `idLength` | `N`，范围 `1…64` |
| `r+1` | `N` B | UTF-8 | `id` | 非空、严格 UTF-8；编码端还拒绝孤立 UTF-16 surrogate |
| `r+1+N` | 8 B | `f64le` | `x` | 有限数，m |
| `r+9+N` | 8 B | `f64le` | `y` | 有限数，m |
| `r+17+N` | 8 B | `f64le` | `z` | 有限数，m |
| `r+25+N` | 8 B | `f64le` | `yaw` | 有限数，rad |
| `r+33+N` | 8 B | `f64le` | `v` | 有限数，m/s |
| `r+41+N` | 1 B | `u8` enum | `grounded` | `0=false`、`1=true`；其他值拒绝 |
| `r+42+N` | 1 B | `u8` enum | `mode` | `0='foot'`；`1…255` 保留，v5 解码器拒绝未知值 |

单行长度为 `43+N` B。帧内 `id` 不得重复，ID 不做 Unicode 规范化或大小写折叠。离场 ID 与新增行共用去重集合，不能同帧既加入又删除。

## 离场扩展

flags bit2 置位时，所有玩家行之后是：

| Offset | 大小 | 类型 | 字段 | 编码 / 含义 |
|---:|---:|---|---|---|
| `e` | 2 B | `u16le` | `removalCount` | 离场 ID 数量，范围 `0…256` |
| `e+2` | N+1 B | bytes | `idLength + id` | 每项 ID 长度 `1…64`，严格 UTF-8，连续重复至全部 removed 项 |

如果未提供 `removed`，bit2 保持 0，不附加这两个计数字节。无扩展的数据仍可按同一 v5 解码；新客户端必须支持 bit2，旧客户端会把扩展帧作为未知 flags 拒绝，握手不能谎报兼容能力。

## 上限与严格拒绝

- 整帧最大 `16384` B（含帧头）；最多 `256` 行；单个 ID 最多 `64` 个 UTF-8 字节。三个上限同时生效，达到行数上限不代表可以超过帧长上限。
- 编码和解码都拒绝 NaN、Infinity、越界值、非法容器类型、空 ID、非法 UTF-8、重复 ID 和未知 `mode`。
- 解码拒绝错误魔数、非 v5 版本、未知 flags、非零保留字节、非规范的 `noAck`、错误长度、任何截断位置，以及帧尾任何多余字节（包括 0）。
- 解码不会 clamp 非法值、忽略多余数据、把缺失行当空行，或把未知枚举映射成 `foot`。错误以 `TypeError`、`RangeError` 或普通 `Error` 抛出；调用方应把网络上任何解码异常视为整帧无效。

## 版本策略

`magic` 用于二进制通道分帧，`version` 用于快照协议协商；二者与 `base` 的快照基线版本互不替代。不支持的版本必须整帧拒绝，不能按 v5 猜测解析。改变字段 offset、类型、flags 含义或全量 / 增量语义属于不兼容变更，必须提升版本并保留旧版本解码路径直到完成协商。

`mode` 是独立扩展枚举。新增模式前必须让收发两端都支持对应枚举，或通过能力协商避免向旧端发送；旧端遇到保留值会拒绝而不是降级成 `foot`。保留 flags 同理，不能在未协商时复用。

## 验收

```sh
node --test scripts/snapshot-v5-test.mjs
```

测试覆盖精确帧头、完整 `ackSeq` 域、全量 / 增量和空快照往返、Unicode 与非零视图偏移、所有标量边界、行数 / ID / 帧长上限、错误魔数 / 版本 / flags、每个截断位置、尾随字节、非法 UTF-8、重复 ID、非有限浮点、非法 `grounded` 和未知 `mode`。
