# 网上桂林性能遥测

> 状态：现行
> 负责范围：浏览器性能遥测的上报格式、隐私口径、服务端存储与管理员统计接口。
> 代码入口：`web/src/telemetry.ts`、`web/src/session-metrics.ts`、`web/src/play-funnel.ts`、`server/telemetry.mjs`、`server/admin-analytics.mjs`、`web/src/admin-funnel.ts`、`web/src/mission-telemetry.ts`、`server/admin-loop.mjs`、`web/src/admin-loop.ts`
> 最后核对：2026-12-06

浏览器向同源的 `POST /api/t` 发送 JSON。默认全量采样，构建时通过 `VITE_TELEMETRY_SAMPLE_RATE` 设为 0–1。会话标识是每次打开页面生成的 UUID。每 30 秒发送一次，切到后台或离开页面时补发。单批 UTF-8 正文上限 3900 B，服务端流式拒绝超过 4096 B 的请求。每个来源 IP 每分钟最多 90 批；内存限流表最多 8192 个 IP，满了淘汰最久没出现的 IP，不会让新 IP 一律 429（`createRateLimiter`，`npm run test:backend-consistency`）。成功返回 204，格式错误返回 400，跨域返回 403，超限返回 413 或 429。

| 字段 | 含义和单位 |
| --- | --- |
| sid / context / rows | 本次访问的随机标识、设备与版本信息、事件列表 |
| build / world / quality | version.json 的 Git SHA、实际 manifest 字节的 SHA-256、渲染档位（当前固定 default） |
| device / os / browser / gpu | mobile 或 desktop、系统与浏览器类别、WebGL 公开的渲染器名 |
| memory / cores / width / height / dpr | 浏览器提供的内存档位 GiB、逻辑处理器数、屏幕 CSS 像素和像素比 |
| effectiveType / rtt / downlink | 浏览器提供的连接类型、估计 RTT 毫秒、估计下行 Mbps |
| navigation | dns、tcp、tls、ttfb 为阶段耗时 ms，dcl、load 为自导航起点算起的 ms |
| firstFrame / playable | 首帧提交、角色或相机可操作且附近目标瓦片均已加入场景的时间，距导航起点 ms |
| resource | 分类 manifest、chunk、landmark、basis、other。count 为请求数、bytes 为传输字节总和、cache 为 transferSize 等于 0 的比例、p50/p95 为批内请求耗时 ms。能读到响应头时按 cfCache 单列 |
| window | 10 秒窗口的 fps、frameP95（ms）、longFrames（大于 50 ms）、calls、triangles、geometries、textures、chunks、heap（字节） |
| systems | 与 window 同一个 10 秒窗口：input、player、physics、traffic、gameplay、npc、camera、stream、env、render、ui、main 十二个系统各自每帧 CPU 耗时的 p95（ms，保留 1 位小数），定义见 `docs/perf-budget.md` §4。只统计可见、帧间隔大于零的正常帧；input 只在步行控制激活时采样，飞行、室内和载具接管时为 0。客户端单独成批上报，旧后端只拒收这一批 |
| chunk / teleport / switch / mapOpen / api | 请求至瓦片加入场景、传送、切换模式、地图首次绘制、API 资源请求耗时 ms。api 标记 login、feedback 或 other |
| error / contextLost | JS 错误或未处理的拒绝、WebGL context 丢失事件数 |
| mode / grid | walk、drive、fly、map、menu；地图投影的 x、z 各除以 250 m 向下取整，拼为两个整数。chunk 使用瓦片位置 |
| country / region / city / isp | 服务端最长前缀匹配结果；未覆盖的地区为空，国家可回退到可信 Cloudflare 对端的 CF-IPCountry |

请求体字段采用白名单。事件表不含用户账号、原始 IP、页面 URL、错误文本或精确相机坐标。IP 用于离线前缀查询和每分钟清空的内存限流表，限流键为进程随机密钥的 HMAC。原始事件保留 90 天。每日按 UTC 日期、world、device、kind 持久化样本数及主指标分位数，长期保留。服务端分钟汇总亦长期保留。

## 管理员查询

使用现有管理员会话 Cookie。时间参数 from（含）、to（不含）使用带时区的 ISO 8601，默认最近 24 小时，最长 90 天。响应为 JSON 对象，数组字段为 items。管理页 `/admin/?view=perf` 显示设备维度的原始结果。

