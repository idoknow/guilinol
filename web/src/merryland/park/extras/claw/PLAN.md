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
- ~~`wallet.ts` L0：奖券 = `mld.tickets.v1` 余额 − 本机 `mld.claw.spent.v1` 已花~~（V1 写在 rules.ts 的 createWallet；V2 12-05 已改走 glol-link `spendTickets`，见文末「V2 奖券扣减」）；每次入园首抓免费；背包占位 `mld.claw.bag.v1`。
- `site.ts` L0：上面落点的世界坐标、站位、碰撞盒（推进 ctx.extra）。
- `view.ts` L2：DC 预算——桌面 3 = 静态+动态合一 toon 网格（动态件放缓冲尾部，每帧 CPU 变换 + addUpdateRange）+ neonMaterial 灯箱 / 跑马灯珠 / LED 字 + 玻璃（透明 0.14）；移动 2 = 去玻璃。灯箱 LED 点阵四台各一字拼「抓娃娃机」（canvas 栅格化成横向灯条，node 下回退纹样）；灯箱顶加小瓦檐贴中国城。castShadow 全关；超 70 / 40 m 整组隐藏。三角形目标：桌面 ≈ 8.5k，移动 ≈ 3.4k。
- `index.ts` ParkMod：F 投币 → walkTo 锁站位 + startIntro 转镜头 + setShot(≈3.2, −0.3)（鸭子类型，缺就跳过）；方向键 / WASD 用自己的 window 捕获监听（ui.ts 的 stopPropagation 不挡同节点监听），触屏读 player 摇杆；F 下爪；超时自动下爪。借游客当 NPC 玩另外 3 台（borrow.ts），抓中摇头扭身 + 彩纸 + 灯箱狂闪，玩家 10 m 内出 toast。
- `claw.test.mjs`：落点校验（照 sites.test.mjs）、蒙特卡洛成功率（对准 25–60%、乱抓明显低、保夹 ≥ 85%）、钱包扣券 / 首抓免费、三角形预算。

## 公仔与彩蛋

- 6 款笑满天主题公仔（绣球狗、熊猫、鹦鹉小海盗、牛仔熊、海豚、独角兽），同一拓扑不同色 / 配件，换款只改颜色段。
- 彩蛋 1 隐藏款「金满地」：补货时 1/40（夜场 ×2，全排同时最多 1 只）出现在机器里，玩家看得见、更滑（握力 −0.15）；抓中整排灯箱金闪 + 专属 toast。
- 彩蛋 2 保夹：连续 8 次不中，下一爪满力不抖（「老板心软了」）。

## 截图 / 验收

- 截图脚本 `/Users/pan-work/z-rubbish/mld-x-claw/shot-{desktop,mobile}.mjs`，图在 `shots/`。verify 下挂 `window.__mldClaw`（ext / spot / play / aim(k|'gold', rig) / drop / freezeAt / leave / clash / hide）。
- ~~遗留建议给统筹：glol-link 加 `spendTickets(n, reason)`，抓娃娃改用它后删 `mld.claw.spent.v1`。~~ V2 12-05 已做，见下节。

## V2 奖券扣减（12-05）

调度台代定：只做本地实现，不碰主站账户 / 网络接口。

- `play/glol-link.ts` 加 `spendTickets(n, reason): number | null`：余额够扣 n、返回扣后余额；不够或 n 不是正整数返回 null、什么都不改。主站对接时走服务端扣减，契约一致。
- 钱包改存两个只增不减的累计数 `granted` / `spent`（余额 = max(0, granted − spent)），跨实例 / 页签合并各自取大，扣减不再被「奖券取大」吃掉。没用操作日志 / 每实例分账：每次进园都新建实例，会无限堆在 localStorage。单页 JS 单线程，读最新 → 改 → 写在一次同步调用里做完即原子；两页签同一瞬间并发写仍可能丢一笔（localStorage 无 CAS），主站服务端事务解决。
- 存储键不换（仍 `mld.tickets.v1`）：`rides/pacific.surf/route.test.mjs`、`rides/pacific.laser/battle.test.mjs` 写死了这个键读 `ach`，属别人文件不能改。旧格式 `{ tickets, ach }` 读时 tickets 当 granted、spent 0；写盘额外带 `tickets` = 净余额镜像，只给部署窗口里没刷新的旧版页签读，新代码不读。
- 坏数据：解析失败 / 负数 / 非数 / 超 MAX_SAFE_INTEGER 归 0；带 granted 或 spent 任一键即按新格式读，两者任一坏了一起归 0（不知道花了多少，就不能只留 granted 或退回旧格式拿 tickets 白给余额），还开着的实例内存取大会补回。累计数封顶 MAX_SAFE_INTEGER（超了浮点失真，扣券扣不动）。`grantTickets(NaN)` 以前会把余额写成 NaN，顺手改成按 0 发。
- 存储写失败（配额满）/ 没有存储：只记本实例内存，扣券契约照旧（不透支）；跨游戏不共享，与发券的既有行为一致。
- 旧已花账迁移：抓娃娃用 `createLocalLink(storage, key, ['mld.claw.spent.v1'])` 建实例，内部先 `absorbLegacySpent` 把旧数并进 `spent`、钱包里记 `absorbed` 标记、删旧键。标记在就只删键不再并（旧版页签又写回旧键也不重复扣）；写钱包失败（配额满）不删旧键、下次再并，这期间抓娃娃实例只在内存里并旧账（同样记标记），V1 花掉的券不复活（Carbon 第 1 轮）。旧账可能比已发还多（V1 余额是 max(0, 发 − 花)），照原数并入，之后发券先还欠账，与 V1 抓娃娃看到的余额一致，不凭空多券。
- 抓娃娃：删 `createWallet` / `KV` / `kvStore`，改 `createCoinSlot(link)`（只管每次入园首抓免费，付费走 `link.spendTickets(2)`），余额一律 `link.balance()`。别的游戏代码不改，`balance()` 读到的就是同一个净余额。
- 迁移后行为变化：别的游戏（剧场、打靶……）显示的余额从「总发出」变成「净余额」（扣掉抓娃娃花的），这正是要统一的。
- verify 探针加 `__mldClaw.fund(n)`：把净余额调到 n（夹到 0..MAX_SAFE_INTEGER，非数不动；差额走 grant / spend，不直接写存储），截余额足 / 不足用。
- 单测：`play/glol-link.test.mjs`（扣券契约、跨实例交叉、并发扣到不足、旧格式迁移、坏数据、存储异常）；`claw.test.mjs` 旧「钱包不写共用钱包」用例按新语义改写（扣券进共用钱包就是本单目的），加旧已花账迁移 4 例（含配额满只在内存扣）。
- 实机（无头双档）：别的会话 / 截图页签共用 127.0.0.1:4250 同源 localStorage，取大合并把种进去的旧格式小钱包补回成已有大钱包，算是顺带验证了跨页签合并；旧键被重新写回后进园只删不再并，两档都核过。
