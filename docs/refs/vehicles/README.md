# 桂林街头载具实拍参考与调研记录（IDOK-1042）

> 状态：记录
> 负责范围：33 款中国/桂林街头常见汽车（轿车/轿跑/微电/SUV/硬派越野/MPV/皮卡/微卡/中巴/桂林官方车队）与 12 款广西本土电动车/电摩（国标小电驴、共享电车、平踏通勤、龟王、机甲、极简光环、鹅卵石、鹰嘴巡鹰、鬼火、拉货载重、外卖专车、长途巡航）的轮廓比例、色板与灯光材质调研
> 代码入口：`web/src/look/vehicle-material.ts`、`web/src/walk/car-catalog.ts`、`web/src/walk/car-shapes.ts`、`web/src/walk/car-models.ts`、`web/src/walk/two-wheel-catalog.ts`、`web/src/walk/scooter-shield.ts`、`web/src/walk/two-wheel-models.ts`、`web/src/walk/vehicle-model.ts`、`web/src/traffic/models.ts`
> 最后核对：2026-12-07

以下公开 Wikimedia Commons 页面仅作为车型轮廓比例、轮毂灯语、材质层次与桂林本土涂装/牌照位的研究出处记录（各页摄影作者与 CC BY-SA / CC0 许可协议均详见对应 Wikimedia Commons 文件页）。为遵守公开仓第三方图片版权与隐私规范，**仓库不提交第三方实拍二进制原图，文中不保留完整真实车牌号**；游戏内全部代码、车型 ID、色板与界面严格遵守 `AGENTS.md` 内容规则，**零真实品牌车标、零英文品牌拼写、零商业外卖标识与共享平台品牌色**。

## 1. 核心实拍参考出处（汽车 + 两轮电摩）

| 编号 | 类别 | 视角与特征要点 | Wikimedia Commons 出处 |
|---|---|---|---|
| 01 | 桂林新能源出租车 | 宝蓝上身 + 银灰下裙、白壳梯形顶灯（翠绿空车）、8 位新能源绿牌 | https://commons.wikimedia.org/wiki/File:(CHN-Guangxi)_Anda_Taxi_Weltmeister_E5_%E6%A1%82CD39561_2024-11-27.jpg |
| 02 | 桂林燃油出租车 | 通体枣红金属漆、白壳顶灯（朱红有客）、7 位深蓝牌 | https://commons.wikimedia.org/wiki/File:(CHN-Guangxi)_Fenghua_Taxi_Changan-Suzuki_Alivio_%E6%A1%82CT2802_2024-11-25.jpg |
| 03 | 标准家用三厢轿车 | 珍珠白标准三厢比例、平直腰线、横向镀铬格栅 | https://commons.wikimedia.org/wiki/File:2018_SAIC-Volkswagen_Lavida_(front).jpg |
| 04 | 现代运动三厢轿车（前） | 钛灰低趴前脸、细长箭羽 LED 前灯、新能源绿牌位 | https://commons.wikimedia.org/wiki/File:BYD_Qin_Plus_006.jpg |
| 05 | 现代运动三厢轿车（后） | 溜背 C 柱、贯穿式深红尾灯带、后杠牌照凹槽 | https://commons.wikimedia.org/wiki/File:BYD_Qin_Plus_007.jpg |
| 06 | 紧凑 SUV（前） | 高厚车头、大嘴格栅、双色五辐轮毂、黑塑料轮眉 | https://commons.wikimedia.org/wiki/File:BYD_Song_Plus_001.jpg |
| 07 | 紧凑 SUV（后） | 全周哑光黑护板、鲨鱼鳍、尾翼与贯穿尾灯 | https://commons.wikimedia.org/wiki/File:%D0%90%D0%BB%D0%BC%D0%B0%D1%82%D1%8B,_BYD_Song_Plus_%D0%BD%D0%B0_%D0%A8%D0%B5%D0%B2%D1%87%D0%B5%D0%BD%D0%BA%D0%BE.jpg |
| 08 | 新能源低风阻 SUV | 浅银金属漆、封闭低风阻前脸与低风阻轮毂 | https://commons.wikimedia.org/wiki/File:%D0%91%D1%83%D1%85%D0%B0%D1%80%D0%B0,_BYD_Song_Plus_%D0%BD%D0%B0_%D0%A0%D1%83%D1%88%D0%BD%D0%BE%D0%B8-%D0%9D%D0%B0%D0%BC%D0%B0%D0%B7%D0%B3%D0%BE%D1%85%D0%B5.jpg |
| 09 | 国民微面 / MPV（前） | 短陡前鼻、窄体方正厢体、车顶双纵轨 | https://commons.wikimedia.org/wiki/File:2018_Wuling_Hongguang_S_(front).jpg |
| 10 | 国民微面 / MPV（后） | 近垂直方正尾门、大号竖置红白尾灯、高位刹车灯 | https://commons.wikimedia.org/wiki/File:2018_Wuling_Hongguang_S_(rear).jpg |
| 11 | 广西城市方盒微电 | 短轴高顶双门方盒、大圆角灯槽与紧凑轮拱（2.9–3.0 m） | https://commons.wikimedia.org/wiki/File:Wuling_Hongguang_Mini_EV_001.jpg |
| 12 | 商务旗舰 MPV | 大尺寸直瀑前格栅、平直悬浮顶与水平贯穿尾灯 | https://commons.wikimedia.org/wiki/File:Buick_GL8_Avenir_001.jpg |
| 13 | 硬派越野 SUV | 方正机盖、外露前后管式护杠、圆灯横杠格栅、外挂全尺寸备胎与车顶框 | https://commons.wikimedia.org/wiki/File:Tank_300_002.jpg |
| 14 | 大型双排皮卡 | 独立凹槽货斗、龙门架、侧踏板与高离地越野胎 | https://commons.wikimedia.org/wiki/File:Great_Wall_Pao_001.jpg |
| 15 | 景区中巴客车 | 平头高顶大侧窗、右侧折叠乘客门、车顶白壳空调、双臂长后视镜 | https://commons.wikimedia.org/wiki/File:Toyota_Coaster_in_China.jpg |
| 16 | 国标电动自行车 | 纤细低跨管架、独立复古圆灯、细胎、裸管车把、曲柄脚踏 | https://commons.wikimedia.org/wiki/File:Niu_UQi_Sport_Electric_Scooter.jpg |
| 17 | 共享国标电动自行车 | 粗主梁内置电池、圆管防盗车筐、扫码盒与尾座锁（游戏内锁定石板青 `0x5e7680`） | https://commons.wikimedia.org/wiki/File:20211229_Didi_shared_electric_bicycles_in_Sui_County.jpg |
| 18 | 广西宽体踏板电摩（侧） | 全包围宽厚壳体、低平踏板（无脚踏）、双人长坐垫、宽胖胎、铸铝平叉 | https://commons.wikimedia.org/wiki/File:Yadea_G5_2023-09-24.jpg |
| 19 | 广西宽体踏板电摩（前） | 宽厚盾形前护板（12–16 cm 闭合颊壁）、内嵌扁宽 LED 大灯与日行灯带 | https://commons.wikimedia.org/wiki/File:Yadea_G5_front_2023-09-24.jpg |
| 20 | 广西宽体踏板电摩（后） | 肥厚大座桶尾壳、U 型扶手、内嵌 LED 尾灯与 `桂C` 摩托车牌架 | https://commons.wikimedia.org/wiki/File:Yadea_G5_rear_2023-09-24.jpg |

