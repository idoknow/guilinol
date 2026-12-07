# 桂林老街青石板铺装参考素材与实测 PBR 规格（IDOK-1039）

> 状态：现行  
> 负责范围：IDOK-1039 桂林老街青石板铺装（东西巷、正阳步行街、大圩/兴坪老街、靖江王城院落与雨天湿滑光学）实拍参考图、出处链接与色板/法线/粗糙度/水洼规格  
> 代码入口：`web/src/look/bluestone.ts`、`web/src/look/tiles.ts`、`web/src/look/night.ts`、`web/src/look/urban-ground.ts`、`web/src/landmarks.ts`  
> 最后核对：2026-12-06

本目录收录经双轮视觉盲审（零水印、地面清晰、排除跑题与非青石板误判）精选出的 **15 张实拍参考图**，覆盖桂林老街步行主街、百年窄巷、古建院落、超近景灰岩微结构包浆、桂林白天雨中与正宗桂林雨夜铺装光学。

## 1. 参考图与出处清单

| 文件名 | 分辨率 | 类别 | 许可/来源类型 | 出处链接 | 观察要点 |
|---|---|---|---|---|---|
| `01_main_dongxixiang_dry_closeup.jpg` | 1200×801 | 主街·干燥近景 | 实拍摄影（无水印） | https://bbs.zol.com.cn/dcbbs/d33991_33042_0.html | 桂林东西巷状元廊：最准自然色温、剁斧面肌理、单块暖冷微差、中轴微磨平、两侧纵向条石收边 |
| `02_main_xijie_dry_sunlight.jpg` | 1280×964 | 主街·强光老石 | CC BY-SA 3.0 (Wikimedia Commons) | https://commons.wikimedia.org/wiki/File:West_Street_Yangshuo.jpg | 阳朔西街：本地喀斯特灰岩暖灰包浆、自然崩边、浅暖褐矿脉斑与泥沙填缝 |
| `03_main_dongxixiang_street_mid.jpg` | 1280×1280 | 主街·长街中景 | 实拍摄影（无水印） | https://k.sina.cn/article_6351062146_p17a8d848202700ufqz.html | 桂林东西巷：横向长条青石板工字错缝与两侧纵向大条石收边韵律（注：后期偏冷，仅参考铺法勿采色） |
| `04_alley_daxu_ancient_moss.jpg` | 600×900 | 窄巷·百年青苔 | 实拍摄影（无水印） | https://bbs.zol.com.cn/dcbbs/d17_78068.html | 桂林大圩古镇：厚重宽大青石板、宽深缝隙夹深橄榄微苔、中轴百年温润包浆 |
| `05_alley_xingping_mixed_dry.jpg` | 800×533 | 窄巷·混铺老街 | 实拍摄影（无水印） | https://k.sina.com.cn/article_7266373875_1b11c10f300100j69w.html | 桂林兴坪古镇：多规格矩形/方形老石板自由错缝混铺与廊檐地面衔接 |
| `06_courtyard_jingjiang_axis.jpg` | 1280×853 | 院落·礼制御道 | CC BY 2.0 (Wikimedia Commons) | https://commons.wikimedia.org/wiki/File:Jingjiang_Princes_City_89797-Guilin_(49040298303).jpg | 桂林靖江王城承运殿：平切大石中轴御道 + 两侧立砌小青砖花街带 + 外侧剁斧条石 |
| `07_courtyard_jingjiang_garden.jpg` | 1400×933 | 院落·园林碎拼 | 实拍摄影（无水印） | https://k.sina.com.cn/article_2117127492_p7e30cd4402700ihu4.html | 桂林独秀峰·靖江王府侧院：不规则多边形青石碎拼 + 浅灰平缝 + 直线青石路缘 |
| `08_closeup_guibei_ancient_patina.jpg` | 1400×787 | 超近景·包浆微结构 | 官网高清实拍（无水印） | https://www.huangyao.cn/articleDetail.html?articleId=150&columnId=64 | 桂北喀斯特灰岩青石板超近景：干态中轴百年包浆高光、两侧粗凿剁斧、白色方解石细脉、溶蚀小坑与宽圆倒角 |
| `09_rain_dongxixiang_day_wet.jpg` | 1280×720 | 雨天·白天东西巷 | CC0 (Wikimedia Commons) | https://commons.wikimedia.org/wiki/File:%E6%A1%82%E6%9E%97%E4%B8%9C%E8%A5%BF%E5%B7%B7.jpg | 桂林东西巷牌坊口雨中实拍：干→湿深暗压低、局部低洼镜面水洼与灰白阴天天光反射 |
| `10_rain_dongxixiang_night_wet.jpg` | 1400×1035 | 雨夜·正宗东西巷 | 实拍摄影（无水印） | https://apply.guilinlife.com/ljhbsyds/info/id/406 | 桂林东西巷牌坊口正宗雨夜：湿暗砖缝将暖橙红店招/灯笼倒影切碎为鳞片状光斑 |
| `11_rain_xijie_day_wet.jpg` | 720×432 | 雨天·白天西街 | 实拍摄影（无水印） | https://touch.travel.qunar.com/comment/4778859 | 阳朔西街白天雨中：宽幅大石板银白天空反射带与檐下干湿过渡 |
| `12_rain_alley_uneven.jpg` | 800×1200 | 雨天·起伏石板 | 图虫实拍（无水印） | https://tuchong.com/5409687/138888592/ | 窄巷起伏石板破碎天光反射与湿黑宽缝（仅取形态与光学，禁采湘西偏棕色） |
| `13_rain_alley_eaves_gradient.jpg` | 800×1200 | 雨天·檐下梯度 | 图虫实拍（无水印） | https://tuchong.com/5409687/138888592/ | 清楚展示“中轴淋湿高反光 vs 两侧挑檐下暗糙半干带”横向湿度梯度 |
| `14_rain_puddle_micro_ref.jpg` | 1280×960 | 雨夜光学·水洼微距 | CC BY-SA 4.0 (Wikimedia Commons) | https://commons.wikimedia.org/wiki/File:After_rain_in_winter_evening,_wet_cobblestone_street_Steinweg_Marburg_(Germany)_with_bicycle_and_reflection_of_lights_in_a_puddle_2017-01-04.jpg | 低洼静水镜面水洼（水平法线）vs 周边薄水膜粗糙石面微距光学对比（非桂林铺材） |
| `15_rain_night_streaks_ref.jpg` | 1280×857 | 雨夜光学·长街倒影 | CC BY-SA 3.0 (Wikimedia Commons) | https://commons.wikimedia.org/wiki/File:XN_Muenster_Meimel_179.jpg | 长街路灯在湿石面上拉长的破碎光柱光学规律（非桂林铺材） |

