# 开发文档索引

> 状态：现行
> 负责范围：全部开发文档的目录和规范
> 代码入口：`docs/`、`scripts/docs-check.mjs`
> 最后核对：2026-12-08

写文档和改文档的规则见仓库根目录 [`AGENTS.md`](../AGENTS.md)「文档规则」。新文档从 [`_template.md`](_template.md) 复制。**每个 `docs/` 下的 Markdown 文件和子目录都必须在本页登记**，`npm run docs:check` 会检查。

状态说明：**现行**＝和代码一致、会持续维护；**草案**＝方案未定或未实现；**记录**＝一次性的调研、评审、验收材料，不再维护，只作参考。标「现行」的文档都带头部信息块，并在「最后核对」日期对照过代码。

## 总览与计划

| 文档 | 内容 | 状态 |
|---|---|---|
| [plan.md](plan.md) | 第一期计划：山水城市漫游 | 记录 |
| [plan-2.md](plan-2.md) | 第二期计划：开放城市沙盒、核心循环、里程碑、性能底线 | 现行 |

## 运行时架构（引擎层）

| 文档 | 内容 | 状态 |
|---|---|---|
| [chunk-format.md](chunk-format.md) | 世界分块二进制格式 | 现行 |
| [game-loop.md](game-loop.md) | 固定步长调度器：注册、顺序、读写边界与计时 | 现行 |
| [play-modules.md](play-modules.md) | 副玩法统一接口：进入、退出、每帧更新、释放资源与泄漏检查 | 现行 |
| [replay.md](replay.md) | 带种子随机数、输入录制与 `?replay=` 确定性回放 | 现行 |
| [entry.md](entry.md) | 进场加载阶段、失败文案分档与重试 | 现行 |
| [graphics.md](graphics.md) | 主相机渲染管线、色调映射、后处理 | 现行 |
| [gpu-guide.md](gpu-guide.md) | 电脑浏览器硬件加速未开（软件渲染）的检测与设置引导 | 现行 |
| [multiplayer.md](multiplayer.md) | 联机服务、共乘、视野裁剪 | 现行 |
| [vehicle-models.md](vehicle-models.md) | 汽车 / 国标电动自行车 / 宽体电摩程序化车模、车辆分层材质、车流夜间地面光池 | 现行 |
| [mount-anim.md](mount-anim.md) | 上下车动画（汽车开门入座、两轮跨上跨下）、下车速度门槛、远端重演 | 现行 |
| [world-time.md](world-time.md) | 全服统一时间 | 现行 |
| [checkpoints.md](checkpoints.md) | 存档点：玩法已撤除（IDOK-1100），只保留存档字段兼容 | 现行 |
| [telemetry.md](telemetry.md) | 性能遥测上报字段 | 现行 |
| [perf-budget.md](perf-budget.md) | 目标设备档位、帧预算表、分系统计时字段定义 | 现行 |
| [perf-gate.md](perf-gate.md) | 基准路线、判定阈值与 PR 性能报告读法 | 现行 |
| [testing.md](testing.md) | 测试分层：单测、浏览器回归、截图、性能，改什么跑什么 | 现行 |
| [perf-audit.md](perf-audit.md) | 城区渲染体检 | 记录 |
| [perf-g5.md](perf-g5.md) | G5 默认街头车流复测 | 记录 |

## 世界与数据管线

