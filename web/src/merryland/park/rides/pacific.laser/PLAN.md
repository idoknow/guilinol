# 镭射战船 `pacific.laser` V1 计划

## 现状

设施由 `park/lands/pacific/boats.ts` 的 `laserPool()` 和 `laserPose()` 驱动。压缩后池心 `(126, 46)`、半径 13 m；西岸码头枢轴 `(111.8, 45.6)`，木台中心 `(112.8, 45.2)`，约 6 × 5.6 m。原机械 `stationBox (112.5, 84.3)` 与码头相差约 39 m，围合罩在错误位置。参考 `official_pacific_01.jpg` 是黄艇、黑色防撞圈、墨绿水池和石砌池沿。

## 本项目改动

- `flow.ts`：站台盒改罩真实西岸码头；上客、下客和出口点落在码头及南端园路；默认第一人称，可用框架 C / 鼠标 / 触屏 / R 相机操作。
- `seat.ts` 与 `lands/pacific/rides.ts` 单行登记：`ctx.slot` 依次分配到运动船矩阵，座位眼位跟船运动、转向和摇摆；超过船数的槽位分配到第二座位偏移。
- `index.ts`：单个共享 cutout 网格放低多边形 tiki 码头标记、冲浪板和可互动靶灯；离开 70 m / 40 m 整组隐藏；预留出口照片取件点 `exitHook`。
- 彩蛋「码头试射」：靠近靶灯按 F，灯体在红 / 黄之间切换并给出反馈。

## 彩蛋

专属互动「码头试射」：玩家在码头边对小型靶灯按 F，靶灯颜色切换，模拟战船发出挑战信号。无新 draw call。

## 验收状态

`tsc` 通过。`enclosure.test.mjs` 13/14：本项目失败，报「没有排队迷宫」。按任务边界不改共享 spec / 类型；其余单测、build、双档截图和整园扫描待跑。

## 遗留

1. `PacificQueueId` 与 `AttractionSpec.queue` 没有 `laser` / 队列折线。`RideFlowConfig` 也没有插件自带 queue 字段，插件 mount 发生在围合规划之后；按限制不改共享 `spec.ts` / 框架，无法由本项目插件给围合规划补排队迷宫。已由 `enclosure.test.mjs` 确认本项目未生成围合；排队、上客、下客、出口流程因此未验收。需统筹允许在 `spec.ts` 本项目 attraction 行加入折线，或共享框架新增插件配置 queue 字段。
2. 框架 `RideFlowConfig` 不支持 `unseatPath`、`loadY`、`camera.orbitYaw`；相关共享需求已由轰天雷登记，本项目只复用该遗留说明，不重复提建议 diff。
3. 设施单个船容量与 `capacity: 8` 不一致；移动档只有 6 艘船，额外槽位使用偏移座位，需检查是否与静态乘客模型重叠。需要满载多人时，应在设施本体添加可坐席位并按在线人数隐藏对应假人。