## 2. 桂林喀斯特灰岩青石板实测 PBR 规格

### 2.1 真实干燥色板（sRGB Albedo，严禁发蓝、发紫、塑料感）
- **核心基准（极低饱和度 HSV S = 2%–7%）**：
  - 东西巷/正阳步行主街标准干态：`#76797B` ~ `#8C8F90`（基准锚点 `#818384`）
  - 暖石青灰 / 强日光风化老石（西街/局部暖块）：`#8D8982` ~ `#9E9A93`（偶见碳酸盐岩淡暖褐矿脉斑 `#998D83`）
  - 百年老巷/背阴深青灰（大圩/江南巷）：`#5B6063` ~ `#6E7376`
  - 块间随机漂移：明度 **±8%–14%**（含 8%–12% 深炭灰 `#585A5C` 或浅风化石 `#9A9894` 跳点）；色温极克制，**R−B 保持在 −6 ~ +10**。
- **砖缝、泥沙与微苔**：
  - 规整窄缝深槽 AO：`#2B2D2F` ~ `#3E3F40`（禁止纯黑 `#000000`）
  - 老街干燥填沙尘土：`#6D675D` ~ `#847C70`
  - 窄巷宽缝与岸边/墙脚微苔：`#39462E` ~ `#4E5B3A`（低饱和深橄榄墨绿，仅限深缝与潮湿区）
