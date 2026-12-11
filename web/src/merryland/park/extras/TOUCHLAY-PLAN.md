# 触屏布局：宿主发布控件占位，插件跟着走（IDOK-644 V2 · 12-06）

## 问题
- 寻宝线索单（`treasure/scroll.ts`）竖屏触屏 bottom 写死 72px、平板 138px，压左下摇杆 / 右下互动键。
- 水枪转头扇（`watergun/input.ts`）按当时布局写死「竖屏 left 12 / bottom 168，矮屏 left 140 / bottom 14」，宿主控件一挪就错位。

## 机制
宿主 `ui.ts` 量实际控件（显示中读 `offset*`，`display:none` 读计算样式里的槽位），用纯函数 `touchLayVars`（单测 `touch-lay.test.mjs`）算出占位，写成 CSS 自定义属性挂在 `.mld-park` 上。插件 DOM 在 park 里，直接继承；插件 CSS 只用这些变量 `calc()`，不再写死像素。插件 API、`mods/host.ts`、控件自身位置大小样式都不动。

| 变量（整数 px，已含安全区） | 含义 |
|---|---|
| `--mld-touch-bottom` | 底部让位线：显示中的摇杆与右下按键区最高点离 park 底边 |
| `--mld-touch-left` | 摇杆右缘离 park 左边（摇杆藏起 = 0） |
| `--mld-touch-right` | 右下按键区最左缘离 park 右边 |
| `--mld-touch-stick-x / -y / -w` | 摇杆槽位：左缘、底缘（从底量）、直径（藏起也给） |
| `--mld-touch-aux-x / -y` | 摇杆旁附件位左下角：竖屏（h ≥ w）摇杆正上方隔 14、左缘对齐；横屏摇杆右侧隔 14、底对齐 |

- 右下按键区 = 互动键槽位（常驻：「挖 / 喷水」提示忽隐忽现时线索单不跳）+ 显示中的跑键 + 显示中的乘坐视角匾。
- 不在触屏布局（`data-touch` ≠ 1）时整组移除，桌面插件规则不受影响。

## 更新时机（只在变化时写，帧循环 0 写 0 分配）
1. `ResizeObserver(.mld-park)`：窗口尺寸、横竖屏、矮屏断点（摇杆 124 ↔ 108）。
2. `orientationchange`：当场量一次，再排一次 rAF + 300 ms 补测（可取消，dispose 清掉）。180° 横屏翻转宽高不变、RO 不触发，且事件常早于 `env(safe-area-inset-*)` 重算。
3. `markTouch` 触屏 / 鼠标切换。
4. `setHud` 过闸门后比位码（flow / steer / 合影 / 跑键 hidden / 视角匾 hidden），变了才重算：乘坐中摇杆显隐。
5. `showPark(true)`。
重算后值串没变就不写 style。

## 插件用法
- 线索单：`.mld-ui[data-touch="1"] .mld-treasure-scroll { bottom: calc(var(--mld-touch-bottom, 154px) + 14px) }`。横屏 812×375 正好 124 + 14 = 138，与原位一致；桌面 138 / 窄窗 72 两条原规则不动。
- 转头扇：`left: calc(var(--mld-touch-aux-x, 22px) - 10px); bottom: var(--mld-touch-aux-y, 168px)`（扇面 SVG 左侧留 9px 空，回 10px 让扇缘对齐附件位），删掉 `max-height: 480px` 写死块。
- 变量缺省值只兜首帧（量出来之前），数值取竖屏走路时的实测值。

## 代定
- 附件位横竖判定用 h ≥ w（竖屏 / 方屏叠在摇杆上方），不跟宿主 480 矮屏断点：平板横放 1024×768 扇子挪到摇杆右侧，仍不盖按钮。
- 乘坐中摇杆藏起时让位线降到互动键顶；附件位照旧跟摇杆槽位，不跟着跳。