| GET 路径 | 参数与结果 |
| --- | --- |
| /api/admin/perf | group 为 region、isp、device、gpu、build、world、mode，默认 device。metric 默认 fps，支持 frameP95、chunk、playable、firstFrame、teleport、switch、mapOpen、api、resource、dns、tcp、tls、ttfb、dcl、load、calls、triangles、geometries、textures、chunks、heap、longFrames、error、contextLost，以及 system.input、system.player 等十二个 `system.<系统>`（取 systems 行的对应字段）。resource.p50/p95/cache/bytes/count 查询各类资源批内值，api.login/feedback/other 按操作查询耗时。返回 label、samples、p50、p75、p95。样本是事件，resource 的样本是批内 p95 |
| /api/admin/perf/grid | 可按 world 精确筛选。返回 grid、visits（去重会话数）、fps_p50、chunk_p95（ms） |
| /api/admin/perf/server | 返回 minute 与 sample。routes 分路由模板和状态码记录 count、errors（HTTP ≥400）、p50/p95/p99（ms，直方图近似）。cpuCores 为进程占用核数，rss、heap、cgroupMemory 为字节，cgroupCpuUsec 为累计微秒，loopP99、pgP95、poolWaitP95 为 ms，poolWaiting 为采样时等待数，load 为 1/5/15 分钟负载，nginx 为当前连接数和累计请求数 |

## 自托管与验收

部署脚本对现有 PostgreSQL 执行幂等迁移 `deploy/postgres/002-telemetry.sql`。nginx 的 stub_status 监听同一 Pod 网络空间的 loopback:8081，API 每分钟采样。无需新增常驻容器。

离线 IP 目录存放在 PostgreSQL。准备已授权的 UTF-8 CSV，列为 prefix（IPv4/IPv6 CIDR）、country（两位国家码）、region（省）、city、isp。运行 `python3 deploy/postgres/ip2region_csv.py ipv4_source.txt > networks.csv` 可把 ip2region 的 IPv4 起止地址范围转换为该格式。在目标 glol 数据库上用 psql 的 `-X -v ON_ERROR_STOP=1 -f deploy/postgres/import-perf-network.sql < networks.csv` 导入。替换操作在同一事务内完成。首次导入前，省、市和运营商为空。

本地使用当前 world 发布包构建 dist。设置 `IP2REGION_SOURCE` 为实际 IPv4 数据文件的路径。若已设置 `DATABASE_URL`，验收脚本在该连接上创建独立的临时 schema 并在退出时删除；自托管 API 测试还会启动本机的 MinIO（可用 `MINIO_BIN` 指定可执行文件）。未提供连接时使用临时 Docker 服务。运行 `npm test`、`npm run check:api`、`npm run verify:telemetry`。端到端验收启动临时 PG、API、静态站和 Chromium，检查匿名鉴权、三条真实 IPv4 范围的省份和运营商匹配、步行与飞行、批次尺寸和三个管理员查询。仅检查浏览器数据契约可运行 `npm run verify:telemetry -- --browser-only`。


## 大陆探针

两份 CronJob 分别调度到广州和上海节点，每 15 分钟访问首页、manifest、五个固定 chunk 和 `GET /api/health`。健康检查仅确认 API 进程可应答。每个请求记录 DNS、TCP、TLS 阶段耗时、从开始到首字节及总耗时（ms），保留 HTTP 状态码，连接失败记为 0。每轮用 Pod UID 作为批次会话标识。探针通过同源接收接口上报 `context.source=probe`、节点名与八条事件，管理员可查询 `metric=probe.total`、`probe.ttfb`、`probe.dns`、`probe.tcp` 或 `probe.tls`，按 `group=node` 或 `group=target` 查看节点和目标的分布。浏览器继续加载现有 Umami，游戏遥测只发往本站。

## 会话、可靠性与漏斗

匿名浏览器上下文增加随机 UUID `vid`、首次访问 UTC 日期 `firstDay`、本次打开是否复用已存访客 ID 的 `returnVisit`（0/1）、主语言 `language`、来源类别 `referrer`（direct/search/social/internal/other）、`maxTextureSize` 和 0/1 的 `webgl2`。`webgl2` 在页面打开时就由 `web/src/lib/gpu-probe.ts` 的 `supportsWebGL2()` 探一次（结果缓存），因此拿不到 WebGL 2、根本进不了游戏的会话也带这个字段，可直接 `select count(*) from perf_event where (context->>'webgl2')='0'` 分组。访客 ID 存在 localStorage 中，清除存储后生成新 ID。拒绝存储时仍采集会话。服务端按接收时间分桶。

