# 抓娃娃机 `extra.claw` · PLAN（IDOK-644 V1）

状态（12-04 接手会话）：**已实装**。合 feat 后落点复核通过（claw.test.mjs 用 planEnclosures / 出口通道 / gameClaims / 彩蛋点核），**不改址**。

## 实装与 PLAN 的差异

- 文件：`site.ts`（L0 落点 / 站位 / 碰撞盒）、`rules.ts`（L0 状态机 + 握力 + 钱包 + NPC 手感）、`batch.ts`（照打靶馆合批，加 recolor 换款）、`view.ts`（L2）、`index.ts`（ParkMod）、`claw.test.mjs`。
- 爪摆（阻尼摆）未做，改为提升中按握力滑落；成功率：对准约 50–60%、乱抓明显低、金娃娃 −0.15、保夹 0.92（单测覆盖）。
- 招牌用打靶馆 `paintSign` 栅格化成几何（四台灯箱各一字「抓娃娃机」+ 顶棚匾「抓娃娃」），不加贴图 / DC。
- DC：桌面 3（toon 合批含静态头 + 玻璃 + 夜灯珠），移动 2（去玻璃）；△ 桌面 ≈ 7.2k，移动 ≈ 3.7k。
- 机位视角：lerp 相机到机前俯视（竖直视场 46°），离开平滑回位；没用 startIntro / setShot。
- 移爪读 ParkPlayer 的方向键集合与触屏摇杆（walkTo 期间角色不走）；空格下爪用 window 捕获监听；F / 触屏「下爪」走宿主 interact。
- NPC：空机借游客（borrow.ts）走到机前自己玩一局再还；玩家没在玩时至少留一台空机。
- 背包 `mld.claw.bag.v1` 未做（改为成就 `merryland.claw.<款>` + 奖券回馈：普通 +1、金满地 +10）。

## 落点（规划系，已用 survey 脚本核过）

- 雅趣精舍街南排第 2 间精舍 `MLD_CHINA_SHOPS[5]`（187, 167，hw 4 / hd 2.8，朝向用 `lands/china/spec.ts` 的 `shopYaw()`，局部 +z = 正面朝街）。
- 一排 4 台贴门脸：局部 x = −2.65、−1.55、+1.55、+2.65（门 ±0.85 让开），机身中心局部 z = hd + 0.30 + 0.46（台基外沿 hd + 0.25 之外）。
- 站位：机前 0.6 m（局部 z ≈ hd + 1.36），面朝门脸。
- 核对：离设施占地最近 = extremeSpin ≈ 16 m（≥ 6 m）；离 shenma / swing / carousel > 25 m；园路 edge 50（宽 4.8）路肩在机前 ≈ 5 m，不压路；灯笼柱 (183.09, 174.77) 在站位外 ≈ 3.5 m；不占木马 / 影院 / 秋千 / 旋转会话地盘，也不碰抢绣球场 (204, 108)。
- 旁边精舍橱窗本身陈列公仔（参考图 `refs/02_chinatown/vr720_20_chinatown_yaqu_courtyard.jpg`），机器摆门前顺理成章。
- 候选 B（备用）：`MLD_CHINA_SHOPS[4]`（176, 171）门前，纵深只有 4.9 m，次选。

## 文件（只建 `park/extras/claw/`）

- `rules.ts` L0：机器状态机 idle → aim(15 s) → drop → close → lift → carry → open → done；龙门车加速度驱动阻尼摆（p'' = −g/L·p − a − 2ζωp'，ζ≈0.12，爪摆可见）；抓取半径 0.11 m，握力 H = 0.55·对准度 + 0.45·随机爪力(0.35–1)；提升 / 回程按 (1−H) 与摆速的风险率滑落 + 到顶抖一下判定；滑落走抛物线、落点在出口格边缘有概率翻进去（幸运掉落）；种子 RNG，可单测。
- `wallet.ts` L0：奖券 = `mld.tickets.v1` 余额 − 本机 `mld.claw.spent.v1` 已花（glol-link 没有扣券接口，**不要**另建 createLocalLink 写钱包，会用旧缓存覆盖套圈 / 绣球发的券）；每次入园首抓免费；背包占位 `mld.claw.bag.v1`。
- `site.ts` L0：上面落点的世界坐标、站位、碰撞盒（推进 ctx.extra）。
- `view.ts` L2：DC 预算——桌面 3 = 静态+动态合一 toon 网格（动态件放缓冲尾部，每帧 CPU 变换 + addUpdateRange）+ neonMaterial 灯箱 / 跑马灯珠 / LED 字 + 玻璃（透明 0.14）；移动 2 = 去玻璃。灯箱 LED 点阵四台各一字拼「抓娃娃机」（canvas 栅格化成横向灯条，node 下回退纹样）；灯箱顶加小瓦檐贴中国城。castShadow 全关；超 70 / 40 m 整组隐藏。三角形目标：桌面 ≈ 8.5k，移动 ≈ 3.4k。
- `index.ts` ParkMod：F 投币 → walkTo 锁站位 + startIntro 转镜头 + setShot(≈3.2, −0.3)（鸭子类型，缺就跳过）；方向键 / WASD 用自己的 window 捕获监听（ui.ts 的 stopPropagation 不挡同节点监听），触屏读 player 摇杆；F 下爪；超时自动下爪。借游客当 NPC 玩另外 3 台（borrow.ts），抓中摇头扭身 + 彩纸 + 灯箱狂闪，玩家 10 m 内出 toast。
- `claw.test.mjs`：落点校验（照 sites.test.mjs）、蒙特卡洛成功率（对准 25–60%、乱抓明显低、保夹 ≥ 85%）、钱包扣券 / 首抓免费、三角形预算。

## 公仔与彩蛋

- 6 款乐满地主题公仔（绣球狗、熊猫、鹦鹉小海盗、牛仔熊、海豚、独角兽），同一拓扑不同色 / 配件，换款只改颜色段。
- 彩蛋 1 隐藏款「金满地」：补货时 1/40（夜场 ×2，全排同时最多 1 只）出现在机器里，玩家看得见、更滑（握力 −0.15）；抓中整排灯箱金闪 + 专属 toast。
- 彩蛋 2 保夹：连续 8 次不中，下一爪满力不抖（「老板心软了」）。

## 截图 / 验收

- 截图脚本 `/Users/pan-work/z-rubbish/mld-x-claw/shot-{desktop,mobile}.mjs`，图在 `shots/`。verify 下挂 `window.__mldClaw`（ext / spot / play / aim(k|'gold', rig) / drop / freezeAt / leave / clash / hide）。
- 遗留建议给统筹：glol-link 加 `spendTickets(n, reason)`，抓娃娃改用它后删 `mld.claw.spent.v1`。
