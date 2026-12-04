# 三条路线的性能门禁

> 状态：现行
> 负责范围：三条性能路线的采集、基线比较、PR 报告和真机校准
> 代码入口：`scripts/perf-gate/`、`web/src/traffic/index.ts`
> 最后核对：2026-12-04

## 基准路线

每条路线在清空站点数据的新页面中运行。种子为 926，游戏时间为 17:00，采样 30 秒。十字街从东南侧步行，解放桥西侧从停放的轿车开始驾驶并开启街面交通，飞行从 overview 预设向前。记录实际起终点，起终点距离不超过 1 米或没有绘制会使测量失败。路线定义见 `scripts/perf-gate/routes.mjs`。

## 在 Mac 上比较两个构建

准备对应 main 和 PR SHA 的两个完整 dist，使用同一份开发世界和同一版浏览器模块。测量工具放在受信任的检出目录，两侧都使用这一份工具。安装项目依赖和 Chrome，保持电源、显示器刷新率、浏览器版本一致，暂停其他 GPU 工作。

```sh
node scripts/perf-gate/sample.mjs ../main/dist main.json
node scripts/perf-gate/sample.mjs ../pr/dist pr.json
node scripts/perf-gate/compare.mjs main.json pr.json > report.md
```

桌面模式要求 Chrome 实际返回 Metal renderer，固定 1280×720 CSS 像素、DPR 1、中档画质及 480 米加载半径。单机公交时钟从固定时刻起算，帧耗时仍取浏览器实际时间。等待场景静止时的地形与树木加载完成、地形、树木和地标的待加载与进行中队列均为空，交通车辆与行人的生成数稳定，再从第一帧输入开始计时。fps 是实测帧数除以时间，frameP95 单位为 ms，longFramePct 是超过 50 ms 的帧数占采样总帧数的百分比。calls 和 triangles 是包括离屏绘制的逐帧平均值，heap 是路线结束后强制 GC 的 JS 堆用量（MiB）。分系统读数取自可选的 `window.__glolPerf.systems()`。

fps 下降超过 10%、frameP95 / longFramePct / heap 增加超过 10%、calls / triangles 增加超过 5% 都会返回退出码 1。基线为零时任何正增长都会标出。桌面绝对预算采用 [帧预算表](perf-budget.md) C 档。watcher 对每条地面路线汇总三轮共九个 10 秒窗口，按预算所列分位判定。绘制量与贴图数使用窗口末帧 three.js 读数，GPU 用缓冲区和贴图分配量估算，JS 堆取窗口末值。首帧和 playable 使用直接进入路线页面后的实际加载事件。飞行仅做相对比较。

对同一个 dist 独立执行三次 sample，将三个文件传给下列命令。逐路线、逐指标检验 `(max−min)/min < 5%`，三个零的波动为零。

```sh
node scripts/perf-gate/stability.mjs run1.json run2.json run3.json
```

## 在 Mac 上生成 PR 报告

在受信任的工具检出目录运行。先用 `npm ci` 安装依赖，并用 `npm run world:dev` 准备固定世界。命令默认一次扫描所有以 main 为目标的 open PR，也可指定单个 PR。Mac 需要 Chrome、已登录的 gh CLI 和可用的 Docker 构建环境。

```sh
node scripts/perf-gate/watch.mjs --pr 841 --output ../perf-reports
```

脚本通过组织成员 API 验证作者身份，依次测量 main 和 PR，每侧独立跑三轮。每项取中位数做对比，同时标出原始三轮波动达到 5% 的指标。每个 PR head SHA 只由同一报告账号回贴一次，表中注明采样时取得的 main SHA。每轮 JSON 保留路线起终点及开始、结束时的 tile 数、生成与可见人车数、可见性标志开启的 mesh 数。渲染器仍会对这些 mesh 做视锥裁剪。

两个构建默认使用工具目录里同一套 `qa-stubs/`，只提供单机浏览器公开接线点所需的空接口和数据。新版本可在加载队列清空后按种子重新生成所在交通分区，从相同的模拟时刻开始采样。旧版本沿用原来的交通生成接口，报告保留两侧实际人车数。已有同协议的可信构建时，可传 `--dist-cache <目录>`，每份 dist 放在以完整 SHA 命名的子目录。脚本核对版本后仍会执行六轮实测。

## 怎么读 PR 报告

先核对报告中的 main SHA、PR SHA、GPU、Chrome 版本和视口，再按路线查看每个指标的 main 值、PR 值、百分比变化和判定。比如驾驶路线的 calls 从每帧 300 次升至 318 次，增长 6%，超过 5% 阈值；升至 315 次刚好达到阈值，相对判定通过。若该路线另有每帧 310 次的绝对预算，315 次仍会判为超限。

“超限”表示该行至少触发一项判定。先用同一构建重复三次，区分测量波动与代码回归。若脚本中途失败，终端会显示失败的 PR 与步骤。当前只通过 PR 评论报告；定时触发与合并策略另行确定。

## 每周安卓与 iPhone 抽检

每周用同一台安卓和同一台 iPhone、同一个 main dist、横屏、相同刷新率与电源条件。在基准机上准备带采集入口的副本：

```sh
node scripts/perf-gate/device.mjs ../main/dist ../phone-build
python3 -m http.server 4173 --bind 127.0.0.1 --directory ../phone-build
```

安卓可用 USB `adb reverse tcp:4173 tcp:4173`，在真机 Chrome 打开 `http://127.0.0.1:4173/`。iPhone 可把副本传入设备上的本地静态服务器，用 Safari 打开其 localhost 地址。保持页面在前台，三条路线跑完后点“保存三条路线的真机测量结果”。每次开始前清除该本地站点的数据。移动端与 Mac 共用路线、输入、种子和采样函数，保留设备自身 DPR。手机 heap 为浏览器可读的采样末值，Safari 缺失时记 null。校准时分别记录机型、系统、屏幕刷新率、是否低电量模式和异常；将两个原始 JSON 以日期和机型命名，一并提交到 [docs/perf/](perf/)。


## 验收

```sh
node --test scripts/perf-gate/*.test.mjs
npm run docs:check
```

回归夹具在同一场景中增加 200 个独立网格。用相同输入依次测量基线和夹具，比较命令应返回退出码 1，报告应列出 calls 超限的路线。同提交复测另按上述 5% 波动线验收。[M3 Pro 三跑与回归夹具实测](perf/2026-12-04-m3-pro.md)
