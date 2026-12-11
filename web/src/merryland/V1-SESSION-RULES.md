# V1 项目会话守则（统筹 12-04，一个项目一个会话）

老板今天出门，**全自动**：不问老板、不等老板、不让老板手动做任何事。有阻塞发消息给统筹会话 `local_06b19840-f640-43ca-97f6-f220b9fc7293`（SendMessage），统筹拍板。中文 caveman 风格，省 token。

## 先读

- `V1-PER-RIDE.md`：9 项验收清单、23 项目顺序。
- 交接卡红线：招牌 100% 原文（新项目可起新名）；坐标按 SCALE-PLAN 压缩值；只走园路/实桥/画舫，禁瞬移；只改 `web/src/merryland/*`；守 `MLD_BUDGET`，不上全屏后处理；不 push、不动 main、不改 `.claude/`。

## 只动自己的文件

- 乘坐项目：只新建 `park/rides/<attractionId>/`（如 `park/rides/china.carousel/`），`index.ts` 默认导出 `ParkMod`（见 `park/mods/host.ts`），宿主自动收集，**不用改任何注册表**。
- 额外互动项目：只新建 `park/extras/<key>/`，同上。可以用 `park/play/session-room.ts` 的多人房间、`park/play/games/borrow.ts` 借游客当 NPC和 `play/games` 的奖券接口，不改它们。
- 设施本体（动作、座位）在 `park/lands/<land>/` 里有问题：只改你项目自己的那几行或那个函数，不重排、不格式化别处。
- 共享框架文件禁止改：`park/core/*`、`park/mods/host.ts`、`ride-session.ts`、`collision.ts`、`park/dress/enclosure.ts`、`park/dress/exit-path.ts`、`park/life/*`、`park/style/*`、`runtime.ts`、`ui.ts`、`contract.ts`。确实需要改：把需求和建议 diff 发统筹。

## 预算（叠加 23 个项目也要守住）

- 每个乘坐项目插件：桌面新增 ≤ 2 DC、≤ 5k △；移动 ≤ 1 DC、≤ 2.5k △。合并成每材质一个网格，用 `ctx.toon` 共享材质；超出显示半径（桌面 70 m / 移动 40 m）整组隐藏。
- 额外互动项目：桌面 ≤ 3 DC、≤ 10k △；移动 ≤ 2 DC、≤ 4k △。
- 整园任意机位：桌面 95 DC / 280k △，移动 60 / 160k；内容占比 ≥ 0.55。截图模板会打印 `dc / tri / content`。

## 工具（不要自己 npm run build、不要起 dev server、不要占端口）

```sh
T=/Users/pan-work/z-rubbish/mld-tools
$T/mld.sh build <你的工作树> <短名>   # tsc+vite，约 20 s，自动排队；打印 http://127.0.0.1:4250/<短名>/?merryland=park&verify
$T/mld.sh test  <你的工作树>          # 笑满天全部单测汇总（plan.test 求解耗时已改断言迭代步数，确定性；真耗时守门用 MLD_PERF=1）
$T/mld.sh shot  <脚本.mjs>            # ego-browser 截图，自动排队；模板 $T/shot-template.mjs（用 teleportInPark 传送到你的项目）
```

私有模块、`rt/`、`public/world` 由 `mld.sh` 自动补，都被 git 忽略，不会进提交。截图和临时文件放 `/Users/pan-work/z-rubbish/mld-<你的 id>/`。

## 节奏

1. 阶段一（马上）：看 `/Users/pan-work/guilinol/.claude/worktrees/idok-644-merryland/.research-idok644/refs/（只读，各片区一个子目录；spec.ts 里 refs 字段点名了本项目的图）` 里本项目参考图；截现状；写 `park/rides/<id>/PLAN.md`（或 `extras/<key>/PLAN.md`）；做不依赖动线框架的部分：设施动作/座位修正、围合与排队区陈设件、出口 V2 钩子位（纪念品店或照片取件点占位）、彩蛋。单测 + 构建 + 截图过，提交。
2. 乘坐项目阶段二：动线框架（排队→上客闸→乘坐→出口通道→单向出口闸、自由视角）落到 `feat/idok-644-merryland` 后，统筹会发消息。收到后 `git merge refs/heads/feat/idok-644-merryland`，按框架给的接口打开本项目开关，调围合/排队/出口/视角，过 9 项清单，双档四机位截图，提交。
3. 每次提交后 SendMessage 统筹：提交号、截图路径、`dc/tri` 双档数字、彩蛋是什么、遗留问题。一句一行，别长。
4. 统筹负责合并到 feat；你不合并别人的分支（只合 feat）。
