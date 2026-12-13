# 进场：加载阶段与失败文案

> 状态：现行
> 负责范围：从点「开始游览」或深链接进入，到玩家可操作之间的加载阶段、失败时的文案与重试入口
> 代码入口：`web/src/entry.ts`、`web/src/entry-trace.ts`、`web/src/main.ts`、`web/src/boot/`、`web/src/lib/entry-failure.ts`、`web/src/lib/gpu-probe.ts`、`web/src/ui/gl-lost.ts`、`web/src/shader-warmup.ts`
> 最后核对：2026-12-12

页面入口 `web/src/entry.ts` 把玩家送进世界：分阶段加载（清单 → 地标 → 首瓦片 → 可操作）、落地、着色器预热；失败时给一句话说明并允许重试。

## 怎么用

- 正常路径：`/` 标题页 →「开始游览」；深链接（分享、反馈视角、`?verify` 验收）直接进场。
- 失败路径：加载遮罩上出现一句文案和一个「重试」按钮；重试会写 `glol.retryMode` 到 sessionStorage 后刷页。
- 老内核（拿不到 WebGL 2）：`enter()` 在建加载遮罩之前就停住，弹出 `gl-lost` 同款卡片「当前浏览器版本过低 / 请更换浏览器后访问，推荐使用 Chrome / Edge / Firefox 浏览器访问」。`?verify` 验收页跳过这道拦截。
- 调试：`?verify` 下看 `traceMark('land')` / `landWarm'` 的耗时。

## 进场前的 WebGL 2 拦截（IDOK-1182）

three ≥ r163 只用 WebGL 2 渲染，Chrome < 105 一类老内核和部分老系统 WebView 拿不到 WebGL 2 上下文，首页能开、点了开始却连第一帧都画不出，而且没有任何提示。

- 判据：`web/src/lib/gpu-probe.ts` 的 `supportsWebGL2()`——建一次用完即弃的 canvas，`getContext('webgl2')` 是否为 null；结果缓存，同一页面只探一次，入口拦截、遥测和显卡引导共用同一份结论。
- `web/src/entry.ts` 的 `enter()` 在 `requireUser()` / `title.launch()` / `fullLoader()` 之前判定，命中就收起 `#boot`、露出标题页并弹 `showBrowserTooOld()`，不进入加载流程，也不再走「重试」文案。
- 卡片复用 `web/src/ui/gl-lost.ts` 的 `showRecoveryDialog`（`.gl-lost` 卡片），与「画面中断了」「物理引擎加载失败」同一套视觉；按钮「知道了」关闭后停在标题页。
- 文案 `OLD_BROWSER_MESSAGE` 定义在 `web/src/lib/entry-failure.ts`，与进场失败文案同源。
- 人工验收：临时把 `getContext('webgl2')` 打成返回 null（或按 `web/src/lib/gpu-probe.ts` 的单元测试桩改），确认弹窗出现、样式与 `gl-lost` 一致。

## 设计与接口

`web/src/lib/entry-failure.ts`：