| rows[].kind | 字段及口径 |
| --- | --- |
| session | 切后台和 pagehide 时的累计快照。total、visible 和 walkSeconds/driveSeconds/flySeconds/mapSeconds/menuSeconds 单位为秒。对应的 *Meters 为每秒采样位置的水平移动距离。teleports、mapOpens、grids 分别为传送、打开地图和不同网格数。计算时长取每个会话在区间内最后一份快照。 |
| vitals | lcp、fcp、inp 单位 ms，cls 无单位。隐藏时输出浏览器支持且已观测的指标。INP 取已观测交互最大耗时的第 98 百分位，CLS 取最大布局偏移窗口。 |
| failure / retry | 每次失败或重试一条，category 为 chunk/landmark/manifest。主动取消加载不计失败。 |
| error | count、errorKind（error/rejection/webgl/chunk/script；script 为跨域脚本的无详情错误）及 8 位十六进制 signature。签名只使用文件名和行号。可选 message（≤160 字符，去掉查询串和邮箱）与 stack（前 5 帧 `文件:行:列`，以 `|` 分隔），IDOK-627。没有来源位置时，同种错误合并为一组。 |
| funnel | step 为 manifestReady/landmarkReady/firstChunk/firstMove/firstBoard/firstJob/firstMissionDone/firstSpend/loginOpen/loginSuccess/feedbackOpen/feedbackSuccess。first* 五步见下文「新手漏斗」。前三步是进城加载阶段（IDOK-495），独立成批上报（防灰度期旧后端拒收整批连累其它指标），每会话各报一次并带 ms（页面打开起的 performance.now()，取整）：manifestReady 为 manifest.json 下载并解析完成；landmarkReady 为总览山水就绪且目标视角近处必需的碰撞地标已挂载（无待等地标时于首轮近景筛选确认 0 待等后触发）；firstChunk 为首个 .glc 瓦片挂进场景，与该会话第一条 chunk 事件同一时刻。登录、反馈步骤不带 ms。首次可操作复用 playable 事件：当前角色或相机位置的内圈瓦片与近处碰撞地标就绪、进城遮罩放行且画面在跑时记录（若个别内圈边缘瓦片持续失败退避，于 #boot 收起满 8 s 且已有瓦片挂载时兜底记录，避免永久阻塞预热与弱网恢复），不再等完整视野半径的外圈瓦片。 |
| mission | 玩法循环：outcome/line/mission/n/ms，结束行另带 reason/soup/sec，见下文「玩法循环」。单独成批上报 |

## 新手漏斗

回答"新玩家玩到哪一步离开"。不新增上报通道和身份字段：步骤是 `funnel` 行，只带 step 和 ms（页面打开起的 `performance.now()`，取整），回访由已有的匿名 `vid` 推出。每个页面会话每步最多一条。和进城三步一样独立成批上报，旧后端不认识新 step 时只丢这一批。

| 顺序 | 步骤 | 来源与口径 |
| --- | --- | --- |
| 1 | open 打开页面 | 会话的 `navigation` 行（页面 load 完成后记录）。漏斗分母 |
| 2 | playable 可以操作 | 已有的 `playable` 行 |
| 3 | firstMove 第一次移动 | `web/src/play-funnel.ts` 每秒采样：步行或驾驶模式、不在公交/出租/直升机乘客座位上时累计水平位移，单秒位移超过 30 m 视为传送不计，累计 ≥ 5 m 记录 |
| 4 | firstBoard 第一次上车 | 采样到驾驶模式（电动车、自行车、汽车、船），或 `body` 上有 `data-bus`、`data-taxi-ride`、`data-helicopter` |
| 5 | firstJob 第一次接单 | 游戏事件 `mission:start`（米粉外卖、出租、夜赛、跑腿等所有任务） |
| 6 | firstMissionDone 第一次完成任务 | 游戏事件 `mission:done` |
| 7 | firstSpend 第一次消费 | 游戏事件 `money:change` 且 delta < 0；罚款（同一轮紧跟 `fine` 事件）不算 |
| — | 次日回访 / 7 日回访 | 区间内首次访问（`returnVisit=0`）的访客，在首访 UTC 日之后的第 1 天 / 第 1–7 天再次产生 `navigation` 行的比例。首访满 2 天 / 8 天才进入分母，所以近 7 天的区间里 7 日回访通常为空，看 30 天 |

步骤之间不要求先后顺序，每步独立按会话去重，所以后一步可能高于前一步（例如没有 playable 行的旧会话也有 firstMove）。采样率小于 1 时每次打开页面独立抽样，回访会被低估，比较版本时保持采样率不变。

