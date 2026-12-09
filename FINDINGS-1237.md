# IDOK-1237 卡在湖面 / 复位不管用 — 排查现场（升级交 py neon）

玩家反馈 a2c6fe4a：从桥上掉进湖里卡住，复位无效，重进游戏仍卡在原地。
视角：walk，x=-832.5350098747963，z=874.6895267766645，eye y=146.906（foot≈145.3），
build b7d2cd7a01df92936b9be0c361752f187f848404。地标：杉湖日月双塔 / 桂林市人民医院南侧湖面。

## 本地复现（无头，已验证）
临时 harness（**不进 main**）：`web/vite.config.idok1237.mts` 用 verify-outfits 同款 stub 补齐公共克隆缺失的私有模块
（session-mark*/capture-page/cheat-capture/fingerprint + rt/travel-sites.json、rt/combat-config.json）并在 dev 提供 /polyfills。
启动：`npx vite web --config web/vite.config.idok1237.mts --port 5199 --strictPort --host 127.0.0.1`
复现脚本：`node repro6-1237.mjs`（进入反馈点→驶离桥面→记录陷阱态/静置态/输入态）。`repro3-1237.mjs` 逐步驶离桥面。
注意：`?view=` 深链只是静态相机预览，walk.active 恒 false；必须 `?verify&mode=walk&flow=0` + `walk.enter`。
enter 需先流式加载湖块 101_41/102_41/101_42/102_42/101_43（public/world 均存在，dev_bbox 覆盖）。

## 几何与陷阱态（实测数据）
- 反馈点上方有桥面 deck y≈149.5（西侧 dx≤-2）；湖水网格 waterY=143.9；玩家 foot≈145.3–145.8 夹在水面与桥面之间。
- `enter(-832.5,874.7)` 会吸附到桥面 foot 149.575（findWalkableSpawn 找到干燥 deck）。
- 从桥面东驶离后落到 (-822.2, 874.85) foot≈145.8：
  `grounded:true, surfaceKind:'ground'`（桥墩/ submerged 结构顶，高出水面网格约 1.9m），
  `wet(网格):true`，但 `swim.inWater:false, swim.waterY:null, swim.depth:0, phase:'dry'`，`blockedWater:false`。
- 静置 12s 仍稳定卡在该点（grounded，不游不走）。
- 一给输入：body 变 `grounded:false` 腾空，每 substep 水平位移≈0.15m 弹跳，末尾 `knockdown.isDown:true`，净水平进度≈0。

## 根因分析
1. **精确水量查询与粗网格不一致**：sampleTileWater/chunkWater 在该深水网格 cell 判 DRY（桥影/桥墩分类），
   游泳永不触发；而粗 wet 网格判深水。玩家既不能游、又因四周深水走不掉。
2. **tick-foot 不置 blockedWater**：wet 分支里 tread=groundSurface(145.8) ≥ level(143.9)，判为有支撑 → 不取消移动、
   `blockedWater` 保持 false。玩家实际站在桥墩 ‘ground’ 支撑上（合法干燥支撑），四周深水。
3. **IDOK-836 岸困救援失效**：`wadeTrapped = blockedWater && wet` = false，`onBankFoot` false → shore=null → 不救。
   即便把 wadeTrapped 扩成 `grounded && wet && !swim && noDryDeck`，救援 else-if 仍永不触发：
   bankStuck 计时被 `anchorDist>0.8`（输入时 body 腾空真实位移）与 `knockdown.isDown` 反复清零。
   把 anchor 改用实际 pos 也无法累积（腾空时 pos 真实移动）。→  bank-stuck 机制天然抓不住这种“弹跳+击倒”陷阱。
4. **复位**：`findUnstuck` 从陷阱点返回 2m 外桥面 deck（rule 'unstuck-bridge', y≈149.4），离线 `enter` 该点成功（wet:false）。
   **离线未能复现用户“复位不管用”**——疑为在线(mp) teleport 路径（UNSTUCK_RANGE_M / 服务器权威落点）或桥面落点再次滑落。
   持久化：陷阱态 grounded&&wet，shouldPersistSpot 应拒存；用户重进仍卡，需查 resume/sanitize 与在线落点。

## 已试但无效（已回滚，tick.ts 保持原样）
- 扩 wadeTrapped 谓词（grounded&&wet&&!inDeepSwim&&noDryDeck，排除桥面 deck）：救援计时永不触发，无效。
- bankAnchor 改用实际 pos 追踪：腾空弹跳仍清零计时，无效。
两者均已 `git checkout` 回滚，分支不含未验证的行为改动。

## 给 py neon 的建议方向
- 数据侧（优先，按仓库规矩 pipeline/fixes/）：核对该湖/桥 chunkWater 与 terrain water 网格分类，
  消除“桥下深水 cell 精确查询判 DRY”的不一致；或
- 运行时：让“站在深水网格上、精确查询判 dry、无干燥 deck/road 支撑”的陷阱态触发独立救援计时
  （不依赖 bankStuck 的 anchor/knockdown 门控），或在该态强制游泳入水；
- 在线复位路径：排查 mp teleport / 服务器落点 / 桥面落点再滑落，解释“复位不管用 + 重进仍卡”。

## 验收缺口
离线无法复现“复位不管用”，需在线环境或玩家补充（是否联机、复位时提示文案）。