# 硬件加速检测与引导

> 状态：现行
> 负责范围：电脑浏览器软件渲染（硬件加速未开 / 无显卡驱动）的检测，以及标题页前的设置引导卡片
> 代码入口：`web/src/lib/gpu-probe.ts`、`web/src/ui/gpu-guide.ts`、`web/src/ui/gpu-guide.css`
> 最后核对：2026-12-04

电脑浏览器关掉「硬件加速」或没有可用显卡驱动时，WebGL 会退回 CPU 光栅器（SwiftShader、Microsoft Basic Render Driver、llvmpipe），城市只有每秒几帧。线上遥测 2026-11-27～12-04：电脑端 1445 个会话里 38 个（2.6%）是软件渲染，中位帧率 5.4，硬件渲染为 59。入口在标题页出现前检测一次，命中就弹出引导卡片。

## 怎么用

- 正常访问时自动检测；手机、平板（没有这个开关）和自动化浏览器（`navigator.webdriver`）不检测。
- 同一会话只弹一次；点「不再提示」后写 `localStorage['glol.gpuGuide.mute']`，以后不再弹。
- URL 参数：`?gpucheck=force` 强制显示（验收截图用），`?gpucheck=off` 关闭检测。

## 设计与接口

- `probeGpu()` 返回 `{verdict: 'hardware' | 'software' | 'none', renderer}`：先用 `failIfMajorPerformanceCaveat:true` 建一个一次性上下文并读 `UNMASKED_RENDERER_WEBGL`；被拒绝时再不带该选项建一次，能建出来算 `software`，建不出来算 `none`（新版 Chrome/Edge 没有显卡时直接禁用 WebGL）。上下文用完立刻 `loseContext()`，耗时约 5～30 ms。
- 只靠渲染器名字判断也必要：无头 Chrome 的 SwiftShader 不会被 `failIfMajorPerformanceCaveat` 拒绝。
- `detectBrowser()` 按 UA 与 `userAgentData.brands` 区分 Edge / Chrome / Opera / Firefox / Safari / QQ / 360 / 搜狗；`browserGuide()` 给出步骤和设置页地址。
- `supportsWebGL2()`（IDOK-1182）只判「能不能拿到 WebGL 2 上下文」，不带 `failIfMajorPerformanceCaveat`，结果缓存一次：进场拦截（`docs/entry.md`）、页面打开时的 `webgl2` 遥测与这里的引导共用同一个结论，不再重复建上下文。
- 网页不能打开 `chrome://`、`edge://`、`about:` 页面，也不能修改浏览器设置，所以卡片只提供「复制地址」，由玩家粘贴到新标签页。
- 卡片是 top layer 的 `<dialog>`，盖在 `#boot` 载入页之上；样式只用 `theme.css` 令牌。

## 约束

- 手机上没有这个开关，不显示；手机卡顿走画质档位（见 `graphics.md`）。
- 显卡驱动被浏览器列入黑名单时也会被判为软件渲染，所以文案同时提示更新驱动、不要在远程桌面里玩。

## 验收

```sh
npm run test:gpu-probe
```

`supportsWebGL2()` 的判据与缓存也在 `npm run test:gpu-probe` 里（桩掉 canvas 的 `getContext`）。

浏览器里打开 `/?gpucheck=force` 看卡片；桌面 1280×720 与 800×600 两档都不应出现滚动条。
