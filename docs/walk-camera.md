# 步行镜头跟随

> 状态：现行
> 负责范围：第三人称步行镜头的朝向跟随
> 代码入口：`web/src/walk/camera-follow.ts`、`web/src/walk/index.ts`、`web/src/walk/camera.ts`
> 最后核对：2026-12-05

步行镜头跟随角色的移动朝向。`walk/index.ts` 负责判断当前模式，并将镜头朝向交给 `camera-follow.ts`。

## 怎么用

在第三人称步行时，按移动键会让镜头平滑转向角色的移动朝向。鼠标转动视角会暂停自动跟随 0.45 秒。

## 设计与接口

- `createFootCameraFollow()` 拥有移动方向基准、跟随状态和暂停时间。
- `setMovementWish()` 将按键转换为世界移动方向。一次连续移动使用固定方向基准。
- `movementYaw()` 在松开全部移动键后更新基准。下次移动使用当前镜头朝向。
- `manualLook()` 保留当前移动方向，并用真实时间设置暂停截止点。
- `update()` 用最短角度差调整镜头朝向。停止移动后，镜头继续追上角色。
- `reset()` 清除状态。切换载具、视角或外部镜头时，`walk/index.ts` 调用它。
- `walk/camera.ts` 根据更新后的镜头朝向设置第三人称镜头位置。

## 约束

第一人称、室内第一人称混合、载具和外部镜头不启用步行朝向跟随。现有主循环调用此模块；模块不创建动画循环。

## 验收

```sh
node --import tsx --test web/src/walk/camera-follow.test.mjs
```

测试检查连续移动、手动视角暂停、停止移动、慢帧和角度跨界。
