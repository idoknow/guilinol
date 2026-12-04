# 西山公园：现场配准底稿

`(-2830, -663)` 是片区标记，不是入口中心。下列数据来自项目 `raw/osm-2026-11.json`。桥长按 `pipeline/common.py` 投影，沿节点折线累计；不是桥面宽度或结构净跨。

| 要素 | 能确定什么 | 不能确定什么 |
| --- | --- | --- |
| [公园边界](https://www.openstreetmap.org/relation/14531790)、[西湖](https://www.openstreetmap.org/relation/14531791) | 湖与公园范围 | 门楼基址 |
| [售票处](https://www.openstreetmap.org/node/4466457143) | 售票点（110.2760359, 25.2829047） | 门柱位置、入口朝向；不可把点当门心 |
| [西侧步桥](https://www.openstreetmap.org/way/675632929) | 8 个节点，约 79.8 m | 护栏式样、桥名 |
| [东侧步桥](https://www.openstreetmap.org/way/675632928) | 4 个节点，约 53.5 m，是另一条桥 | 桥孔、桥身材质 |
| [隐山](https://www.openstreetmap.org/node/9994311681) | 峰点（110.2773468, 25.2834489） | 崖脚线、崖壁面向；不能在峰点竖一面墙 |

[附近地理标记照片](https://commons.wikimedia.org/wiki/File:桂林市区景色_-_panoramio_(5).jpg) 是查找机位的线索；地理标记不等于镜头所指的对象。需要可辨桥头折点的临湖视角、能把门柱与售票处对上的路侧视角，以及崖脚相对湖岸的位置。未建立对应关系前不替换步道、桥面或山体。
