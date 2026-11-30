# 网上桂林「环境声音」第一期设计说明（IDOK-447）

## 架构与复用约束
- **唯一共享 AudioContext**：全部环境声节点挂载在 `web/src/city-audio.ts` 管理的共享 `AudioContext`（`existingCityAudio()` / `resumeCityAudio()`），绝不新建 `new AudioContext()`。
- **主音量与静音联动**：监听 `web/src/walk/ride-sound-pref.ts` 的 `glol:master-volume` 和 `glol:ride-sound`，以及 `web/src/ui/prefs.ts`（`glol.prefs.ambient`）的开关与独立音量。主静音、总音量为 0、环境声关闭或环境音量为 0 时，总线及全部声层输出归 0。
- **复用现有合成链路**：复用 `web/src/mifen/audio/synth.ts` 的 `createPinkNoiseBuffer` 与 `createSafeMasterChain`（28 Hz 高通去直流 → 动态压缩 → `tanh` 软限幅），保证多声层叠加不爆音。
- **首屏零新增字节**：100% 程序合成（无任何外部录音素材文件下载），且 `web/src/main.ts` 仅在首次用户交互（`pointerdown` / `keydown` / `touchstart`）后动态 `import('./ambient')` 懒加载引擎，首次交互前不加载、不解锁、不发声。

## 七层环境声与数据来源

| 声层 | 实时数据来源 | 合成方式 | 活跃 voice |
|---|---|---|---|
| 街道底噪 `street` | `getLatestTraffic().actors` 附近行人密度 + 建成街区系数 | 低频城市空气底噪（55–215 Hz）+ 慢 LFO 呼吸远距人声带通（670 Hz） | 3（常驻） |
| 车流 `traffic` | 直接读 `getLatestTraffic().actors` 的汽车/电驴距离与车速（不另算） | 随车速调频的轮胎风噪带通（290–600 Hz + LFO 起伏）+ 发动机暖低频 | 3（常驻） |
| 水声 `water` | `web/src/look/water.ts` 新增零分配 `distanceToWater(x, z)`（直读已加载块水格探针与远景水体） | 漓江水体流动带通（490 Hz + LFO）+ 细波涟漪带通（2150 Hz + LFO） | 4（常驻） |
| 雨声 `rain` | 直读 `web/src/look/time.ts` 的 `env.rain` | 雨幕带通（1750 Hz）+ 细雨高通（3800–8400 Hz）；下雨压低鸟鸣 88% | 2（常驻） |
| 夜间虫鸣 `crickets` | 直读 `web/src/look/time.ts` 的 `env.night`，近公园/水边略加强 | 26 Hz 脉冲调制远景虫声底噪 + 随机间隔 3–4 脉冲近景虫鸣短句 | 2（常驻）+ ≤1 瞬态 |
| 山林鸟鸣 `birds` | `manifest.peaks.entries` 峰林距离 + `stream.forest.loaded` 树冠密度 + `surfaceAt` 草地 | 4 种随机间隔短鸣（上升双音/滑音哨声/林间三连音/远鸣），绝不循环整段；入夜与雨天压低 | 0（常驻）+ ≤2 瞬态 |
| 脚步声 `footsteps` | `walker.grounded` / `walker.footSpeed` 按步幅距离触发；`stream.surfaceAt` + `supportAt` 判 4 类地面 | `asphalt`（路面）/ `stone`（石板）/ `grass`（草地）/ `wood`（木桥）四套音色，左右脚微偏音高 | 0（常驻）+ ≤2 瞬态 |

- **掩蔽与低通**：室内（小香港/十字街地下商业/米粉店/冷饮店/室内第一人称）、地下通道/隧道（`tunnels.ts` / `minzu-underpass.ts`）、汽车/公交车内、直升机舱内及骑行时，外景声层统一经由共享低通滤波器与压低增益平滑过渡（≥ 1.5 s），保证现有电单车、直升机、喇叭音效不被盖住；室内脚步声绕过外景低通，保持自然清晰。
- **性能与生命周期**：常驻 14 个 voice，峰值硬上限 `24`；空间采样按 10 Hz 节流，每帧仅更新 `AudioParam`，零节点新建；监听 `visibilitychange` 切后台挂起、回前台恢复。
- **设置面板**：复用 `web/src/ui/settings.ts` 既有青绿山水方拨钮（`.set-switch`）与青线宣纸滑条（`.set-range`），无任何无样式原生控件；手机端（`isStrictMobileDevice()`）默认环境音量为桌面的 60%（`0.6`），偏好持久化在 `glol.prefs.ambient`。

## 验收命令
- 单元与音频回归测试：`node --import tsx --test web/src/ambient/ambient.test.mjs web/src/mifen/audio/audio.test.mjs web/src/drinks/audio/audio.test.mjs`
- 离线渲染 + 实机 E2E 验收：`npm run verify:ambient`
