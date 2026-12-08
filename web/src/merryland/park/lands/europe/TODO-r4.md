# 欧洲区 R4 待办（B3 组交接）

## 已完成（R4 B3）

- 新建 `park/kits/european.ts` 欧式立面语法包（圆塔 / 圆锥顶 / 拱窗 / 拱门 / 阶梯山墙 / 雉堞 / 角楼 / 联排楼身 / 直坡顶 / 喷泉 / 煤气灯）。
- `lands/europe/legacy.ts` 已删，地标层改为 `lands/europe/landmarks.ts`：鹅黄圆塔、威尼斯商店、马可波罗喷泉走语法包；熊猫城堡四塔与拱窗改调语法包（几何逐件不变）。
- 节拍：本区 7 条全是命名节拍，没有补齐节拍；主路采样点到最近节拍最远 14.7 m。B50 / B51 / B52 注记按新立面更新。
- 机位建议：`europeShotHints()`（`landmarks.ts`）按占地 / 朝向现算站位与瞄点，覆盖鹅黄圆塔、威尼斯商店、熊猫城堡、马可波罗广场四处，供测量会话取景。

## 未做 / 留给后续

1. **测量**：没有截图，也没有做预算实测。静态计数（假 ParkBuild 跑整区 build）：桌面 18094 → 18928 △，移动 15270 → 15590 △，DC 不变。需要测量会话在机位 25、26 与 `europeShotHints()` 的四个站位实测双档 DC / 三角形，并确认鹅黄圆塔老虎窗、威尼斯尖塔灯笼亭在移动档下的观感。
2. **熊猫城堡色值**：`castle.ts` 自带的深蓝紫 / 砖红 / 鹅黄 / 珊瑚与色板有偏差，本轮刻意不改，见 `TODO-palette-atlas.md` §2。
3. **「彩色城堡联排」规模**：C3 原型是一整排彩色联排城堡，现场只有鹅黄圆塔、威尼斯商店、熊猫城堡三栋。要再加联排楼必须新增占地与碰撞体（`contract.ts` 的 `MLD_SITES` 与 spec 障碍），超出本组「碰撞体不动」的边界，留给后续定。`kits/european.ts` 的 `facadeBody` + `slateHip` + `archWin` + `pilasters` 已经够拼一栋普通联排楼。
4. **`FacadeGrammar` 接口**：与 `kits/chinese.ts` 一样，本包只提供自由函数，没有实现 `core/types.ts` 的 `FacadeGrammar.build(k, params, ring)`（near / mid / far 分圈输出）。目前分档靠调用方传 `near`（桌面档）开关装饰件。
5. **夜景**：`spec.lights` 仍无消费者（R4-AUDIT §0 第 4 条，C 组在接）。本区新增的壁灯 / 老虎窗窗光走 neon 桶，夜里会随 neon 一起亮；城堡泛光要等夜灯接线后看效果。