## 2. 广西街头两轮车（“电摩”）深度分类映射（12 款原创架构）

广西（桂林/南宁/柳州）街头口语称“电动车”，主力实为宽体电摩与轻摩：
1. **国标轻便系（2 款）**：`ebike_std`（经典低跨细管+脚踏曲柄+铁丝筐）、`ebike_shared`（石板青 `0x5e7680` 粗主梁+防盗筐+双扫码盒）。
2. **复古圆润系（2 款）**：`emoto_guiwang`（大圆灯+全周镀铬防撞护杠+双人厚沙发坐垫的经典“龟王”）、`emoto_pebble`（宽圆角胶囊灯+暖奶油前饰框与流线色带+隐藏式尾把的都市萌系踏板）。
3. **机甲/极简科技系（2 款）**：`emoto_mecha`（折面双层贴壳装甲+悬浮分段尾灯+切面方把壳）、`emoto_halo`（超大圆环光圈大灯+粗黑护杠+双 `[ ]` 尾灯）。
4. **运动街车系（2 款）**：`emoto_xunying`（尖锐俯冲鹰嘴+羊角扶手+红簧气瓶减震的经典“巡鹰”）、`emoto_guihuo`（上翘尖鸭尾+阶梯坐垫+短尾牌架+红圈轮与金簧减震的经典“鬼火”）。
5. **民生营运与长途系（4 款）**：`emoto_commuter`（平踏飞翼灯实用主力）、`emoto_cargo`（加长平踏载货板+前粗防撞杠+带侧翼重型钢网尾架的菜市/批发拉货王）、`emoto_delivery`（双斜撑方管托架+纯色无标保温箱+前挡手机架的外卖专车）、`emoto_cruiser`（宽体三连矩阵灯+实心中高风挡+带托架一体尾箱的长途巡航电摩）。

## 3. 33 款汽车 × 10 色黑白灰银主导策略

- **色彩分布贴合真实中国/桂林街道**：普通民用与行政车型 7 个中性色（极地珍珠白、暖瓷象牙白、曜石黑、午夜黛墨灰、液态金属银、水泥中灰、深钛金灰/摩卡枪灰）权重合计 **74–76%**，个性微电/跑车 **72%**，商用/货车/中巴 **78%**，其余 3 槽为克制高级的车型专属金属/莫兰迪色。
- **反撞色与分层材质**：7 个中性色拉足明度与冷暖阶梯，10 辆同款并排肉眼零撞色；深色漆面抑制俯视天光泛白保持钢琴烤漆感，竖直侧窗抑制水平乳白带保持通透暗墨绿蓝，白天未刹车尾灯克制暗红、夜间自然亮起并投射无光源地面光池。
