# 三条路线的性能门禁

每条路线在清空站点数据的新页面中运行。种子为 926，游戏时间为 17:00，采样 10 秒。十字街从东南侧步行，解放桥西侧从停放的轿车开始驾驶并开启街面交通，飞行从 overview 预设向前。记录实际起终点，路程不足 1 米或没有绘制会使测量失败。路线定义见 `scripts/perf-gate/routes.mjs`。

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

## PR 自动报告

工作流从 PR 事件的 main SHA 读取采集与报告代码，从公开仓的 PR ref 校验 head SHA。它按顺序构建并测量两个版本，在 GitHub 托管的报告 job 上回贴差异表；构建、硬件校验或采集失败时回贴未完成状态。

- 启用仓库 Actions，配置一台独占 Metal 显卡、带 Chrome、Node 22.12+、Docker 和 Python 3.9+ 的一次性 Mac worker，标签 `glol-perf`。runner group 只授权 main 上的该工作流。worker 应使用专用账户与网络，任务结束后回收。
- 设置 worker 环境变量 `GLOL_PERF_QA_MODULES`，指向允许交给公开 PR 构建的浏览器 QA 输入，含 `web/` 与 `rt/*.json`。用同一版本构建两侧。生产 ops 私有仓留在独立环境。PR 依赖安装与离线构建在容器内执行；runner 上只执行来自 base 的采集代码。
- 设置仓库变量 `GLOL_PERF_READY=1` 后开始报告。报告观察至少一周，同提交三跑达标后设置 `GLOL_PERF_ENFORCE=1`，把 PR head 状态 `route-perf/gpu` 加入 main 的必需检查。回到观察模式时先解除必需检查再清除变量。

## 每周安卓与 iPhone 抽检

每周用同一台安卓和同一台 iPhone、同一个 main dist、横屏、相同刷新率与电源条件。在基准机上准备带采集入口的副本：

```sh
node scripts/perf-gate/device.mjs ../main/dist ../phone-build
python3 -m http.server 4173 --bind 127.0.0.1 --directory ../phone-build
```

安卓可用 USB `adb reverse tcp:4173 tcp:4173`，在真机 Chrome 打开 `http://127.0.0.1:4173/`。iPhone 可把副本传入设备上的本地静态服务器，用 Safari 打开其 localhost 地址。保持页面在前台，三条路线跑完后点“保存三条路线的真机测量结果”。每次开始前清除该本地站点的数据。移动端与 Mac 共用路线、输入、种子和采样函数，保留设备自身 DPR。手机 heap 为浏览器可读的采样末值，Safari 缺失时记 null。校准时分别记录机型、系统、屏幕刷新率、是否低电量模式和异常；将两个原始 JSON 以日期和机型命名，一并提交到本目录。