| 文档 | 内容 | 状态 |
|---|---|---|
| [world-pack.md](world-pack.md) | 世界包怎么构建、步骤登记、版本号、改动对比与回退 | 现行 |
| [landmark-pipeline.md](landmark-pipeline.md) | 地标和街道生成约定 | 现行 |
| [peak-shapes.md](peak-shapes.md) | 具名峰实景参考、真实高度、平面尺度与分方位轮廓剖面 | 现行 |
| [world-editor.md](world-editor.md) | 世界编辑器：地标微调、地图点位、问题区域（管理后台） | 现行 |
| [audit-connectivity.md](audit-connectivity.md) | 全城地形、街道、水岸、桥头、建筑与碰撞衔接审计及回归门 | 现行 |
| [foundation-repair.md](foundation-repair.md) | 地基地形、街道、水岸、桥梁与建筑的修复方案及全城验收基线 | 草案 |
| [foundation-repair/](foundation-repair/) | 地基问题的热点坐标与审计记录 | 记录 |
| [map-landmarks.md](map-landmarks.md) | 地图徽标：地标点位清单、坐标口径、密度约束与验收 | 现行 |
| [landmarks.md](landmarks.md) | 地标精模清单 | 记录 |
| [landmark-roadmap-open-world.md](landmark-roadmap-open-world.md) | 全域地标梳理与建模优先级 | 记录 |
| [landmark-alignment-56.md](landmark-alignment-56.md) | 地标成品几何与底图对齐 | 记录 |
| [seams.md](seams.md) | 地标边界审计 | 记录 |
| [dam-shorelines.md](dam-shorelines.md) | 坝区水岸验收 | 记录 |
| [railway-crossings.md](railway-crossings.md) | 可玩区路铁交点 | 现行 |
| [traffic-signals.md](traffic-signals.md) | 红绿灯数据唯一真源 | 现行 |
| [traffic-vehicles.md](traffic-vehicles.md) | 通用车辆核心（交规驾驶、IDM、换道、让行、死锁） | 现行 |
| [traffic-rt.md](traffic-rt.md) | 服务端城市车流（rt 托管、兴趣管理、二进制帧、离线回退、运营面板） | 现行 |
| [traffic-pedestrians.md](traffic-pedestrians.md) | 行人与非机动车核心（行人灯三态、横道、避让不穿模、电动车两次过街） | 现行 |
| [traffic-services.md](traffic-services.md) | 服务车辆：公交固定线路、进出站、线路匹配、出租车/执勤接入 | 现行 |
| [bus-routes.md](bus-routes.md) | 公交线路 | 现行 |
| [trees.md](trees.md) | 行道树与滨水树种调研及建模规范 | 现行 |
| [schools.md](schools.md) | 学校地标 | 现行 |
| [lize-bridge.md](lize-bridge.md) | 翊武路到丽泽桥 | 记录 |
| [ronghu-orientation.md](ronghu-orientation.md) | 榕湖朝向复核 | 记录 |
| [ronghu-angle-inventory.md](ronghu-angle-inventory.md) | 榕湖周边地标朝向数据表 | 记录 |
| [helicopter-site.md](helicopter-site.md) | 直升机停机坪选址 | 记录 |
| [reference.md](reference.md) | 实景参考 | 记录 |
| [refpack.md](refpack.md) | 建模前实景参考包规范 | 现行 |
| [layout/](layout/) | 北站、桂林十七、桂林十八、中山北路等局部布局说明 | 现行 |
| [refs/](refs/) | 各地标实景参考资料（每个子目录一个地标，管线 `pipeline/landmark-refs.json` 引用） | 记录 |
| [schools/](schools/) | 学校参考图（[schools.md](schools.md) 配图） | 现行 |
| [rail-sections/](rail-sections/) | 铁路分段数据与截图 | 记录 |
| [shizijie/](shizijie/) | 十字街片区契约、布局、导视（`reality-spec.md`、`idok-385-method.md` 为记录） | 现行 |
| [xiaoxianggang/](xiaoxianggang/) | 小香港片区契约与计划（`plan.md`、`refs/` 为记录） | 现行 |
| [yangqiao/](yangqiao/) | 阳桥片区资料与验收图 | 记录 |
| [ronghu-ferry/](ronghu-ferry/) | 榕湖渡船控制截图 | 记录 |

## 玩法系统