- **微观原生肌理**：
  - 极细不规则白色方解石矿脉（`#B8BEC2`–`#CDD2D6`，宽 1–3 mm，低密度随机）
  - 人工剁斧凿痕、小溶蚀麻坑与 5–15 mm 磨圆倒角 / 局部微崩边

### 2.2 四类场景铺法分区规格

| 区域类型 | 对应游戏片区 | 单块规格（米）与错缝 | 砖缝宽度与深浅 | 典型风格特征 |
|---|---|---|---|---|
| **① 规整大青石条板（主街）** | 东西巷广场（`wangcheng_market`）、正阳步行街（`zhengyang`）、十字街老街衔接 | `0.80–1.05 × 0.36–0.44 m`，随机长度 1/2–1/3 工字错缝 | `7–12 mm`，深 `3–5 mm` 清晰凹槽 | 块间微倾斜法线、中轴微包浆、规整但不呆板 |
| **② 古巷不规则老青石（窄巷）** | 江南巷（`dongxixiang`）、东西巷支巷、周边老街窄巷 | `0.55–1.10 × 0.40–0.60 m`，非等宽自由错缝 | `12–22 mm`，深 `6–14 mm`，嵌土+微苔 | 宽圆老倒角、较强单块沉降倾角与高低差、中轴百年干态包浆（Roughness 低至 `0.34–0.48`） |
| **③ 滨水/湖岸条石步道** | 榕湖/古南门（`ronghu`/`gunanmen`）、逍遥楼滨江步道（`xiaoyao_tower`）、漓江/杉湖岸线步道 | `0.65–0.90 × 0.34–0.42 m`，顺岸折线工字错缝 | `6–10 mm`，深 `2–4 mm` | 偏潮温润青灰、边缘含轻微水汽暗化与零星缝隙微苔 |
| **④ 古建院落礼制石坪** | 靖江王城（`jingjiang`）、独秀峰（`duxiu`）、伏波/叠彩古建台坪 | `0.85–1.05 × 0.50–0.62 m` 规整方正大青石 | `5–8 mm`，深 `2–3 mm` 细密浅缝 | 平切庄重、低色差偏移、与石阶及古墙基柔和衔接 |

### 2.3 雨天湿滑与局部薄水洼物理规律
- **干 → 湿明度压缩**：多孔灰岩吸水后漫反射压暗至干态的 **45%–62%**（湿缝更暗，sRGB `#1E2022`–`#2B2C2E`）。
- **四层非均匀湿度（严禁整面均匀刷油）**：
  1. 局部高凸/半遮蔽石面：粗糙度 `0.26–0.42`，保留剁斧微凹凸颗粒高光；
  2. 露天湿润主石面薄水膜：粗糙度 `0.14–0.26`，每块石板因 1°–3° 微倾角呈现错落棋盘状破碎天光反射；
  3. 踩磨包浆亮湿带：粗糙度 `0.08–0.16`，高光连贯但在砖缝处立刻截断；
  4. **低洼积水洼 Puddles（占路面 10%–22%）**：聚集在低频地形微凹与石板沉降洼坑/砖缝交汇处；水洼内法线强制拉平为水平 `(0,1,0)` 并叠轻柔雨滴扩散涟漪、粗糙度 `0.02–0.05`、Schlick Fresnel (`F0=0.02`) 在掠射角强反射阴雨亮灰天空（白天）或拉长破碎暖黄灯笼/路灯光柱（夜晚），正俯视透出深暗湿青石底。
