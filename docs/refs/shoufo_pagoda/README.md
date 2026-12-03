## 穿山和塔山：先区分两个山体

|对象|来源|用于核对|
|---|---|---|
|塔山|[Tashan Hill 实景](https://commons.wikimedia.org/wiki/File:Tashan_Hill.JPG)、[寿佛塔节点](https://www.openstreetmap.org/node/6374039310)|塔与山体的相对尺度；塔位取塔节点而不是峰顶。模型的层高、出檐与塔刹比例是估值，不是测绘数据。|
|穿山|[Chuanshan Hill 实景](https://commons.wikimedia.org/wiki/File:Chuanshan_Hill.JPG)、[穿山主峰](https://www.openstreetmap.org/node/4553931195)|清单坐标是主峰，不是月岩洞口。不能将标记为[穿山岩](https://www.openstreetmap.org/node/9624083239)的洞口当作月岩。|
|公园入口与江岸|[有定位的园区照片 01](https://commons.wikimedia.org/wiki/File:Chuanshan_Park_20240729_01.jpg)、[02](https://commons.wikimedia.org/wiki/File:Chuanshan_Park_20240729_02.jpg)、[门节点](https://www.openstreetmap.org/node/6328726030)、[小东江中心线](https://www.openstreetmap.org/way/1547815454)|照片坐标是拍摄者的位置；中心线不是岸线。|

`world-24e2b60b5bf5` 中，塔的世界坐标为 `(-474.29, 2779.53)`，采样 PK02 表面高 192.865 m，底层地形仅 148 m。因此塔单独采样峰面，不移动山体或压平道路。穿山 LOD0 覆盖的矩形边界为 x = −108.66…21.23，z = 2808.15…2919.67。还缺月岩两侧洞口的定位、朝向及相对于该山体的配准；本次不按主峰或穿山岩的位置猜洞。
