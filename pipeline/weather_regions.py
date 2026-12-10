"""联机分区天气的区县范围（IDOK 联机天气）。

从 OSM（Nominatim，admin_level=6 的区县边界）取桂林城区周边 7 个区县的多边形，
裁到世界范围内，投影成世界坐标（与 lib/projection.ts 同一套 ll2xz），简化到约 40 m，
写到 `lib/weather-regions.json`。服务端按区县拉实时天气、客户端按玩家坐标判区、
管理面板画地图都读这一份。

区县码是中国天气网的城市码（小米天气的 locationKey 也用它），与 server/weather.mjs 的
GUILIN_ZONES 一致。原始响应缓存在 raw/weather-regions/，重跑不重复请求。

    uv run python pipeline/weather_regions.py            # 有缓存就用缓存
    uv run python pipeline/weather_regions.py --refresh  # 重新请求 Nominatim（每秒 1 次）
"""
from __future__ import annotations

import argparse
import json
import time
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import box, shape

from common import ll2xz

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / 'raw' / 'weather-regions'
OUT = ROOT / 'lib' / 'weather-regions.json'
NOMINATIM = 'https://nominatim.openstreetmap.org/search'
USER_AGENT = 'glol-pipeline/1.0'

# 世界包 manifest.bbox（南, 西, 北, 东）；世界范围变了就改这里并重跑。
WORLD_BBOX = (25.18976, 110.03371, 25.37024, 110.42711)
SIMPLIFY_M = 40

# (中国天气网城市码, 区县名, OSM relation id)
DISTRICTS = [
    ('101300502', '秀峰区', 3471980),
    ('101300515', '叠彩区', 3471977),
    ('101300516', '象山区', 3471979),
    ('101300517', '七星区', 3471978),
    ('101300518', '雁山区', 3471981),
    ('101300505', '临桂区', 2773817),
    ('101300507', '灵川县', 2773816),
]


def fetch(name: str, relation: int, refresh: bool) -> dict:
    CACHE.mkdir(parents=True, exist_ok=True)
    path = CACHE / f'{relation}.json'
    if path.exists() and not refresh:
        return json.loads(path.read_text(encoding='utf-8'))
    query = urllib.parse.urlencode({
        'q': f'{name},桂林市', 'format': 'json', 'polygon_geojson': 1,
        'polygon_threshold': 0.0003, 'limit': 5,
    })
    request = urllib.request.Request(f'{NOMINATIM}?{query}', headers={'User-Agent': USER_AGENT})
    with urllib.request.urlopen(request, timeout=60) as response:
        hits = json.load(response)
    time.sleep(1.1)  # Nominatim 使用规范：每秒最多 1 次
    for hit in hits:
        if hit.get('osm_type') == 'relation' and int(hit.get('osm_id')) == relation:
            path.write_text(json.dumps(hit, ensure_ascii=False), encoding='utf-8', newline='')
            return hit
    raise SystemExit(f'{name}: Nominatim 没有返回 relation {relation}')


def to_world(geometry):
    def project(coords):
        x, z = ll2xz(coords[:, 1], coords[:, 0])
        return np.column_stack([x, z])
    return shapely.transform(geometry, project)


def rings(geometry) -> list[list[list[float]]]:
    polygons = [geometry] if geometry.geom_type == 'Polygon' else list(geometry.geoms)
    out = []
    for polygon in polygons:
        if polygon.area < 50_000:  # 小于 0.05 km² 的裁切碎片不要
            continue
        out.append([[round(x), round(z)] for x, z in polygon.exterior.coords[:-1]])
    return out


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--refresh', action='store_true')
    args = parser.parse_args()
    south, west, north, east = WORLD_BBOX
    world = to_world(box(west, south, east, north))
    regions = []
    for code, name, relation in DISTRICTS:
        hit = fetch(name, relation, args.refresh)
        area = to_world(shape(hit['geojson'])).buffer(0).intersection(world)
        if area.is_empty:
            continue
        area = area.simplify(SIMPLIFY_M, preserve_topology=True)
        anchor = area.representative_point()
        lat, lon = float(hit['lat']), float(hit['lon'])
        regions.append({
            'code': code, 'name': name, 'osm': f'relation/{relation}',
            # 拉天气用的经纬度：OSM 给的区县中心点（政府驻地附近）。
            'lat': round(lat, 5), 'lon': round(lon, 5),
            # 地图标签位置：保证落在世界范围内那一块上。
            'label': [round(anchor.x), round(anchor.y)],
            'rings': rings(area),
        })
    bounds = [round(v) for v in world.bounds]
    OUT.write_text(json.dumps({
        'source': 'OpenStreetMap contributors (ODbL), admin_level=6 via Nominatim',
        'bounds': bounds, 'regions': regions,
    }, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8', newline='')
    print(f'{OUT.relative_to(ROOT)}: {len(regions)} 个区县，{OUT.stat().st_size} 字节')


if __name__ == '__main__':
    main()