| 文档 | 内容 | 状态 |
|---|---|---|
| [commerce-shops-spec.md](commerce-shops-spec.md) | 商圈玩法技术契约：经济、存档 | 记录 |
| [mifen-gameplay-research.md](mifen-gameplay-research.md) | 米粉馆经营玩法与数值调研 | 记录 |
| [character-creator.md](character-creator.md) | 角色创建（捏人） | 现行 |
| [combat.md](combat.md) | 徒步拳击与救援 | 现行 |
| [fishing.md](fishing.md) | 钓鱼 | 现行 |
| [youcha.md](youcha.md) | 打油茶 · 金龍寨：解放西路一楼现捶现煮、客流计价、钱匣入账 | 现行 |
| [rongdong.md](rongdong.md) | 七彩溶洞：普陀山西壁脚洞口、提灯转镜石折彩光点灯芯、洞册收集 | 现行 |
| [fujia-board.md](fujia-board.md) | 富甲天下桌游：规则、角色、道具、拍卖交易、对局界面 | 现行 |
| [noodle-delivery.md](noodle-delivery.md) | 米粉外卖：手感、送达反馈、赏金拆项、好玩指标 | 现行 |
| [stamina.md](stamina.md) | 跑步体力：一段式冲刺、力竭与回充数值、体力匣 HUD | 现行 |
| [swimming.md](swimming.md) | 游泳系统：入水切换、泳姿动作、氧气条、上岸边界与水体波纹水花 | 现行 |
| [smoking.md](smoking.md) | 抽烟玩法 | 现行 |
| [shops.md](shops.md) | 商铺与全城分店 | 现行 |
| [boutique.md](boutique.md) | 漓尚服饰：换装货架（1600 件服装）与街拍局 | 现行 |
| [taxi.md](taxi.md) | 龟龟打车 | 现行 |
| [emoto-mod.md](emoto-mod.md) | 电摩车型与改装件、炫酷值、乐群路改装台、「炸街」计分挑战 | 现行 |
| [car-rental.md](car-rental.md) | 路边租车：街边汽车闯荡模式 ¥8 租用、车顶「租车 ¥8」提示 | 现行 |
| [stall.md](stall.md) | 三轮车摆摊底座：展开收摊、选点、客流、顾客、钱箱结算、摊种插件接口、酸嘢摊 | 现行 |
| [stall-luosifen.md](stall-luosifen.md) | 三轮车螺蛳粉摊：烫粉舀汤加料、口味要求、臭味招客 | 现行 |
| [stall-bbq.md](stall-bbq.md) | 三轮车烧烤摊：上串翻面、扇火刷油撒料、火候判定、夜宵高峰 | 现行 |
| [tricycle-rental.md](tricycle-rental.md) | 三多路三轮车行：租车 / 还车、押金退款与没收、租约看门狗、商用三轮载具 | 现行 |
| [hospital.md](hospital.md) | 桂林市人民医院室内与 120 急救送医 | 现行 |
| [helicopter.md](helicopter.md) | 观光直升机资产接口 | 现行 |
| [ambient-audio.md](ambient-audio.md) | 环境声音 | 现行 |
| [qixing-park.md](qixing-park.md) | 七星公园游览取景与休闲挂钩 | 现行 |
| [gameplay-map-pins.md](gameplay-map-pins.md) | 全城玩法地图图标与新玩法强制登记规范 | 现行 |
| [update-cards.md](update-cards.md) | 玩家更新介绍卡 | 现行 |

## 账号与服务端接口

| 文档 | 内容 | 状态 |
|---|---|---|
| [aggregated-login.md](aggregated-login.md) | 聚合登录接入参考 | 记录 |
| [cloud-save.md](cloud-save.md) | 存档 schema、版本迁移与登录存档同步 | 现行 |
| [economy.md](economy.md) | 服务端权威经济：结算规则、接口、金额流水 | 现行 |
| [citizen.md](citizen.md) | Guilin Pass（原市民卡）接口 | 现行 |
| [intro.md](intro.md) | 入场影片：主循环里的实时镜头、世界内客机与两江跑道降落 | 现行 |
| [onboarding.md](onboarding.md) | 新手引导与 Guilin Pass 领取、打车首单免费 | 现行 |
| [newbie-tour.md](newbie-tour.md) | 新手带玩「桂林第一天」：九章 39 步任务链、手机消息向导、奖励 | 现行 |
| [chat.md](chat.md) | 游戏内聊天 | 现行 |
| [feedback.md](feedback.md) | 用户反馈与邮箱账号 | 现行 |
| [mcp.md](mcp.md) | MCP 服务：19 个工具、只读 SQL 约束、打码与配额 | 现行 |

## 设计规范

| 文档 | 内容 | 状态 |
|---|---|---|
| [style.md](style.md) | 画风：青绿山水 · 低多边形 | 现行 |
| [ui.md](ui.md) | UI 体系「山水印」 | 现行 |
| [design-rules.md](design-rules.md) | 界面设计规则与审查清单 | 现行 |
| [brand/](brand/) | 品牌素材源文件 | 现行 |
| [credits.md](credits.md) | 原创资产授权与署名 | 现行 |

## 记录（调研、评审、验收）

不再维护，只作参考。

| 目录 | 内容 |
|---|---|
| [research/](research/) | 专题调研 |
| [review/](review/) | 分段评审材料 |
| [reviews/](reviews/) | 单个 issue 的评审材料 |
| [qa/](qa/) | 专项验收材料 |
| [perf/](perf/) | 性能专项数据 |
| [M3 Pro 三跑与回归验证](perf/2026-12-04-m3-pro.md) | 三条路线波动与增加 200 个网格的实测 |
| [perf-audit/](perf-audit/) | 渲染体检截图 |
| [xp-schedule/](xp-schedule/) | 协作排期与合并记录 |

## 规划中的文档

暂无。
