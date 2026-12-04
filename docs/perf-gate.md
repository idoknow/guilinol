# 三条路线的性能门禁

> 状态：现行
> 负责范围：三条性能路线的采集、基线比较、PR 报告和真机校准
> 代码入口：`scripts/perf-gate/`、`.github/workflows/route-perf.yml`
> 最后核对：2026-12-04

## 基准路线

每条路线在清空站点数据的新页面中运行。种子为 926，游戏时间为 17:00，采样 10 秒。十字街从东南侧步行，解放桥西侧从停放的轿车开始驾驶并开启街面交通，飞行从 overview 预设向前。记录实际起终点，起终点距离不超过 1 米或没有绘制会使测量失败。路线定义见 `scripts/perf-gate/routes.mjs`。

## 在 Mac 上比较两个构建

准备对应 main 和 PR SHA 的两个完整 dist，使用同一份开发世界和同一版浏览器模块。测量工具放在受信任的检出目录，两侧都使用这一份工具。安装项目依赖和 Chrome，保持电源、显示器刷新率、浏览器版本一致，暂停其他 GPU 工作。

```sh
node scripts/perf-gate/sample.mjs ../main/dist main.json
node scripts/perf-gate/sample.mjs ../pr/dist pr.json
node scripts/perf-gate/compare.mjs main.json pr.json > report.md
```

桌面模式要求 Chrome 实际返回 Metal renderer，固定 1280×720 CSS 像素及 DPR 1。等待场景静止时的地形与树木加载完成、资源计数稳定，再从第一帧输入开始计时。fps 是实测帧数除以时间，frameP95 单位为 ms，longFrames 是超过 50 ms 的帧数。calls 和 triangles 是包括离屏绘制的逐帧平均值，heap 是路线结束后强制 GC 的 JS 堆用量（MiB）。分系统读数取自可选的 `window.__glolPerf.systems()`。

fps 下降超过 10%、frameP95 / longFrames / heap 增加超过 10%、calls / triangles 增加超过 5% 都会返回退出码 1。基线为零时任何正增长都会标出。IDOK-925 的桌面预算确认后，将已确认的值按路线与指标写入 `docs/perf/desktop-budget.json`，例如结构为 `{"walk":{"frameP95":…},"drive":{…},"fly":{…}}`。fps 是下限，其他指标是上限。比较脚本的第三个参数接受相同格式。

对同一个 dist 独立执行三次 sample，将三个文件传给下列命令。逐路线、逐指标检验 `(max−min)/min < 5%`，三个零的波动为零。

```sh
node scripts/perf-gate/stability.mjs run1.json run2.json run3.json
```

## 怎么读 PR 报告

先核对报告中的 main SHA、PR SHA、GPU、Chrome 版本和视口，再按路线查看每个指标的 main 值、PR 值、百分比变化和判定。比如驾驶路线的 calls 从每帧 300 次升至 318 次，增长 6%，超过 5% 阈值；升至 315 次刚好达到阈值，相对判定通过。若该路线另有每帧 310 次的绝对预算，315 次仍会判为超限。

“超限”表示该行至少触发一项判定。先用同一构建重复三次，区分测量波动与代码回归；“测量未完成”表示没有可比较的结果，应查看工作流中失败的步骤。观察期至少一周，期间报告照常给出超限行。三跑稳定后才将 PR head 状态 `route-perf/gpu` 设为合并条件。

## 每周安卓与 iPhone 抽检

每周用同一台安卓和同一台 iPhone、同一个 main dist、横屏、相同刷新率与电源条件。在基准机上准备带采集入口的副本：

```sh
node scripts/perf-gate/device.mjs ../main/dist ../phone-build
python3 -m http.server 4173 --bind 127.0.0.1 --directory ../phone-build
```

安卓可用 USB `adb reverse tcp:4173 tcp:4173`，在真机 Chrome 打开 `http://127.0.0.1:4173/`。iPhone 可把副本传入设备上的本地静态服务器，用 Safari 打开其 localhost 地址。保持页面在前台，三条路线跑完后点“保存三条路线的真机测量结果”。每次开始前清除该本地站点的数据。移动端与 Mac 共用路线、输入、种子和采样函数，保留设备自身 DPR。手机 heap 为浏览器可读的采样末值，Safari 缺失时记 null。校准时分别记录机型、系统、屏幕刷新率、是否低电量模式和异常；将两个原始 JSON 以日期和机型命名，一并提交到 [docs/perf/](perf/)。


## 验收

```sh
node --test scripts/perf-gate/compare.test.mjs
npm run docs:check
```

回归夹具在同一场景中增加 200 个独立网格。用相同输入依次测量基线和夹具，比较命令应返回退出码 1，报告应列出 calls 超限的路线。同提交复测另按上述 5% 波动线验收。[M3 Pro 三跑与回归夹具实测](perf/2026-12-04-m3-pro.md)