管理页 `/admin/?view=newbie`（运营侧「新手漏斗」，默认近 7 天）：上方是总漏斗，标出上一步到这一步转化最差的一步，下方是次日、7 日回访；可选「首次访问 / 全部会话」，按设备、来源、版本（Git SHA 前 7 位）、系统切分出热力表。版本发布后切到「版本」对比前后漏斗。

## 玩法循环

回答"任务线好不好玩、玩法改动后有没有变好"（IDOK-938）。`web/src/mission-telemetry.ts` 监听任务事件，每次接单、送达、失败、放弃各报一行 `mission`，客户端单独成批（旧后端只拒收这一批）。不带账号以外的新身份字段，也不带金额。

| 字段 | 含义 |
| --- | --- |
| outcome | start（接单）/ done（送达）/ fail（失败）/ abandon（主动放弃） |
| line、mission | 任务线 noodle/errand/taxi/race 和任务编号（如 `noodle-03`） |
| n | 本页面会话里第几次接单，同一单的几行 n 相同 |
| ms | 页面打开起的 `performance.now()`，取整 |
| reason | 仅 fail/abandon：timeout 超时、spill/brake/crash 洒光（急刹、摔车）、user 主动放弃、other |
| soup | 仅米粉外卖结束行：结束时汤量 0–100；洒光判失败时为 0 |
| sec | 仅结束行：接单到结束的秒数（含开店、P 挡等暂停时间） |

指标（目标 IDOK-938 第 1 步定，管理页上达标描青、未达标描朱）：

| 指标 | 口径 | 目标 |
| --- | --- | --- |
| 第一单完成率 | 接过该线的会话里，该线第一单（n 最小）送达的比例 | ≥ 60%，且比基线高 15 个百分点 |
| 第二单接单率 | 第一单送达的会话里，送达后 5 分钟内又接了一单（任何任务线）的比例 | ≥ 45% |
| 每个接单者送达 | 该线送达单数 ÷ 接单者会话数 | ≥ 2.0 单 |
| 主动放弃占比（护栏） | abandon ÷ 该线所有接单（含没结束的） | ≤ 20% |
| 送达后 30 分钟内消费 | 第一单送达的会话里，`firstSpend` 落在送达后 30 分钟内的比例；送达前已消费过的会话不计入分子 | 比基线提升 |

"没结束"指只有 start 没有结束行（关页面、掉线），单独显示，不算失败也不算放弃。

管理页 `/admin/?view=loop`（运营侧「玩法循环」，默认近 7 天、米粉外卖、首次访问、按版本对比）：上方五个指标牌和失败结构条，中间按版本（或设备、系统）对比，接单者少于 30 的行变淡只作参考，下方每条路线的接单数、送达率、中位用时、中位汤量和失败原因，用于调难度。


## 新版管理接口

路径前缀为 `/api/admin/`，GET 使用管理员会话，POST 同时需要同源 Origin。未登录返回 401，普通用户返回 403；错误体为 `{"error":{"code":"…","message":"…"}}`。统计接口的 from、to 沿用上文的半开区间。服务端时间为 ISO 时间字符串，账户和审计的 created_at 为 Unix 秒。