- `landingFailureMessage(error: unknown): string` —— 失败文案的唯一出口，按顺序判定：
  1. 模块过期 / chunk 加载失败（`isChunkLoadError`）→ `CHUNK_FAILURE_MESSAGE`
  2. WebGL 不可用（`isWebGLUnavailable`）→ `WEBGL_FAILURE_MESSAGE`
  3. 世界包格式版本不兼容（`WorldFormatError`，见 [GL04 分块格式 · 格式版本](chunk-format.md#格式版本formatversion)）→ 原样透出（让玩家刷新页面）
  4. 街区数据（消息里含「街区」，含碰撞加载超时）→ 原样透出
  5. `JsonError`（服务端 4xx/5xx，文案里可能带「超时」）→ `NETWORK_FAILURE_MESSAGE`
  6. 超时（`timed out` / `timeout` / `超时`）→ `TIMEOUT_FAILURE_MESSAGE`
  7. 场景资源不可用（`isSceneResourceFailure`）→ `NETWORK_FAILURE_MESSAGE`
  8. 其它 → `GENERIC_FAILURE_MESSAGE`
- `isSceneResourceFailure(error)`：传输层失败直接复用 `lib/rapier-wasm.ts` 的 `isTransportFailure()`（`failed to fetch` / `load failed` / `network request failed` / `net::ERR_` / 连接被断），再加上「取回来了但不是资源」的几类——`HTTP 4xx/5xx`、`WASM returned HTML` / `unexpected HTML response`、`truncated response`、`empty response payload`、`payload too small`、`unexpected binary header`，以及 `JsonError`（网关 502/503/504）。
- 文案常量一并导出，测试与调用方按常量对齐；只有第 5、7 档才说「网络或场景资源不可用」。
- `isWebGLUnavailable` 也在这里定义；`web/src/ui/gl-lost.ts` 原样 re-export，原有引用点不变。

`web/src/entry-trace.ts`（IDOK-781 / IDOK-834）：

- `createEntryTrace(deps?)`：进场卡顿与阶段打点跟踪器（Chromium 用 `PerformanceObserver('longtask')`，Safari 回落 100 ms 心跳）。全量剔除 `document.visibilityState !== 'visible'` 期间的时长与跨越隐藏区间的长任务，切后台即丢弃活跃累计窗并在 `finishEntry()` 时暂停 `TAIL_MS`（8000 ms）尾窗计时；到达 `settled` 后快照 `elapsed` 冻结，`entryAgeMs()` 保留墙钟耗时供 WebGL 恢复看门狗判定。
- 阈值分档：`signalThresholdForPhase(phase)` 对入场前阶段维持 `SIGNAL_MS = 2000` ms，对 `POST_ENTRY_PHASES`（`loop` / `playable` / `settled`）提升至 `POST_ENTRY_SIGNAL_MS = 5000` ms，保留每阶段 `worst` 与信号候选不受 64 条展示压缩淘汰影响；`disposeEntryTrace()` 释放监听与定时器（供测试或重启切换使用）。

`web/src/shader-warmup.ts`（着色器预热）：

- `warmShaders(renderer, root, camera, scene, budget?, state?)`：在真实绘制的渲染状态里 `renderer.compile`，再按帧切片等驱动链接完、取 uniform，免得第一次绘制时同步链接。`state` 缺省取 `look/post.ts` 用 `setCompileState` 登记的显示状态；画到别处的（例如画进渲染目标）传自己的状态。
- `drawVariant(mesh)` / `warmProxy(mesh, material)`：程序键里由物体决定的部分（实例化与实例颜色、蒙皮、顶点颜色位数、切线、uv1–3、变形目标），以及编出同一程序的代理网格，用于逐个材质预热。
- `compileStateReady(renderer, timeoutMs)`：等 `look/post.ts` 登记显示状态，超时就按裸渲染器算（没有显示通道时它就是真实状态）。在登记之前编的程序没有色调映射，真实绘制用不上。
- 到达预热 `web/src/arrival-programs.ts` 在加载画面编好游戏中途才换上的材质：隧道顶棚和灯带（双面 MeshBasic / MeshStandard）、公交换灯与近处玻璃、线路涂装 / 贴花 / LED（`web/src/bus/warm-programs.ts`）。单人开局启动时只预载这个模块；真正编译在收尾加载（`finishLoading`）里，先等显示状态登记（最多 3 s），再等主循环画完一帧（阴影开关、IBL 环境贴图就位），程序键才和行驶中的绘制一致。这一步是一整段同步的 `renderer.compile`，加载画面要等它编完（手机档 4× CPU 降速约 0.8–1 s），换来落地后和行驶中这些材质不再在绘制时同步链接。
- 地标（`web/src/landmarks.ts`）：基础材质组照旧整组预热；淡入淡出变体和实例化变体改为每帧一个材质排队预热，快要开始淡入的地标插队，全部编好才允许淡入。

## 约束

- 游戏中途第一次出现的材质或变体要先进预热（到达预热或所属模块的分帧预热），否则第一次绘制时同步链接着色器，手机一帧 60–106 ms。
- 文案是给玩家的最后一句话：不写内部错误名，不指向会被加载遮罩挡住的控件（遮罩会拦住其后的按钮）。
- 只有真正的网络或资源失败才归咎网络；超时、显卡、模块过期各有各的说法。

## 验收

```sh
node --import tsx --test --test-name-pattern='landingFailureMessage' scripts/test-runtime-guards.mjs
node --import tsx --test scripts/test-entry-trace.mjs
node --import tsx --test scripts/test-gpu-probe.mjs   # supportsWebGL2 的判据与缓存
node --import tsx --test scripts/test-shader-warmup.mjs   # 预热排队、失去上下文、编译状态
```

每档都有用例：传输层失败与 `HTTP 503` / `WASM returned HTML` / `truncated response` / `JsonError(504)` 等资源失败 → 网络文案；`Landing timed out` / `加载超时` → 超时文案（反例，确认不被网络档吃掉）；chunk 过期不被网络分支抢走；WebGL；街区原样；TDZ 与未知错误 → 通用文案。
