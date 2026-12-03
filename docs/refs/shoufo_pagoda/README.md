## 穿山和塔山：先区分两个山体

|对象|来源|用于核对|
|---|---|---|
|塔山|[Tashan Hill 实景](https://commons.wikimedia.org/wiki/File:Tashan_Hill.JPG)、[寿佛塔节点](https://www.openstreetmap.org/node/6374039310)|塔与山体的相对尺度；塔位取塔节点而不是峰顶。模型的层高、出檐与塔刹比例是估值，不是测绘数据。|
|穿山|[Chuanshan Hill 实景](https://commons.wikimedia.org/wiki/File:Chuanshan_Hill.JPG)、[穿山主峰](https://www.openstreetmap.org/node/4553931195)|清单坐标是主峰，不是月岩洞口。不能将标记为[穿山岩](https://www.openstreetmap.org/node/9624083239)的洞口当作月岩。|
|公园入口与江岸|[有定位的园区照片 01](https://commons.wikimedia.org/wiki/File:Chuanshan_Park_20240729_01.jpg)、[02](https://commons.wikimedia.org/wiki/File:Chuanshan_Park_20240729_02.jpg)、[门节点](https://www.openstreetmap.org/node/6328726030)、[小东江中心线](https://www.openstreetmap.org/way/1547815454)|照片坐标是拍摄者的位置；中心线不是岸线。|

`world-24e2b60b5bf5` 中，塔的世界坐标为 `(-474.29, 2779.53)`，采样 PK02 表面高 192.865 m，底层地形仅 148 m。因此塔单独采样峰面，不移动山体或压平道路。穿山 LOD0 覆盖的矩形边界为 x = −108.66…21.23，z = 2808.15…2919.67。还缺月岩两侧洞口的定位、朝向及相对于该山体的配准；本次不按主峰或穿山岩的位置猜洞。
## 月岩缺口（不随本单集成）

[穿山资料](https://www.maigoo.com/citiao/114783.html)和[穿山五峰](https://c.m.163.com/news/a/L2PLGF35051699U8.html)描述的是西峰山腰南北贯通的月岩，高 × 宽 × 长约 9 × 13.3 × 31 m，洞底高出江面约 39 m。候选南口是[山间步道](https://www.openstreetmap.org/way/1194053517)末端 `(-236.45, 2813.32)`，不是测绘洞口。按最近的小东江中心线水面 143.9 m，设计洞顶为 191.9 m。指定世界包沿正北轴逐米采样，地表仅 149.59–152.59 m，最高点仍低 39.31 m；步道末端比设计洞底低 33.31 m。此处没有可供开洞的西峰实体。后续由父单安排地形单，先按 DEM/OSM 补入 `pipeline/peaks.json`，核对山面、路面和步道，再开洞。本单不移动峰或道路。

## 入口和小东江岸

入口两侧标识沿 `way/675789218` 的法线布置，中间约 9.8 m 不放模型；保留原路面。照片不能证实门楼细部，只用低石标表意。岸石采用[小东江水域外环](https://www.openstreetmap.org/way/675783661)东岸约 60 m 的折线和世界表面采样；不把河中心线当岸线，不新增硬质平台、栏杆、灯带或水面。
