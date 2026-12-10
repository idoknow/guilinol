# 桂林公交站牌与候车亭实拍参考资料（IDOK-726）

> 状态：记录
> 负责范围：IDOK-726 桂林中心城区与全城公交站牌、候车亭灯箱 1:1 复刻实拍参考图、出处链接、视觉色值与 UV 比例规格
> 代码入口：`pipeline/landmarks/nikoniko.py`、`pipeline/landmarks/zhongshan_road.py`、`web/src/traffic/bus-stop-layout.ts`、`web/src/traffic/bus-stops.ts`、`web/src/traffic/bus-stop-osmanthus.ts`、`web/src/traffic/bus-stop-osmanthus-mesh.ts`
> 最后核对：2026-12-08

## 1. 参考图清单与来源

本目录共收录 12 张筛选后的无水印高清参考图（10 张真实桂林实拍 + 2 张显式标注的工艺/夜间光学辅助参考）。

### A. 真·桂林站牌与候车亭实拍（10 张）

| 文件名 | 类型 | 内容说明 | 来源链接 |
|---|---|---|---|
| [sign-modern-yangqiao-closeup.jpg](sign-modern-yangqiao-closeup.jpg) | 站牌版式核心 | 桂林阳桥站现行新版落地不锈钢大框站牌特写：10路/91路交通钴蓝顶带、11路敬老爱老中国红+暖金路号、竖排站序、白底红框当站高亮、路段分段、玫红换乘胶囊与底端红色单向箭头 | [百度图片检索（桂林公交站牌实拍）](https://image.baidu.com/search/index?tn=baiduimage&word=%E6%A1%82%E6%9E%97%20%E5%85%AC%E4%BA%A4%E7%AB%99%E7%89%8C%20%E5%AE%9E%E6%8B%8D) |
| [sign-modern-tiexi-header-closeup.jpg](sign-modern-tiexi-header-closeup.jpg) | 现行新版顶栏 | 桂林公交铁西车场现行新版落地箱体完整无遮挡顶栏：绿环红椭圆 BUS 徽标、红字中英站名、服务热线 `3860887 3860897`、敬老红与定制专线玫紫红带 | [百度图片检索（桂林智慧公交站牌）](https://image.baidu.com/search/index?tn=baiduimage&word=%E6%A1%82%E6%9E%97%E5%85%AC%E4%BA%A4%20%E7%94%B5%E5%AD%90%E7%AB%99%E7%89%8C) |
| [sign-classic-guanyi-bridge-cabinet.jpg](sign-classic-guanyi-bridge-cabinet.jpg) | 落地箱体结构 | 桂林观漪桥落地式拉丝不锈钢大框体站牌全景（宽:高 ≈ 1:1.85），钢化玻璃黑点丝印遮边与 5 条横幅多线卡片排布 | [Wikimedia Commons · File:Guilin Bus Station Guanyi Bridge.JPG](https://commons.wikimedia.org/wiki/File:Guilin_Bus_Station_Guanyi_Bridge.JPG) |
| [sign-arch-pole-jiangan-beilu.jpg](sign-arch-pole-jiangan-beilu.jpg) | 独立拱顶站牌 | 桂林建干北路北不锈钢双圆管半圆拱顶独立站牌（211路左蓝竖条新版） | [百度图片检索（桂林公交站牌特写）](https://image.baidu.com/search/index?tn=baiduimage&word=%E6%A1%82%E6%9E%97%20%E5%85%AC%E4%BA%A4%E7%AB%99%E7%89%8C%20%E7%89%B9%E5%86%99) |
| [sign-arch-pole-lingchuan-k307.jpg](sign-arch-pole-lingchuan-k307.jpg) | 独立拱顶站牌 | 桂林灵川县政府不锈钢双圆管半圆拱顶独立站牌（K307路定时班车） | [百度图片检索（桂林公交站牌特写）](https://image.baidu.com/search/index?tn=baiduimage&word=%E6%A1%82%E6%9E%97%20%E5%85%AC%E4%BA%A4%E7%AB%99%E7%89%8C%20%E7%89%B9%E5%86%99) |
| [sign-arch-pole-linggui-scale.jpg](sign-arch-pole-linggui-scale.jpg) | 人车尺度对照 | 桂林临桂区政府三层拱顶双柱独立站牌全身与 88 路双层公交、候车乘客实时比例 | [百度图片检索（桂林公交站牌尺度）](https://image.baidu.com/search/index?tn=baiduimage&word=%E6%A1%82%E6%9E%97%E5%85%AC%E4%BA%A4%20%E7%AB%99%E7%89%8C) |
| [shelter-guilin-10lu-day-real.jpg](shelter-guilin-10lu-day-real.jpg) | 候车亭实景 | 桂林 10 路双层巴士停靠林荫道候车亭实景：平薄悬挑不锈钢檐、双圆管立柱、背光大灯箱与弧形不锈钢弯管候车凳 | [百度图片检索（桂林十字街公交候车亭）](https://image.baidu.com/search/index?tn=baiduimage&word=%E6%A1%82%E6%9E%97%20%E5%8D%81%E5%AD%97%E8%A1%97%20%E5%85%AC%E4%BA%A4%E5%80%99%E8%BD%A6%E4%BA%AD) |
| [street-context-yangqiao-k99.jpg](street-context-yangqiao-k99.jpg) | 街道语境 | 2024 年桂林阳桥中山中路街景与 K99 路双层巴士（CC BY-SA 4.0） | [Wikimedia Commons · Guì C11323D at Yangqiao](https://commons.wikimedia.org/wiki/File:Gu%C3%AC_C11323D_at_Yangqiao_(20240218080623).jpg) |
| [street-context-zhongshan-mid-11.jpg](street-context-zhongshan-mid-11.jpg) | 街道语境 | 2024 年桂林中山中路阳桥段 11 路双层巴士、路牌及远景弧檐候车亭（CC BY-SA 4.0） | [Wikimedia Commons · Guì C08366D at Yangqiao](https://commons.wikimedia.org/wiki/File:Gu%C3%AC_C08366D_at_Yangqiao_(20240218081905).jpg) |
| [street-context-binjiang-road.jpg](street-context-binjiang-road.jpg) | 街道语境 | 桂林市区行道树、木花箱、蓝路牌与深灰平顶候车亭环境色参考 | [Wikimedia Commons · 89188-Guilin](https://commons.wikimedia.org/wiki/File:89188-Guilin_(44045103474).jpg) |

### B. 工艺结构与夜间光学辅助参考（2 张，非桂林实拍，仅作光学与结构工艺参照）

| 文件名 | 标注属性 | 用途说明 | 来源链接 |
|---|---|---|---|
| [ref-non-guilin-smart-shelter-structure.jpg](ref-non-guilin-smart-shelter-structure.jpg) | `non-guilin-ref` | 现代轻檐三联灯箱 + 独立钢灰立式 LCD 电子到站屏 + 檐下红字 LED 走字屏结构工艺参照 | [百度图片检索（现代智慧候车亭）](https://image.baidu.com/search/index?tn=baiduimage&word=%E6%A1%82%E6%9E%97%20%E5%8D%81%E5%AD%97%E8%A1%97%20%E5%85%AC%E4%BA%A4%E5%80%99%E8%BD%A6%E4%BA%AD) |
| [ref-non-guilin-night-lightbox-lighting.jpg](ref-non-guilin-night-lightbox-lighting.jpg) | `non-guilin-ref` | 夜间冷白内透灯箱（5500–6500K）与街道暖黄路灯光比参照 | [百度图片检索（候车亭夜景灯箱）](https://image.baidu.com/search/index?tn=baiduimage&word=%E6%A1%82%E6%9E%97%20%E4%B8%AD%E5%B1%B1%E4%B8%AD%E8%B7%AF%20%E5%A4%9C%E6%99%AF%20%E5%85%AC%E4%BA%A4%E7%AB%99) |

## 2. 真实桂林视觉与色值规格（像素实采）

| 部位 / 元素 | HEX 色值 | 说明 |
|---|---|---|
| 拉丝不锈钢外框 / 立柱受光面 | `#A4A8AC` ~ `#8C9296` | 哑光金属质感，半高光 `roughness ~0.35–0.45` |
| 结构深青灰骨架 / 柱脚法兰盘 | `#3B4249` ~ `#2E343A` | 避免死黑 `#000000`，贴合桂林林荫街景 |
| 钢化玻璃黑点丝印内边框 | `#222528` | 落地大箱体与大灯箱四周遮边 |
| 站牌顶栏浅青白底 | `#ECF1F3` | 外配细蓝印刷线框 `#4D7AAE` |
| 桂林公交徽标（绿环 + 红椭圆 BUS） | `#2A8A54` / `#B83238` | 左侧徽标配 `桂林公交 GUILIN BUS` |
| 当前站名（中英文） | `#B83238` / `#8E3439` | 醒目朱红粗黑体 |
| 普通线路顶色带（2/10/91/100 路等） | `#0A508B` ~ `#0064B9` | 交通钴蓝通栏，左大号路号、中开往/下站、右首末班与 2 元票价 |
| 敬老爱老特色线路（11 路等） | `#9E363C` + 暖金 `#E0BC6E` | 中国深红顶带配暖金黄路号，高辨识度桂林本土特色 |
| 站序白底与竖排站名 | `#F2F4F5` / `#262A2E` | 柔和冷白底，避免夜间自发光过曝 |
| 当前站竖框高亮 | `#B83238`（白底细红框+红字） | 桂林现行新版独有标记，非实心红底块 |
| 换乘胶囊与行车方向箭头 | `#B83E5C` / `#B83238` | 底部所属道路分段 + 玫红换乘胶囊 + 通栏红色单向实心箭头 |
| 夜间灯箱自发光色温 | `#EAF4FA`（克制冷白，增益 ≤ 0.60） | 经 `atmo.uNight` 驱动，零新增动态灯光，确保文字清晰不过曝 |

## 3. 双源 1:1 UV 纵横比测算表（误差 < 2%）

| 载体 | 贴图面 | 3D 物理尺寸 (m) | 物理宽高比 | 贴图像素区 (px) | 贴图宽高比 | 误差 |
|---|---|---:|---:|---:|---:|---:|
| 地标 `zhongshan_road` | 落地立式双面站牌视窗 | `0.84 × 1.54` | `0.5455` | `280 × 512` | `0.5469` | `0.25%` |
| 地标 `zhongshan_road` | 智慧电子到站屏视窗 | `0.84 × 1.54` | `0.5455` | `280 × 512` | `0.5469` | `0.25%` |
| 地标 `zhongshan_road` | 候车亭背侧大灯箱（×3） | `2.00 × 1.12` | `1.7857` | `456 × 256` | `1.7813` | `0.25%` |
| 地标 `zhongshan_road` | 候车亭前檐站名灯箱条 | `3.60 × 0.24` | `15.000` | `960 × 64` | `15.000` | `0.00%` |
| 全城 `bus-stops.ts` | 旗式独立站牌双面视窗 | `0.58 × 0.82` | `0.7073` | 按 `W/H ≈ 0.707` 整格分配 | `0.707` | `< 1.0%` |
| 全城 `bus-stops.ts` | 候车亭前檐站名灯箱带 | `FASCIA_TEXT_WIDTH × FASCIA_TEXT_HEIGHT` | 严格 `W/H` 对齐 | 严格与物理同比例 | 一致 | `< 0.5%` |
| 全城 `bus-stops.ts` | 候车亭背板灯箱（路线图 + 电子屏/文旅） | 按背板实尺寸精确匹配 | 与像素格一致 | 共享单一 CanvasTexture | 一致 | `< 1.0%` |

## 4. IDOK-1212 桂林·桂花主题打卡公交站装扮规格（全城合批渲染）

- **刷新策略**（`web/src/traffic/bus-stop-osmanthus.ts`）：5 处固定站（桂林北站 `0/1`、乐群路口 `72/76`、艺术馆 `77/78`、解放西路 `81/84`、桂林站 `137/139/144/145`）100% 必刷；其余站点按 `high` 48%（商圈/枢纽）、`medium` 22%（主干道走廊）、`low` 8%（外围）无状态确定性哈希刷新（同站名对向同开闭，不消耗 `simRandom.draws()`），支持 `?osmanthus=all|off`、`?osmanthusSeed=<n>` 及 `?replay=` 对齐。
- **紧凑亭净空开槽**：8 座位于 `2.0–2.7 m` 窄分车带/机非隔离带上的固定站采用紧凑候车亭尺寸（`front = -0.15 m`, `depth = 1.10 m`, 长度 `3.2 / 3.8 / 4.2 m`），`emitRoadDividers` 与 `buildRoadBarriers` 按 `FIXED_SHELTER_CUTOUTS` 同步开槽避让防穿模；桂林站 `144/145` 保留站前雨棚下独立桂花站牌。
- **立体造型与合批**（`web/src/traffic/bus-stop-osmanthus-mesh.ts` / `geom.ts` / `atlas.ts` / `glyphs.ts`）：全城挂 `'G2 bus stops'` 下仅增 4 次 draw call（曲面三叶丛 `InstancedMesh`、立体四蕊花团 `InstancedMesh`、112 三角四瓣丹桂大花 `InstancedMesh`、单面渲染 `FrontSide` 合成网格），零动态 `PointLight`，夜景经 `atmo.uNight` 触发顶字/花墙暖金洗墙及左侧 `HELLO GUILIN / 你好桂林` 蓝灯箱冷内透光。

| 部件 / 贴图区 | 色值 / 尺寸 | 说明 |
|---|---|---|
| 金桂 / 银桂花簇 | `#E8C43A`–`#CF961A` / `#F2E9C2`–`#ECDFB0` | 预降饱和度适配日间 `×1.22` 色彩增益，粗糙度 `0.84` |
| 巨型四瓣丹桂 | `#9A3D06` 花心 → `#E89416` 瓣体 → `#F2B938` 瓣缘 | 檐口 3 朵 + 花墙 3 朵 + 站牌 1 朵 |
| 底层衬底叶丛 | `#26441D`–`#466832` | 四边外溢并锚定前檐垂枝防悬空 |
| 立体书法「桂林」 | 顶面 `#F4F3ED` / 侧面 `#A4AAB0` | `MaShanZheng` 加粗至约 18% 字高，外凸 7.2 cm 带花墙投影 |
| 左侧浅蓝灯箱 & 立牌 | `#81BCCD` → `#C4E4EC`，墨绿 `#254C3C` 字 | 2.8 cm 金属实框防 Z-fighting；仅宽人行道开地面黄底异形立牌 |
| 共享 `1024²` 图集 | 顶棚 `916×180`、灯箱 `456×556`、立牌 `396×576`、站牌顶徽 `490×160` | 全部 `FrontSide` 单面防背透反字 |