| 路径 | 参数 | 成功响应 |
| --- | --- | --- |
| overview | from,to | 每个 KPI 为一个键，对应 {current,previous}；previous 为前一等长区间。计数缺省 0，无样本的分位数或比率为 null。 |
| timeseries | from,to,metric,bucket,group | [{t,value,samples}]，t 为 UTC 桶起点，无样本桶省略。bucket 取 5m/1h/1d，默认 1h。group 为 device/region，设置后每行多一个 group，按区间样本量保留前六组。注册、反馈和服务端指标缺少设备和地区信息，分组查询时归入 unknown。 |
| breakdown | from,to,dim,metric | [{label,samples,sessions,p50,p95}]。dim 为 region/city/isp/device/os/browser/gpu/build/language/referrer/mode，缺省 device。metric 使用性能指标及分位后缀，缺省 fps.p50。两个分位数均返回。 |
| funnel | from,to | [{step,sessions}]，固定八步，依次为 manifestReady、landmarkReady、firstChunk、playable、loginOpen、loginSuccess、feedbackOpen、feedbackSuccess，按触发过该步的会话独立去重，包含零计数。 |
| funnel?view=loop | from,to,line,group,cohort | 玩法循环。line 为 noodle（默认）/errand/taxi/race，group 为 build（默认，版本前 7 位）/device/os/all，cohort 同 view=play。返回 {line,group,cohort,total,items,missions}；每项为 {label,sessions,takers,firstDone,secondOrder,spend30,attempts,done,fail,abandon,unfinished,ended,reasons,medianSec,medianSoup}，口径见「玩法循环」。只读 navigation、mission、funnel(firstSpend) 三类行，mission 行查找到 to 之后 1 天、单次最多 20 万行；计算在 `server/admin-loop.mjs` 的 `computeLoop` |
| funnel?view=play | from,to,group,cohort | 新手漏斗。group 为 all（默认）/device/referrer/build/os/browser，cohort 为 new（默认，仅首次访问的会话和访客）/all。返回 {group,cohort,steps,total,items}；total 与 items 每项为 {label,steps:[{step,sessions}],retention:{visitors,d1,d1Eligible,d7,d7Eligible}}，steps 固定七步 open、playable、firstMove、firstBoard、firstJob、firstMissionDone、firstSpend。后续步骤只数区间内有 navigation 行的会话，查找到 to 之后 1 天；回访查找到 to 之后 8 天。items 按打开页面数取前 6 组，其余合并为 other；group=all 时 items 为空。只读 navigation、playable、funnel 三类行（走 kind+received 索引），不扫 window 等大表行 |
| errors | from,to | [{kind,signature,build,count,sessions,first,last}]，按次数降序取前 50 个签名与版本组合。旧的无签名事件只计入错误率。 |
| live | 无 | {online,modes,regions,server}。最近五分钟按每个会话最后的状态归类；modes/regions 含 mode、region、level 和人数 n。server 为 {minute,sample,errors5xx} 或 null，sample 字段同 perf/server。 |
| users | role,q,cursor | role 可传 admin 或 user。返回 {items,next_cursor}。 |
| POST users/:id/role | JSON {role} | {id,role}。仅可修改已验证邮箱，unverified/self_demotion/last_admin 返回 409。唯一管理员降级优先返回 last_admin。 |
| audit | cursor,target_type,target_id | {items,next_cursor}，每页 50 条，按 id 降序。每项含 id、actor_id、action、target_type、target_id、detail、created_at。action 为 role/status/start_ai/reply，detail 分别含 role、from/to、from/to、空对象。 |
| feedback/:id | 无 | 管理详情增加 allowed_transitions，每项为 {status,label,needs_message}。need_info/rejected/duplicate 要求说明；批准后由桥接进程入队。非法转换返回 409。 |
| stats | 无 | {total,verified,new_24h,feedback,pending}。feedback 为所有状态的计数，pending 为 submitted 加有未读用户消息的 need_info。 |

overview 和 timeseries 的 KPI 为 online、visitors、newVisitors、returnRate、sessions、durationAvg、durationP50、playableP50、playableP95、fpsP50、chunkP95、errorRate、contextLost、api5xxRate、registrations、feedback。online 为区间末五分钟内出现的会话数；无结束快照的会话参与会话计数。首次生成 ID 的会话计入新访客，回访率取区间内复用已存 ID 的去重访客数除以访客数；同日再次打开也算回访。旧版缺少 returnVisit 时按 UTC 日期判断。errorRate 按会话，api5xxRate 按请求，比例均为 0–1。timeseries 也支持上述 perf 表中所有 metric 及 lcp/cls/inp/fcp，追加 .p50 或 .p95 后缀，例如 api.login.p95。

按序执行 002 和幂等的 003-admin.sql。旧事件仍可用于已有指标；历史缺失的访客、会话快照、错误签名和管理员动作均无法追溯。审计从迁移开始记录，与实际写操作在同一事务提交。

加载失败和重试计数可在 timeseries 用 failure.chunk、failure.landmark、failure.manifest、retry.chunk、retry.landmark、retry.manifest 查询。会话各累计字段的性能分布可用 session.<字段>.p50 或 .p95。WebGL 能力字段在浏览器上下文内。确认开始 AI 制作仍写 approved，桥接脚本中继后写 queued。

003 迁移会从既有服务端分钟记录的 routes 自动计算请求总数和 5xx 总数。服务端自动回填已结束 UTC 日的 perf_session_day、perf_value_day；同一日的标记与摘要在一个事务中提交。概览、按设备/地区拆分及按日的 fps、playable、chunk 使用会话去重和按数值计数的分布做精确线性分位插值。半天区间、未完成回填的天以及其他维度查询原始事件。90 天的对照区间可能早于原始数据保留期。查看 500 万行 HTTP 验收的实测响应、时延和 PostgreSQL EXPLAIN 可运行 `node --import tsx scripts/analytics-bench.mjs plans.json`，需要与 verify:telemetry 相同的临时 PostgreSQL 环境。
