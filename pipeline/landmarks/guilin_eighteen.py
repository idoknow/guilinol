"""桂林市第十八中学（高中部，`way/691001675`，七星区横塘路 17 号）— IDOK-709。

21 栋建筑、400 m 跑道、足球场、篮排球场、未名池（`way/691001692`）与校园边界全部严格沿用
OSM 2026-11 原始轮廓，结合 Wikimedia Commons CC0 实拍（神樂坂秀吉，2019）与 Esri z19 卫星影像
核对配色、屋顶与代表性立面：横塘路 28 段平滑断裂双半弧拱校门（常闭，无门卫室/闸机/监控；
右白塔 3D 立体竖排「桂林市第十八中学」与校徽、内嵌窄黑 LED 屏、左宽 A 字斜撑）、
7 层科技综合楼与楼顶 3D 镂空红字「桂林十八中」、水平石材裙座 + 宽白平挑檐蓝玻体育馆、
两级水平挡墙篮排球场台地、与世界水体严格闭合的未名池石砌驳岸与六角绿瓦宏谋草亭、
中心广场三旗杆台 / 「修德 志道 笃行」3D 立体字校训墙 / 腾飞景石及操场主席台。
见 docs/layout/guilin-eighteen.md。
"""
import math
import sys
from pathlib import Path

import mapbox_earcut
import numpy as np
from PIL import Image, ImageDraw
import shapely
import shapely.affinity
import shapely.ops
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import unary_union

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from airport_lettering import outline as text_outline
from osm_campus import palette
import school_kit
from school_kit import SchoolBuilder, export_school_glb, make_hoop_template, mrr_stats
from seam_streets import Streets
from world_surface import DRY

_ORIG_BUILD_ATLAS = school_kit.build_school_atlas


def _hex_rgb(h: str) -> tuple[int, int, int]:
    h = h.lstrip('#')
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def _build_campus_1024_atlas(pal: dict, signs: dict, seed: int = 2026) -> Image.Image:
    """1024×1024 单张图集（保 1 draw call、KTX2 1.33 MB << 4 MB 预算）：
    - 左上 (0..512, 0..512)：标准 school_kit 建筑/校牌/树木图集
    - 右上 (512..1024, 0..512)：2× 超采样抗锯齿篮球场 mipmap 贴图
    - 左下 (0..512, 512..1024)：2× 超采样抗锯齿 FIFA 12 条纹草皮足球场 mipmap 贴图
    - 右下上 (512..1024, 512..768)：2× 超采样抗锯齿排球场 mipmap 贴图
    - 右下下 (512..1024, 768..1024)：2× 超采样抗锯齿 7 道 400m 塑胶跑道 mipmap 贴图
    通过硬件 LINEAR_MIPMAP_LINEAR 彻底根治 antialias:false 下中远景细白线断裂碎点！
    """
    sheet = Image.new('RGB', (1024, 1024), (160, 160, 160))
    base_512 = _ORIG_BUILD_ATLAS(pal, signs, seed=seed)
    sheet.paste(base_512, (0, 0))

    rng = np.random.default_rng(seed + 18)
    line_col = (248, 247, 243)

    def noisy_canvas(w: int, h: int, rgb: tuple[int, int, int], amp: int = 4) -> Image.Image:
        arr = np.broadcast_to(np.array(rgb, dtype=np.int16), (h, w, 3)).copy()
        arr += rng.integers(-amp, amp + 1, (h, w, 1), dtype=np.int16)
        return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))

    # 1. 右上：篮球场 (512x512 <- 1024x1024 2x SSAA)，边缘留 12px 绿边防 mipmap 溢色
    bb_hi = noisy_canvas(1024, 1024, _hex_rgb(pal['court_a']), amp=4)
    d = ImageDraw.Draw(bb_hi)
    pad = 24  # 2x 下 24px -> 512 下 12px
    x0, y0, x1, y1 = pad, pad, 1024 - pad, 1024 - pad
    cw, ch = x1 - x0, y1 - y0
    lw = 10  # 2x 下 10px -> 512 下 5px，全距离清晰连贯
    # 三秒区略深绿底区分
    key_w = int(cw * (4.9 / 15.0))
    key_h = int(ch * (5.8 / 28.0))
    kx0, kx1 = (x0 + x1 - key_w) // 2, (x0 + x1 + key_w) // 2
    key_tint = (51, 118, 79)
    d.rectangle((kx0, y0, kx1, y0 + key_h), fill=key_tint)
    d.rectangle((kx0, y1 - key_h, kx1, y1), fill=key_tint)
    # 边线 + 中线 + 中圈
    d.rectangle((x0, y0, x1, y1), outline=line_col, width=lw)
    my = (y0 + y1) // 2
    d.line((x0, my, x1, my), fill=line_col, width=lw)
    mx = (x0 + x1) // 2
    crx, cry = int(cw * (1.8 / 15.0)), int(ch * (1.8 / 28.0))
    d.ellipse((mx - crx, my - cry, mx + crx, my + cry), outline=line_col, width=lw)
    # 上下禁区框 + 罚球圆 + 三分弧
    d.rectangle((kx0, y0, kx1, y0 + key_h), outline=line_col, width=lw)
    d.rectangle((kx0, y1 - key_h, kx1, y1), outline=line_col, width=lw)
    d.ellipse((mx - crx, y0 + key_h - cry, mx + crx, y0 + key_h + cry), outline=line_col, width=lw)
    d.ellipse((mx - crx, y1 - key_h - cry, mx + crx, y1 - key_h + cry), outline=line_col, width=lw)
    r3x, r3y = int(cw * (6.25 / 15.0)), int(ch * (6.25 / 28.0))
    hoop_off = int(ch * (1.575 / 28.0))
    d.arc((mx - r3x, y0 + hoop_off - r3y, mx + r3x, y0 + hoop_off + r3y), start=12, end=168, fill=line_col, width=lw)
    d.arc((mx - r3x, y1 - hoop_off - r3y, mx + r3x, y1 - hoop_off + r3y), start=192, end=348, fill=line_col, width=lw)
    # 三分直线边角衔接
    sx_off = int(r3x * math.cos(math.radians(12)))
    sy_off = int(r3y * math.sin(math.radians(12)))
    d.line((mx - sx_off, y0, mx - sx_off, y0 + hoop_off + sy_off), fill=line_col, width=lw)
    d.line((mx + sx_off, y0, mx + sx_off, y0 + hoop_off + sy_off), fill=line_col, width=lw)
    d.line((mx - sx_off, y1, mx - sx_off, y1 - hoop_off - sy_off), fill=line_col, width=lw)
    d.line((mx + sx_off, y1, mx + sx_off, y1 - hoop_off - sy_off), fill=line_col, width=lw)
    sheet.paste(bb_hi.resize((512, 512), Image.Resampling.LANCZOS), (512, 0))

    # 2. 左下：足球场 (512x512 <- 1024x1024 2x SSAA)，12 道双色条纹草皮 + 完整 FIFA 白线
    ta, tb = _hex_rgb(pal['turf_a']), _hex_rgb(pal['turf_b'])
    sc_hi = noisy_canvas(1024, 1024, ta, amp=4)
    sc_arr = np.array(sc_hi, dtype=np.int16)
    n_stripes = 12
    for k in range(n_stripes):
        sy0 = pad + int(round((1024 - 2 * pad) * k / n_stripes))
        sy1 = pad + int(round((1024 - 2 * pad) * (k + 1) / n_stripes))
        if k == 0:
            sy0 = 0
        if k == n_stripes - 1:
            sy1 = 1024
        if k % 2 == 1:
            sc_arr[sy0:sy1, :, :] = np.clip(
                np.broadcast_to(np.array(tb, dtype=np.int16), (sy1 - sy0, 1024, 3))
                + rng.integers(-4, 5, (sy1 - sy0, 1024, 1), dtype=np.int16),
                0, 255,
            )
    sc_hi = Image.fromarray(sc_arr.astype(np.uint8))
    ds = ImageDraw.Draw(sc_hi)
    slw = 9
    ds.rectangle((x0, y0, x1, y1), outline=line_col, width=slw)
    ds.line((x0, my, x1, my), fill=line_col, width=slw)
    srx, sry = int(cw * (9.15 / 68.0)), int(ch * (9.15 / 105.0))
    ds.ellipse((mx - srx, my - sry, mx + srx, my + sry), outline=line_col, width=slw)
    ds.ellipse((mx - 6, my - 6, mx + 6, my + 6), fill=line_col)
    pw18, ph18 = int(cw * (40.32 / 68.0)), int(ch * (16.5 / 105.0))
    pw6, ph6 = int(cw * (18.32 / 68.0)), int(ch * (5.5 / 105.0))
    ds.rectangle((mx - pw18 // 2, y0, mx + pw18 // 2, y0 + ph18), outline=line_col, width=slw)
    ds.rectangle((mx - pw6 // 2, y0, mx + pw6 // 2, y0 + ph6), outline=line_col, width=slw)
    ds.rectangle((mx - pw18 // 2, y1 - ph18, mx + pw18 // 2, y1), outline=line_col, width=slw)
    ds.rectangle((mx - pw6 // 2, y1 - ph6, mx + pw6 // 2, y1), outline=line_col, width=slw)
    # 罚球弧
    pen_off = int(ch * (11.0 / 105.0))
    ds.arc((mx - srx, y0 + pen_off - sry, mx + srx, y0 + pen_off + sry), start=36, end=144, fill=line_col, width=slw)
    ds.arc((mx - srx, y1 - pen_off - sry, mx + srx, y1 - pen_off + sry), start=216, end=324, fill=line_col, width=slw)
    sheet.paste(sc_hi.resize((512, 512), Image.Resampling.LANCZOS), (0, 512))

    # 3. 右下上：排球场 (512x256 <- 1024x512 2x SSAA)，长轴水平、宽轴竖直
    vb_hi = noisy_canvas(1024, 512, _hex_rgb(pal['court_b']), amp=4)
    dv = ImageDraw.Draw(vb_hi)
    vx0, vy0, vx1, vy1 = 24, 24, 1000, 488
    vw = vx1 - vx0
    vlw = 10
    dv.rectangle((vx0, vy0, vx1, vy1), outline=line_col, width=vlw)
    vmx = (vx0 + vx1) // 2
    dv.line((vmx, vy0, vmx, vy1), fill=line_col, width=vlw)
    att = int(vw * (3.0 / 18.0))
    dv.line((vmx - att, vy0, vmx - att, vy1), fill=line_col, width=vlw - 1)
    dv.line((vmx + att, vy0, vmx + att, vy1), fill=line_col, width=vlw - 1)
    sheet.paste(vb_hi.resize((512, 256), Image.Resampling.LANCZOS), (512, 512))

    # 4. 右下下：400m 7 道塑胶跑道条纹 (512x256 <- 1024x512 2x SSAA)，水平均匀，竖直为径向车道占比 f∈[0,1]
    tr_hi = noisy_canvas(1024, 512, _hex_rgb(pal['track_red']), amp=4)
    dt = ImageDraw.Draw(tr_hi)
    ty0, ty1 = 24, 488
    th = ty1 - ty0
    tlw = 8  # 2x 下 8px -> 256 下 4px，各角度全连续不虚化
    n_lanes = 7
    for li in range(n_lanes + 1):
        frac = li / n_lanes
        ly = ty0 + int(round(th * frac))
        dt.line((0, ly, 1024, ly), fill=line_col, width=tlw)
    sheet.paste(tr_hi.resize((512, 256), Image.Resampling.LANCZOS), (512, 768))

    return sheet

PALETTE = palette(
    wall_main='#e9e6df',
    wall_sub='#cfc9be',
    wall_accent='#b66a58',
    wall_base='#a29c92',
    win_frame='#939ea9',
    win_trim='#f3f2ed',
    base_frame='#c8c5bc',
    base_trim='#7b8087',
    glass='#3e6c97',
    cinnabar='#966556',
    roof_red='#c4282b',
    roof_tile='#7b8086',
    roof_blue='#3a536c',
    mint='#338f88',
    ochre='#cfa974',
    gold='#c9a24b',
    cream='#e6e0cd',
    white='#f2f1ec',
    steel='#d6d8da',
    dark_stone='#585e64',
    granite='#bab7af',
    pave_grey='#c8c5bd',
    pave_road='#9b9993',
    pave_dark='#64686d',
    track_red='#a34b3c',
    turf_a='#588743',
    turf_b='#4a7737',
    court_a='#3d8a5c',
    court_b='#c59890',
    lawn='#638a52',
    has_ac=True,
)

SIGNS = {
    'school_name': '桂林地区高中',
    'school_en': '',
    'gate_bg': '#966556',
    'gate_fg': '#f0d898',
    'gate_sub_fg': '#f0d898',
    'gate_outline': False,
    'vert_bg': '#ebedea',
    'vert_fg': '#1d2126',
    'vert_text': '桂林市第十八中学',
    'motto': '修德 志道 笃行',
    'motto_bg': '#e7e4dc',
    'motto_fg': '#9c7530',
    'motto_border': False,
    'led_title': '桂林十八中',
    'emblem': '十八',
}

CAMPUS = [(-158.31, 208.38), (-73.16, 184.23), (-51.39, 159.21), (-46.54, 159.03), (-39.7, 158.79), (-32.12, 159.19), (-26.91, 159.45), (-23.11, 165.24), (128.73, 113.43), (137.79, 99.11), (142.01, 72.96), (154.1, 24.32), (162.79, -5.59), (183.14, -72.86), (180.73, -77.55), (168.58, -78.62), (118.26, -76.32), (99.59, -84.83), (53.98, -91.21), (28.11, -315.67), (-28.7, -275.98), (-14.84, -102.57), (-59.16, -90.67), (-119.55, -92.7)]
POND = [(-2.07, 17.34), (-5.72, 22.5), (-2.95, 32.13), (-1.91, 36.77), (-4.93, 45.09), (-5.51, 51.4), (-5.41, 55.51), (4.1, 59.12), (15.45, 67.19), (22.63, 66.13), (28.98, 53.51), (23.5, 38.59), (16.28, 31.43), (8.59, 20.03)]
PARK = [(-23.79, 12.12), (-28.77, 70.34), (45.68, 78.62), (43.94, 12.73)]
PAVILION = (-2.23, 47.31)
GATE_CENTER = (-39.0, 159.15)  # 横塘路 17 号主校门退界凹口中点（对齐 way/701744509）

# 全部 21 栋 OSM 建筑原始轮廓：(osm_id, floors, floor_h, roof, style_tag, ring)
BUILDINGS = [
    ('way/691001680', 7, 3.45, 'flat', 'tech', [(-17.25, -39.47), (-16.9, -15.4), (39.52, -16.77), (39.18, -40.51)]),  # 科技综合楼 7F
    ('way/693303992', 5, 3.6, 'gym', 'gym', [(55.46, 63.27), (56.69, 103.05), (106.37, 101.53), (105.13, 61.75)]),  # 体育馆 45x44m 坡地大跨馆
    ('way/693295521', 4, 3.4, 'flat', 'dorm', [(-129.11, 185.85), (-125.87, 196.58), (-77.81, 180.48), (-81.05, 170.82)]),  # 西南临街楼 4F（白檐统一校园风貌）
    ('way/1474365104', 5, 3.4, 'flat', 'teach', [(-32.67, -96.34), (-19.5, -97.08), (-19.42, -100.61), (-13.84, -100.85), (-13.84, -99.42), (28.36, -100.35), (28.11, -90.62), (29.36, -90.54), (29.96, -66.31), (36.46, -66.22), (36.2, -56.08), (-18.4, -55.4), (-18.06, -66.64), (22.53, -66.56), (22.62, -88.53), (-18.99, -87.6), (-19.07, -89.36), (-32.78, -89.46)]),  # 培元楼 5F 反C双翼
    ('way/691001684', 5, 3.4, 'flat', 'teach', [(-34.62, -95.32), (-32.67, -96.34), (-32.78, -89.46), (-32.86, -84.12), (-33.89, -81.47), (-34.89, -80.13), (-38.16, -79.02), (-39.32, -79.11), (-40.22, -79.9), (-40.03, -72.02), (-70.35, -71.23), (-70.74, -88.75), (-40.82, -89.35)]),  # 育贤楼 5F
    ('way/691001685', 4, 3.4, 'flat', 'teach', [(-37.51, -61.85), (-37.12, -46.49), (-68.44, -45.11), (-68.83, -60.87)]),  # 中北楼 4F
    ('way/691001686', 4, 3.4, 'flat', 'teach', [(-71.39, -31.19), (-71.93, -21.91), (-39.4, -20.78), (-39.63, -30.39)]),  # 西中楼 4F
    ('way/691001687', 4, 3.3, 'flat', 'dorm', [(-106.59, -75.94), (-106.23, -65.71), (-74.94, -66.75), (-75.28, -76.98)]),  # 西排楼北 4F
    ('way/691001688', 4, 3.3, 'flat', 'dorm', [(-116.48, -52.27), (-116.35, -43.41), (-74.33, -44.05), (-74.47, -52.92)]),  # 西排楼中 4F
    ('way/691001689', 4, 3.3, 'flat', 'dorm', [(-76.03, -29.99), (-75.88, -22.6), (-117.51, -21.86), (-117.65, -29.24)]),  # 西排楼南 4F
    ('way/691001690', 1, 4.0, 'flat', 'util', [(38.89, -89.23), (39.18, -79.87), (56.27, -80.39), (55.99, -89.75)]),  # 辅助配房 1F
    ('way/1474357946', 6, 3.3, 'flat', 'solar', [(-22.78, -272.7), (-21.57, -262.12), (-18.33, -262.49), (-17.92, -258.85), (18.86, -263.01), (18.4, -266.92), (22.21, -267.35), (21.02, -277.67)]),  # 北半岛北楼 6F
    ('way/1474357945', 6, 3.3, 'flat', 'solar', [(-19.89, -232.51), (-18.54, -220.38), (-14.84, -220.79), (-14.59, -218.61), (22.22, -222.66), (21.91, -225.4), (26.0, -225.85), (24.71, -237.41)]),  # 北半岛南楼 6F
    ('way/1474357944', 3, 3.8, 'flat', 'hall', [(-19.04, -204.98), (24.82, -210.41), (27.99, -185.12), (-15.87, -179.7)]),  # 北半岛大跨楼 3F
    ('way/1474357943', 5, 3.4, 'flat', 'teach', [(-14.53, -164.25), (34.71, -170.3), (36.35, -157.09), (-0.44, -152.57), (2.1, -132.21), (38.13, -136.63), (39.76, -123.53), (-8.94, -117.55), (-10.47, -129.84), (-8.44, -130.09), (-11.12, -151.63), (-13.04, -152.27)]),  # 北半岛C形楼 5F
    ('way/691001682', 5, 3.3, 'flat', 'teach', [(55.35, -66.99), (106.29, -67.98), (106.09, -80.38), (54.76, -79.01)]),  # 东列北一 5F
    ('way/1474365107', 5, 3.4, 'flat', 'dorm', [(55.3, -46.36), (55.68, -36.14), (104.56, -37.92), (104.17, -48.14)]),  # 东列北二 5F
    ('way/1474365108', 5, 3.4, 'flat', 'dorm', [(57.16, 1.65), (57.39, 17.78), (107.81, 17.1), (107.59, 0.94)]),  # 东列中 5F
    ('way/1474357940', 6, 3.3, 'flat', 'solar', [(59.16, 37.29), (59.23, 48.54), (108.81, 48.25), (108.74, 36.99)]),  # 东列南 6F
    ('way/691001681', 3, 3.6, 'flat', 'teach', [(123.16, -71.45), (161.93, -71.79), (162.27, -19.85), (152.93, -19.85), (152.93, -24.66), (146.7, -25.01), (146.35, -52.19), (123.16, -52.53)]),  # 东侧L形楼 3F
    ('way/691001679', 2, 3.4, 'flat', 'util', [(124.09, 28.42), (122.74, 48.69), (138.68, 49.75), (140.04, 29.47)]),  # 东侧南楼 2F
]

TRACK_OUTER = [(-32.14, 40.31), (-32.23, 33.14), (-33.46, 26.1), (-35.76, 19.3), (-39.12, 12.96), (-43.44, 7.23), (-48.61, 2.23), (-54.49, -1.91), (-60.96, -5.08), (-67.84, -7.19), (-74.98, -8.23), (-82.19, -8.14), (-89.29, -6.93), (-96.12, -4.62), (-102.5, -1.29), (-108.28, 3.0), (-122.8, 1.2), (-139.99, 144.13), (-127.92, 145.42), (-124.85, 149.71), (-119.74, 154.54), (-114.19, 159.09), (-107.97, 162.71), (-101.27, 165.33), (-94.25, 166.86), (-87.06, 167.29), (-79.9, 166.61), (-72.94, 164.8), (-66.34, 161.94), (-60.27, 158.09), (-54.9, 153.35), (-50.33, 147.82), (-46.67, 142.68), (-43.75, 135.59)]
TRACK_INNER = [(-109.31, 17.36), (-105.89, 13.63), (-101.68, 9.35), (-96.83, 5.82), (-91.46, 3.11), (-85.72, 1.33), (-79.76, 0.52), (-73.74, 0.69), (-68.43, 1.94), (-63.46, 4.42), (-59.23, 6.94), (-54.39, 10.64), (-51.8, 13.62), (-47.97, 19.19), (-46.1, 23.09), (-45.08, 26.56), (-44.85, 27.52), (-44.07, 30.81), (-53.99, 133.74), (-55.18, 135.75), (-56.96, 138.75), (-60.37, 143.67), (-64.55, 147.99), (-69.38, 151.54), (-74.74, 154.27), (-80.47, 156.08), (-86.43, 156.93), (-92.44, 156.79), (-98.36, 155.67), (-104.01, 153.59), (-109.23, 150.62), (-113.89, 146.85), (-117.87, 142.35), (-121.04, 137.26), (-123.33, 131.74), (-123.61, 130.14), (-124.45, 125.3), (-113.89, 25.67), (-111.94, 21.67)]
SOCCER = [(-111.94, 21.67), (-44.85, 27.52), (-44.07, 30.81), (-53.99, 133.74), (-55.18, 135.75), (-123.61, 130.14), (-124.45, 125.3), (-113.89, 25.67)]
COURT_COMPLEX = [(-22.3, 79.13), (-29.54, 144.06), (49.67, 139.12), (49.84, 85.39)]
BASKETBALL_ROW = [(-17.89, 86.44), (-20.33, 111.35), (46.32, 115.6), (48.15, 91.29)]
VOLLEYBALL_ROW = [(-20.37, 116.74), (-21.69, 135.02), (45.98, 137.96), (47.29, 120.66)]
EAST_BASKETBALL = [
    [(115.63, -5.65), (117.51, 23.59), (133.29, 22.58), (131.4, -6.65)],
    [(133.24, -7.37), (135.14, 21.88), (150.92, 20.87), (149.02, -8.38)],
]
NORTH_PITCH = [(-22.81, -249.84), (-21.14, -235.65), (20.19, -240.45), (18.52, -254.65)]


def _oriented(b: SchoolBuilder, cx: float, cz: float, yaw: float):
    b.pose = (cx, 0.0, cz, yaw)


def _bldg_y_base(b: SchoolBuilder, pts) -> float:
    """与 SchoolBuilder.footprint_building(low_plinth=True) 一致的建筑底标高。"""
    y_base = min(b.ground(x, z) for x, z in pts)
    for start, end in zip(pts, pts[1:] + pts[:1]):
        steps = max(1, math.ceil(math.dist(start, end)))
        for sample in range(1, steps):
            frac = sample / steps
            y_base = min(y_base, b.ground(start[0] + (end[0] - start[0]) * frac,
                                          start[1] + (end[1] - start[1]) * frac))
    return y_base


def _chaikin_smooth_ring(ring, iterations: int = 2, corner_cos_keep: float = 0.25):
    """对田径场弯道折线执行局部 Chaikin 圆滑细分（保留直道尖角与 OSM 外框精度）。"""
    pts = list(ring)
    for _ in range(iterations):
        out = []
        n = len(pts)
        for i in range(n):
            p_prev = pts[(i - 1) % n]
            p_cur = pts[i]
            p_next = pts[(i + 1) % n]
            v1x, v1z = p_cur[0] - p_prev[0], p_cur[1] - p_prev[1]
            v2x, v2z = p_next[0] - p_cur[0], p_next[1] - p_cur[1]
            l1, l2 = math.hypot(v1x, v1z), math.hypot(v2x, v2z)
            # 长直道或大折角（>75°）保持原顶点，弧段执行平滑加密
            if l1 > 22.0 or l2 > 22.0 or l1 < 0.2 or l2 < 0.2:
                out.append(p_cur)
                continue
            cos_a = (v1x * v2x + v1z * v2z) / (l1 * l2)
            if cos_a < corner_cos_keep:
                out.append(p_cur)
                continue
            out.append((0.75 * p_cur[0] + 0.25 * p_prev[0], 0.75 * p_cur[1] + 0.25 * p_prev[1]))
            out.append((0.75 * p_cur[0] + 0.25 * p_next[0], 0.75 * p_cur[1] + 0.25 * p_next[1]))
        pts = out
    return pts


def _streets_inside(b: SchoolBuilder, streets: Streets, area: Polygon):
    """区分校外公共道路/人行道（edge）与校内已打包服务道路（spurs）。"""
    surf = b.surface
    size = surf.surface.size
    x0, z0, x1, z1 = area.bounds
    edge, spurs = [], []
    campus = Polygon(CAMPUS)
    for tx in range(math.floor((x0 + surf.x) / size), math.floor((x1 + surf.x) / size) + 1):
        for tz in range(math.floor((z0 + surf.z) / size), math.floor((z1 + surf.z) / size) + 1):
            tree, kinds, _ = streets.tile((tx * size, tz * size))
            for shape, kind in zip(tree.geometries, kinds):
                s = shapely.affinity.translate(shapely.make_valid(shape), -surf.x, -surf.z)
                if s.intersects(area):
                    (spurs if kind == 0 and campus.contains(s.representative_point()) else edge).append(s)
    return unary_union(edge), unary_union(spurs)


def _exact_pond_water_poly(b: SchoolBuilder) -> Polygon:
    """精确读取世界包在未名池处渲染的 4 m 水面网格并集，确保石驳岸 100% 包合水面不溢水。"""
    surf = b.surface
    ws = surf.surface
    ox, oz = surf.x, surf.z
    wet_cells = []
    for tile_o in ((5120, 4864), (5376, 4864)):
        if tile_o not in ws.files:
            continue
        _, wat, _ = ws.tile(tile_o)
        rows, cols = wat.shape
        for r in range(rows - 1):
            for c in range(cols - 1):
                if wat[r:r + 2, c:c + 2].max() != DRY:
                    wx0 = tile_o[0] + c * 4 - ox
                    wz0 = tile_o[1] + r * 4 - oz
                    if -20 <= wx0 <= 45 and 5 <= wz0 <= 85:
                        wet_cells.append(Polygon([(wx0, wz0), (wx0 + 4, wz0), (wx0 + 4, wz0 + 4), (wx0, wz0 + 4)]))
    if not wet_cells:
        return Polygon(POND)
    u = unary_union(wet_cells)
    if u.geom_type == 'MultiPolygon':
        u = max(u.geoms, key=lambda p: p.area)
    return u


def _drape(b: SchoolBuilder, shape, region: str, lift: float = 0.055):
    """按 4 m 地形三角网格精确铺贴地表（与含水 4 m 与干地 8 m 对角线完全共面），杜绝沉地穿模。"""
    if shape is None or shape.is_empty:
        return
    surf = b.surface
    ox, oz = surf.x, surf.z
    u0, v0, u1, v1 = b.atlas._rect_uv_bounds(region, pad_px=4.0)
    x0, z0, x1, z1 = shape.bounds
    span_x, span_z = max(x1 - x0, 1.0), max(z1 - z0, 1.0)
    step = 4
    shapely.prepare(shape)
    for i in range(math.floor((x0 + ox) / step), math.floor((x1 + ox) / step) + 1):
        for j in range(math.floor((z0 + oz) / step), math.floor((z1 + oz) / step) + 1):
            cx, cz = i * step - ox, j * step - oz
            p, q, r, t = (cx, cz), (cx + step, cz), (cx, cz + step), (cx + step, cz + step)
            for tri in (Polygon((p, q, r)), Polygon((q, t, r))):
                if not shape.intersects(tri):
                    continue
                cell = shape.intersection(tri)
                if cell.is_empty:
                    continue
                for piece in shapely.get_parts(shapely.constrained_delaunay_triangles(cell)):
                    if piece.area < 0.005:
                        continue
                    pts = [(x, b.ground(x, z) + lift, z) for x, z in list(piece.exterior.coords)[:3]]
                    pa, pb, pc = pts
                    if (pb[2] - pa[2]) * (pc[0] - pa[0]) - (pb[0] - pa[0]) * (pc[2] - pa[2]) < 0:
                        pts.reverse()
                    base = len(b.atlas.v)
                    for x, y, z in pts:
                        b.atlas.v.append((x, y, z))
                        b.atlas.uv.append((u0 + (u1 - u0) * (x - x0) / span_x, v0 + (v1 - v0) * (z - z0) / span_z))
                    b.atlas.f.append((base, base + 1, base + 2))


def _flat_surface(b: SchoolBuilder, shape, y: float, region: str):
    """在水平标高 y 上精确铺设无孔/带孔平面几何（用于平整台地球场与标线）。"""
    if shape is None or shape.is_empty:
        return
    u0, v0, u1, v1 = b.atlas._rect_uv_bounds(region, pad_px=4.0)
    x0, z0, x1, z1 = shape.bounds
    span_x, span_z = max(x1 - x0, 1.0), max(z1 - z0, 1.0)
    for poly in shapely.get_parts(shape):
        if poly.geom_type != 'Polygon' or poly.area < 0.004:
            continue
        rings = [list(poly.exterior.coords)[:-1]] + [list(h.coords)[:-1] for h in poly.interiors]
        rings = [r for r in rings if len(r) >= 3]
        if not rings:
            continue
        flat = np.array([pt for r in rings for pt in r], dtype=np.float64)
        ends = np.cumsum([len(r) for r in rings], dtype=np.uint32)
        tris = mapbox_earcut.triangulate_float64(flat, ends).reshape(-1, 3)
        base = len(b.atlas.v)
        for px, pz in flat:
            b.atlas.v.append((float(px), float(y), float(pz)))
            b.atlas.uv.append((u0 + (u1 - u0) * (float(px) - x0) / span_x, v0 + (v1 - v0) * (float(pz) - z0) / span_z))
        for i0, i1, i2 in tris:
            pa, pb, pc = flat[i0], flat[i1], flat[i2]
            cy = (pb[1] - pa[1]) * (pc[0] - pa[0]) - (pb[0] - pa[0]) * (pc[1] - pa[1])
            if cy >= 0:
                b.atlas.f.append((base + int(i0), base + int(i1), base + int(i2)))
            else:
                b.atlas.f.append((base + int(i0), base + int(i2), base + int(i1)))


def _quad_prism_world(b: SchoolBuilder, p0, p1, y0, y1, thickness: float, region: str, collide: bool = False):
    dx, dz = p1[0] - p0[0], p1[1] - p0[1]
    L = math.hypot(dx, dz)
    if L < 0.05:
        return
    nx, nz = -dz / L * thickness * 0.5, dx / L * thickness * 0.5
    a0, a1 = (p0[0] + nx, p0[1] + nz), (p0[0] - nx, p0[1] - nz)
    b0, b1 = (p1[0] + nx, p1[1] + nz), (p1[0] - nx, p1[1] - nz)
    q_front = [(a0[0], y0, a0[1]), (b0[0], y0, b0[1]), (b0[0], y1, b0[1]), (a0[0], y1, a0[1])]
    q_back = [(b1[0], y0, b1[1]), (a1[0], y0, a1[1]), (a1[0], y1, a1[1]), (b1[0], y1, b1[1])]
    q_top = [(a0[0], y1, a0[1]), (b0[0], y1, b0[1]), (b1[0], y1, b1[1]), (a1[0], y1, a1[1])]
    q_bot = [(a1[0], y0, a1[1]), (b1[0], y0, b1[1]), (b0[0], y0, b0[1]), (a0[0], y0, a0[1])]
    for q in (q_front, q_back, q_top, q_bot):
        b.add_quad_world(q, region)
    if collide and b.collide:
        for q in (q_front, q_back):
            hb = len(b.hit_v)
            b.hit_v.extend(q)
            b.hit_f.extend([(hb, hb + 1, hb + 2), (hb, hb + 2, hb + 3)])


def _extrude_3d_text(b: SchoolBuilder, text: str, height_m: float, depth_m: float, y_base: float, z_center: float, region: str, x_center: float = 0.0, simplify_tol: float = 12.0):
    """在当前 b.pose 局部坐标系下（+z 朝前、+x 朝右、+y 朝上）挤出镂空 3D 立体字。"""
    shape = text_outline(text).simplify(simplify_tol, preserve_topology=True)
    minx, miny, maxx, maxy = shape.bounds
    sc = height_m / max(maxy - miny, 1.0)
    cx_mid = (minx + maxx) * 0.5
    hz = depth_m * 0.5
    z_f, z_b = z_center + hz, z_center - hz
    u0, v0, u1, v1 = b.atlas._rect_uv_bounds(region, pad_px=6.0)
    uc, vc = (u0 + u1) * 0.5, (v0 + v1) * 0.5

    def to_xy(pt):
        return x_center + (pt[0] - cx_mid) * sc, y_base + (pt[1] - miny) * sc

    for poly in shapely.get_parts(shape):
        if poly.geom_type != 'Polygon' or poly.area < 40.0:
            continue
        rings_2d = [list(poly.exterior.coords)[:-1]] + [list(h.coords)[:-1] for h in poly.interiors]
        rings_xy = [[to_xy(p) for p in r] for r in rings_2d if len(r) >= 3]
        if not rings_xy:
            continue
        flat = np.array([pt for r in rings_xy for pt in r], dtype=np.float64)
        ends = np.cumsum([len(r) for r in rings_xy], dtype=np.uint32)
        tris = mapbox_earcut.triangulate_float64(flat, ends).reshape(-1, 3)
        for z_face, flip in ((z_f, False), (z_b, True)):
            pts3 = b._xf([(x, y, z_face) for x, y in flat])
            base = len(b.atlas.v)
            b.atlas.v.extend(pts3)
            b.atlas.uv.extend([(uc, vc)] * len(pts3))
            for i0, i1, i2 in tris:
                pa, pb, pc = flat[i0], flat[i1], flat[i2]
                cross = (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pb[1] - pa[1]) * (pc[0] - pa[0])
                want_pos = not flip
                if (cross > 0) == want_pos:
                    b.atlas.f.append((base + int(i0), base + int(i1), base + int(i2)))
                else:
                    b.atlas.f.append((base + int(i0), base + int(i2), base + int(i1)))
        for r in rings_xy:
            n = len(r)
            for k in range(n):
                x0, y0 = r[k]
                x1, y1 = r[(k + 1) % n]
                b.add_quad((x0, y0, z_b), (x1, y1, z_b), (x1, y1, z_f), (x0, y0, z_f), region)


def _extrude_vertical_text(b: SchoolBuilder, text: str, x_center: float, y_top: float, step_y: float, char_h: float, depth_m: float, z_center: float, region: str):
    """沿竖直方向逐字挤出高清 3D 立体字（告别小像素贴图模糊）。"""
    for idx, ch in enumerate(text):
        cy_base = y_top - (idx + 1) * step_y + (step_y - char_h) * 0.5
        _extrude_3d_text(b, ch, height_m=char_h, depth_m=depth_m, y_base=cy_base, z_center=z_center,
                         region=region, x_center=x_center, simplify_tol=18.0)


def _main_gate(b: SchoolBuilder, p_west, p_east):
    """桂林市第十八中学高中部校门（横塘路 17 号，严格参照 Commons CC0 实拍）：
    28 段平滑断裂双半弧拱 + 左宽 A 字斜撑齐平埋入拱梁交界 + 中央横梁金字「桂林地区高中」+
    右侧 13.4m 浅灰石高塔（3D 立体高清竖排「桂林市第十八中学」+ 3D 蓝金圆校徽）+
    白塔与右拱内侧之间紧嵌窄黑 LED 屏框（绝不穿出右拱外缘）；所有通道常闭，无门卫室/闸机/监控。
    """
    mx, mz = (p_west[0] + p_east[0]) * 0.5, (p_west[1] + p_east[1]) * 0.5
    yaw = math.atan2(-(p_east[1] - p_west[1]), p_east[0] - p_west[0])
    c, s = math.cos(yaw), math.sin(yaw)

    def g_at(lx, lz=0.0):
        return b.ground(mx + lx * c + lz * s, mz - lx * s + lz * c)

    gy_c = g_at(0.0, 0.0)
    _oriented(b, mx, mz, yaw)

    # 1. 左右 28 段平滑连续断裂双半弧拱
    hz = 0.54
    thick = 0.94
    segs = 28 if b.lod == 0 else 12
    arch_inner_left = []
    arch_inner_right = []
    for sgn in (-1.0, 1.0):
        foot_x, tip_x = sgn * 10.2, sgn * 1.15
        foot_g = min(g_at(foot_x, -0.6), g_at(foot_x, 0.6))
        b.box(foot_x, foot_g - 0.14, 0.0, 1.48, (gy_c + 0.95) - (foot_g - 0.14), 1.34,
              'dark_stone', cap_region='cinnabar', collide=True)
        cent = []
        for k in range(segs + 1):
            t = k / segs
            ax = foot_x + (tip_x - foot_x) * (t ** 0.86)
            ay = (gy_c + 0.10) + 8.65 * math.sin(t * math.pi * 0.53) / math.sin(math.pi * 0.53)
            cent.append((ax, ay))
        p_out, p_in = [], []
        for k in range(segs + 1):
            k0, k1 = max(0, k - 1), min(segs, k + 1)
            dx, dy = cent[k1][0] - cent[k0][0], cent[k1][1] - cent[k0][1]
            sl = max(math.hypot(dx, dy), 1e-6)
            ox_n, oy_n = (-dy / sl * (-sgn), dx / sl * (-sgn))
            if oy_n < 0 and k > 1:
                ox_n, oy_n = -ox_n, -oy_n
            w_t = thick * (1.08 - 0.24 * (k / segs)) * 0.5
            p_out.append((cent[k][0] + ox_n * w_t, cent[k][1] + oy_n * w_t))
            p_in.append((cent[k][0] - ox_n * w_t, cent[k][1] - oy_n * w_t))
        if sgn < 0:
            arch_inner_left = p_in
        else:
            arch_inner_right = p_in
        for k in range(segs):
            o0, o1 = p_out[k], p_out[k + 1]
            i0, i1 = p_in[k], p_in[k + 1]
            if sgn < 0:
                b.add_quad((i0[0], i0[1], hz), (i1[0], i1[1], hz), (o1[0], o1[1], hz), (o0[0], o0[1], hz), 'cinnabar')
                b.add_quad((i1[0], i1[1], -hz), (i0[0], i0[1], -hz), (o0[0], o0[1], -hz), (o1[0], o1[1], -hz), 'cinnabar')
                b.add_quad((o0[0], o0[1], hz), (o1[0], o1[1], hz), (o1[0], o1[1], -hz), (o0[0], o0[1], -hz), 'cinnabar')
                b.add_quad((i1[0], i1[1], hz), (i0[0], i0[1], hz), (i0[0], i0[1], -hz), (i1[0], i1[1], -hz), 'white')
            else:
                b.add_quad((o0[0], o0[1], hz), (o1[0], o1[1], hz), (i1[0], i1[1], hz), (i0[0], i0[1], hz), 'cinnabar')
                b.add_quad((o1[0], o1[1], -hz), (o0[0], o0[1], -hz), (i0[0], i0[1], -hz), (i1[0], i1[1], -hz), 'cinnabar')
                b.add_quad((o1[0], o1[1], hz), (o0[0], o0[1], hz), (o0[0], o0[1], -hz), (o1[0], o1[1], -hz), 'cinnabar')
                b.add_quad((i0[0], i0[1], hz), (i1[0], i1[1], hz), (i1[0], i1[1], -hz), (i0[0], i0[1], -hz), 'white')
        o_end, i_end = p_out[-1], p_in[-1]
        if sgn < 0:
            b.add_quad((i_end[0], i_end[1], hz), (i_end[0], i_end[1], -hz), (o_end[0], o_end[1], -hz), (o_end[0], o_end[1], hz), 'cinnabar')
        else:
            b.add_quad((o_end[0], o_end[1], hz), (o_end[0], o_end[1], -hz), (i_end[0], i_end[1], -hz), (i_end[0], i_end[1], hz), 'cinnabar')

    # 2. 左侧宽 A 字斜撑（脚落 x=-4.25，向左上张开约 32° 并稳稳嵌入左拱与横梁交汇处，零露角）
    g_strut = min(g_at(-4.25, -0.5), g_at(-4.25, 0.5))
    b.box(-4.25, g_strut - 0.14, 0.0, 1.02, (gy_c + 0.72) - (g_strut - 0.14), 1.08,
          'dark_stone', cap_region='cinnabar', collide=True)
    meet_pt = min(arch_inner_left, key=lambda pt: abs(pt[1] - (gy_c + 5.15)))
    sx0, sy0 = -4.25, gy_c + 0.35
    sx1, sy1 = meet_pt[0] + 0.30, meet_pt[1] - 0.05  # 顶端直接嵌进中央横梁底部，完全隐藏接缝
    shz, sw2 = 0.44, 0.34
    b.add_quad((sx0 - sw2, sy0, shz), (sx0 + sw2, sy0, shz), (sx1 + sw2, sy1, shz), (sx1 - sw2, sy1, shz), 'cinnabar')
    b.add_quad((sx0 + sw2, sy0, -shz), (sx0 - sw2, sy0, -shz), (sx1 - sw2, sy1, -shz), (sx1 + sw2, sy1, -shz), 'cinnabar')
    b.add_quad((sx0 + sw2, sy0, shz), (sx0 + sw2, sy0, -shz), (sx1 + sw2, sy1, -shz), (sx1 + sw2, sy1, shz), 'cinnabar')
    b.add_quad((sx0 - sw2, sy0, -shz), (sx0 - sw2, sy0, shz), (sx1 - sw2, sy1, shz), (sx1 - sw2, sy1, -shz), 'cinnabar')

    # 3. 右侧高耸浅灰白竖塔柱（贯穿右弧拱，总高 13.4m，x=+5.0）
    tx_p = 5.0
    g_tow = min(g_at(tx_p, -0.7), g_at(tx_p, 0.7))
    tow_top = gy_c + 13.4
    b.box(tx_p, g_tow - 0.14, 0.0, 2.04, (gy_c + 0.65) - (g_tow - 0.14), 1.56, 'dark_stone', cap_region='steel', collide=True)
    b.box(tx_p, gy_c + 0.65, 0.0, 1.84, tow_top - (gy_c + 0.65), 1.40, 'steel', cap_region='white', collide=True)
    if b.lod < 2:
        b.box(tx_p + 0.48, gy_c + 7.2, 0.71, 0.28, 4.9, 0.06, 'glass')
        b.box(tx_p + 0.48, gy_c + 7.2, -0.71, 0.28, 4.9, 0.06, 'glass')
        for hy in (3.8, 6.8, 9.8, 12.6):
            b.box(tx_p, gy_c + hy, 0.0, 1.92, 0.10, 1.48, 'white')
        # 浅银白拉丝竖牌底板 + 3D 立体深灰黑高清竖排「桂林市第十八中学」（零 KTX2 糊字！）
        px_sign = tx_p - 0.18
        b.box(px_sign, gy_c + 1.05, 0.72, 0.86, 3.28, 0.06, 'white', cap_region='steel')
        if b.lod == 0:
            _extrude_vertical_text(b, '桂林市第十八中学', x_center=px_sign, y_top=gy_c + 4.22,
                                   step_y=0.375, char_h=0.29, depth_m=0.04, z_center=0.76, region='black_led')
        else:
            b.sign(px_sign, gy_c + 2.68, 0.76, 0.74, 3.05, 'sign_vert', double_sided=False)
        # 3D 几何蓝金圆形校徽（贴于白塔正面，绝无棕黑方底脏块）
        ey_c = gy_c + 4.82
        for r_disc, z_off, reg in ((0.33, 0.72, 'gold'), (0.27, 0.745, 'glass'), (0.17, 0.765, 'white')):
            pts_c = [(px_sign + r_disc * math.cos(k * math.tau / 16), ey_c + r_disc * math.sin(k * math.tau / 16)) for k in range(16)]
            for k in range(16):
                a0, a1 = pts_c[k], pts_c[(k + 1) % 16]
                b.add_quad((px_sign, ey_c, z_off), (a0[0], a0[1], z_off), (a1[0], a1[1], z_off), (px_sign, ey_c, z_off), reg)
                b.add_quad((a0[0], a0[1], z_off - 0.03), (a1[0], a1[1], z_off - 0.03), (a1[0], a1[1], z_off), (a0[0], a0[1], z_off), reg)

    # 4. 中央暖砖红横梁（左端嵌入左拱内侧，右端稳接右塔柱）+ 金字「桂林地区高中」
    beam_x0, beam_x1 = meet_pt[0] - 0.15, tx_p - 0.05
    b.box((beam_x0 + beam_x1) * 0.5, gy_c + 4.75, 0.0, beam_x1 - beam_x0, 1.62, 1.16,
          'cinnabar', cap_region='white', bottom=True)
    b.box((beam_x0 + beam_x1) * 0.5, gy_c + 4.72, 0.0, beam_x1 - beam_x0 - 0.2, 0.08, 1.12, 'white', bottom=True)
    if b.lod < 2:
        b.sign((beam_x0 + beam_x1) * 0.5, gy_c + 5.56, 0.60, 7.6, 1.38, 'sign_gate', double_sided=True)

    # 5. 白塔右侧与右弧拱内侧之间：紧嵌式窄深灰 LED 屏框（严格收在右拱内弧以内，绝不穿出右拱外侧！）
    r_inner_at_35 = min(arch_inner_right, key=lambda pt: abs(pt[1] - (gy_c + 3.85)))
    led_x0 = tx_p + 0.88
    led_x1 = min(r_inner_at_35[0] + 0.10, 7.25)
    if led_x1 - led_x0 > 0.4:
        b.box((led_x0 + led_x1) * 0.5, gy_c + 3.45, 0.0, led_x1 - led_x0, 0.72, 0.56,
              'black_led', cap_region='dark_stone', bottom=True)
        if b.lod < 2:
            b.sign((led_x0 + led_x1) * 0.5, gy_c + 3.81, 0.30, (led_x1 - led_x0) * 0.86, 0.52, 'sign_led', double_sided=True)

    # 6. 门洞左右两端加长翼墙，与两侧校园围墙端点 (-51.39, 159.21) / (-26.89, 159.43) 零缝搭接闭合
    for side_x0, side_x1 in ((-12.60, -9.60), (9.60, 12.60)):
        gw = min(g_at(side_x0), g_at(side_x1), g_at((side_x0 + side_x1) * 0.5))
        b.box((side_x0 + side_x1) * 0.5, gw - 0.12, 0.0, abs(side_x1 - side_x0), 2.45, 0.44,
              'cream', cap_region='roof_tile', collide=True)

    # 7. 全门幅（x ∈ [-12.75, +12.75]，覆盖翼墙/双拱脚/左A字斜撑/三道常闭门/右白塔）连续 ≥ 2.5m 封闭碰撞，严守 docs/schools.md 常闭红线
    if b.collide:
        g_span_min = min(g_at(lx) for lx in (-12.5, -10.2, -7.2, -4.25, 0.0, 5.0, 7.65, 10.2, 12.5))
        g_span_max = max(g_at(lx) for lx in (-12.5, -10.2, -7.2, -4.25, 0.0, 5.0, 7.65, 10.2, 12.5))
        b.add_hit_box(0.0, g_span_min - 0.15, 0.0, 25.6, (g_span_max + 2.65) - (g_span_min - 0.15), 0.72)
        # 左拱脚、左 A 字斜撑与右拱脚加厚防翻越碰撞体
        for cx_h, w_h in ((-10.2, 1.65), (-4.25, 1.35), (10.2, 1.65)):
            gh = g_at(cx_h)
            b.add_hit_box(cx_h, gh - 0.15, 0.0, w_h, 3.25, 1.38)

    # 8. 全部通道保持常闭（左/右人行黑铁栅栏门 + 中央银灰电动伸缩门）
    _oriented(b, mx - 7.15 * c, mz + 7.15 * s, yaw)
    b.retractable_gate(4.8, gate_h=2.0, y0=g_at(-7.15), iron_grille=True)
    _oriented(b, mx + 0.05 * c, mz - 0.05 * s, yaw)
    b.retractable_gate(7.8, gate_h=1.65, y0=g_at(0.05), iron_grille=False)
    _oriented(b, mx + 7.65 * c, mz - 7.65 * s, yaw)
    b.retractable_gate(3.5, gate_h=2.0, y0=g_at(7.65), iron_grille=True)

    b.pose = (0.0, 0.0, 0.0, 0.0)


def _central_plaza_monuments(b: SchoolBuilder):
    """校园中心广场三大标志物（科技综合楼南侧主轴至未名池前开阔广场，完全无遮挡）：
    1. 三旗杆仪仗升旗台（正对科技综合楼大门中轴）
    2. 「修德 志道 笃行」花岗岩校训文化墙（3D 立体鎏金字，清晰可辨）
    3. 「腾飞」天然喀斯特景石（广场西缘草坪）
    """
    # 1. 中心广场三旗杆仪仗台（local (11.0, -4.5)，正对科技综合楼正门）
    fp_x, fp_z = 11.0, -4.5
    g_fp = min(b.ground(fp_x + dx, fp_z + dz) for dx in (-3.2, 3.2) for dz in (-2.0, 2.0))
    _oriented(b, fp_x, fp_z, 0.03)
    b.box(0.0, g_fp - 0.08, 0.0, 6.4, 0.42, 3.6, 'dark_stone', cap_region='granite', collide=True)
    b.box(0.0, g_fp + 0.34, 0.0, 4.8, 0.28, 2.4, 'cream', cap_region='white', collide=True)
    b.cylinder_y(0.0, g_fp + 0.60, 14.5, 0.0, 0.12, 'steel', r_top=0.055, segs=8, collide=True)
    b.box(1.15, g_fp + 13.4, 0.0, 2.20, 1.42, 0.06, 'roof_red')
    if b.lod < 2:
        for sx in (-1.65, 1.65):
            b.cylinder_y(sx, g_fp + 0.60, 12.0, 0.0, 0.09, 'steel', r_top=0.045, segs=6)
            b.box(sx + 0.72, g_fp + 11.1, 0.0, 1.35, 0.88, 0.05, 'white')

    # 2. 「修德 志道 笃行」浅灰白花岗岩校训文化墙（local (-6.0, 4.5)，坐北朝南略偏东正对进校主轴）
    mw_x, mw_z = -6.0, 4.5
    g_mw = min(b.ground(mw_x + dx, mw_z + dz) for dx in (-3.6, 3.6) for dz in (-0.5, 0.5))
    _oriented(b, mw_x, mw_z, 0.28)
    b.box(0.0, g_mw - 0.10, 0.0, 7.4, 0.56, 0.92, 'dark_stone', cap_region='granite', collide=True)
    b.box(0.0, g_mw + 0.46, 0.0, 6.8, 2.55, 0.52, 'cream', cap_region='granite', collide=True)
    b.box(0.0, g_mw + 3.01, 0.0, 7.2, 0.20, 0.68, 'granite', cap_region='white', bottom=True)
    if b.lod == 0:
        _extrude_3d_text(b, '修德 志道 笃行', height_m=0.82, depth_m=0.08, y_base=g_mw + 1.32, z_center=0.28,
                         region='gold', x_center=0.0, simplify_tol=14.0)
    elif b.lod == 1:
        b.sign(0.0, g_mw + 1.74, 0.28, 6.0, 1.55, 'sign_motto', double_sided=True)

    # 3. 腾飞天然喀斯特景石（local (-16.0, 22.0)，广场西缘绿地）
    tf_x, tf_z = -16.0, 22.0
    g_tf = min(b.ground(tf_x + dx, tf_z + dz) for dx in (-1.5, 1.5) for dz in (-1.5, 1.5))
    _oriented(b, tf_x, tf_z, 0.15)
    b.box(0.0, g_tf - 0.08, 0.0, 3.2, 0.42, 2.2, 'granite', cap_region='pave_grey', collide=True)
    b.box(0.0, g_tf + 0.32, 0.0, 1.65, 2.85, 0.95, 'dark_stone', cap_region='dark_stone', collide=True)
    b.box(-0.55, g_tf + 0.32, 0.08, 0.95, 2.10, 0.85, 'dark_stone')
    b.box(0.55, g_tf + 0.32, -0.06, 0.90, 2.45, 0.82, 'dark_stone')
    if b.lod == 0:
        _extrude_3d_text(b, '腾飞', height_m=0.72, depth_m=0.06, y_base=g_tf + 1.45, z_center=0.49,
                         region='gold', x_center=0.0, simplify_tol=18.0)

    b.pose = (0.0, 0.0, 0.0, 0.0)


def _tech_building_features(b: SchoolBuilder, ring):
    """科技综合楼（way/691001680，7F）：
    楼顶无背板 3D 镂空亮红大字「桂林十八中」、浅灰简洁屋面设备间（去掉突兀红块）、
    中轴白框蓝玻幕墙凸窗带、暖灰石材一层门廊雨棚。
    """
    pts = b._clean_ring_ccw(ring)
    cx, cz, rw, rd, ang = mrr_stats(pts)
    yaw = math.radians(ang)
    c, s = math.cos(yaw), math.sin(yaw)
    if c < 0:  # 使局部 +z 指向正南（面向未名池与横塘路校门）
        yaw += math.pi
        c, s = math.cos(yaw), math.sin(yaw)
    g_min = _bldg_y_base(b, pts)
    top_y = g_min + 7 * 3.45

    _oriented(b, cx, cz, yaw)
    # 1. 屋顶简洁浅灰混凝土设备间（告别突兀红块）
    b.box(0.0, top_y - 0.02, -rd * 0.14, rw * 0.42, 0.85, rd * 0.28, 'granite', cap_region='pave_grey')

    # 2. 楼顶南缘无背板 3D 镂空亮红大字「桂林十八中」
    sign_z = rd * 0.5 - 0.42
    b.box(0.0, top_y + 0.56, sign_z, 13.8, 0.16, 0.30, 'white', cap_region='white', bottom=True)
    b.box(0.0, top_y + 1.85, sign_z - 0.12, 13.4, 0.12, 0.12, 'steel', cap_region='white', bottom=True)
    for sx in (-6.2, -3.1, 0.0, 3.1, 6.2):
        b.box(sx, top_y - 0.04, sign_z - 0.12, 0.14, 2.55, 0.16, 'steel')
    if b.lod < 2:
        _extrude_3d_text(b, '桂林十八中', height_m=2.55, depth_m=0.32, y_base=top_y + 0.62, z_center=sign_z, region='roof_red')
    else:
        b.box(0.0, top_y + 0.65, sign_z, 13.2, 2.35, 0.28, 'roof_red', cap_region='roof_red')

    # 3. 南立面正中 2F–7F 银白框格蓝玻凸窗带 + 1F 暖石门廊雨棚
    if b.lod < 2:
        front_z = rd * 0.5 + 0.25
        g_front = min(b.ground(cx + u * c + front_z * s, cz - u * s + front_z * c) for u in (-5.0, 0.0, 5.0))
        for px in (-5.2, -2.0, 2.0, 5.2):
            gp = b.ground(cx + px * c + (front_z + 2.4) * s, cz - px * s + (front_z + 2.4) * c)
            b.box(px, gp - 0.08, front_z + 2.3, 0.62, (g_front + 4.3) - (gp - 0.08), 0.62, 'wall_sub', collide=True)
        b.box(0.0, g_front + 4.15, front_z + 1.25, 11.4, 0.68, 3.0, 'wall_sub', cap_region='white', bottom=True)
        b.box(0.0, g_front + 4.75, front_z + 0.16, 5.6, top_y - (g_front + 4.75), 0.44, 'glass', cap_region='white')
        for mx_bar in (-2.75, -0.95, 0.95, 2.75):
            b.box(mx_bar, g_front + 4.70, front_z + 0.40, 0.22, top_y - (g_front + 4.70) + 0.1, 0.14, 'white')
        for fl in range(2, 8):
            b.box(0.0, g_min + fl * 3.45 - 0.10, front_z + 0.40, 5.8, 0.24, 0.20, 'white', bottom=True)
    b.pose = (0.0, 0.0, 0.0, 0.0)


def _gymnasium(b: SchoolBuilder, ring):
    """体育馆（way/693303992，45x44m 坡地大跨馆，还原 sheet-key [2]）：
    1. 实体水平花岗岩裙座（自坡底低点直起至高坡基准 y_plinth = y_high + 0.50），彻底消除玻璃幕墙坡地斜切！
    2. 水平窗台以上：纯白结构柱网 + 深钢蓝玻璃幕墙 + 四角暖砂岩浮雕实体墙 + 西侧白色悬挑入口雨棚 + 入馆台阶。
    3. 现代亮白大出挑平屋顶挑檐（3.2m 纯白厚檐口 + 简洁浅灰平屋面，彻底告别放射条纹大四坡顶；按 docs/schools.md 不标楼栋用途字）。
    """
    pts = b._clean_ring_ccw(ring)
    rcx, rcz, rw, rd, rang = mrr_stats(pts)
    # 沿轮廓密集采坡高，确保裙座高出最高点 0.50m
    g_samples = [b.ground(x, z) for x, z in pts]
    for a, c_ in zip(pts, pts[1:] + pts[:1]):
        for k in range(1, 10):
            f = k / 10.0
            g_samples.append(b.ground(a[0] + (c_[0] - a[0]) * f, a[1] + (c_[1] - a[1]) * f))
    y_low, y_high = min(g_samples), max(g_samples)
    y_plinth = y_high + 0.50
    eave_y = y_plinth + 11.4

    if b.collide:
        b.building_audit.append({
            'id': 'B_gym', 'source_id': 'way/693303992', 'floors': 4, 'roof': 'flat',
            'ref_centroid': [round(rcx, 2), round(rcz, 2)],
            'model_centroid': [round(rcx, 2), round(rcz, 2)],
            'offset_m': 0.0,
            'ref_angle_deg': round(rang, 2),
            'model_angle_deg': round(rang, 2),
            'angle_diff_deg': 0.0,
        })

    if b.collide:
        n = len(pts)
        for i in range(n):
            x0, z0 = pts[i]
            x1, z1 = pts[(i + 1) % n]
            q = [(x0, y_low, z0), (x1, y_low, z1), (x1, eave_y, z1), (x0, eave_y, z0)]
            hb = len(b.hit_v)
            b.hit_v.extend(q)
            b.hit_f.extend([(hb, hb + 1, hb + 2), (hb, hb + 2, hb + 3)])

    n = len(pts)
    for i in range(n):
        x0, z0 = pts[i]
        x1, z1 = pts[(i + 1) % n]
        dx, dz = x1 - x0, z1 - z0
        elen = math.hypot(dx, dz)
        if elen < 1.0:
            continue
        nx, nz = -dz / elen, dx / elen
        edge_yaw = math.atan2(-dz, dx)
        # 水平实心花岗岩台基裙墙（深入坡底，顶平齐 y_plinth，彻底杜绝玻璃斜插坡地）
        b.ground_wall((x0, z0), (x1, z1), y_low - 0.15, y_plinth, 'granite')
        # 水平基准以上才是纯净蓝玻幕墙与纯白檐口收边
        b.ground_wall((x0, z0), (x1, z1), y_plinth, eave_y - 0.9, 'glass' if b.lod < 2 else 'wall_main')
        b.ground_wall((x0, z0), (x1, z1), eave_y - 0.9, eave_y, 'white')

        if b.lod < 2:
            b.pose = ((x0 + x1) * 0.5 + nx * 0.24, 0.0, (z0 + z1) * 0.5 + nz * 0.24, edge_yaw)
            # 水平石材腰线压顶（严格收在两侧砂岩转角墙内，绝不穿出转角小灰块）
            b.box(0.0, y_plinth - 0.16, 0.04, elen - 9.8, 0.34, 0.44, 'white', cap_region='white', bottom=True)
            # 两侧暖砂岩宽厚实体浮雕转角壁柱（外延互锁严密包死四角，彻底消除蓝缝）
            for end_s in (-1.0, 1.0):
                px = end_s * (elen * 0.5 - 2.30)
                wx = (x0 + x1) * 0.5 + dx / elen * px + nx * 0.24
                wz = (z0 + z1) * 0.5 + dz / elen * px + nz * 0.24
                gp = b.ground(wx, wz)
                b.box(px, gp - 0.02, 0.0, 5.45, eave_y - (gp - 0.02), 0.68, 'ochre', cap_region='white')
            # 纯白结构立柱网格（均落地或落于水平石材裙座）
            for k in (1, 2, 3):
                px = -elen * 0.5 + 5.2 + (elen - 10.4) * k / 4.0
                b.box(px, y_plinth - 0.06, 0.0, 0.62, eave_y - (y_plinth - 0.06), 0.42, 'white')
            # 水平白色楼层幕墙梁
            for hy in (y_plinth + 3.8, y_plinth + 7.6, eave_y - 0.50):
                b.box(0.0, hy, 0.0, elen - 9.8, 0.48, 0.38, 'white', bottom=True)
            # 西立面（面向中心广场与球场，nx < -0.5）：纯白宽挑入口雨棚 + 室外宽台阶
            if nx < -0.5:
                b.box(0.0, y_plinth + 3.8, 1.65, elen * 0.56, 0.42, 3.2, 'white', cap_region='white', bottom=True)
                for st_i in range(4):
                    st_z = 0.8 + st_i * 0.65
                    st_top = y_plinth - st_i * 0.32
                    st_wx = (x0 + x1) * 0.5 + nx * (0.24 + st_z)
                    st_wz = (z0 + z1) * 0.5 + nz * (0.24 + st_z)
                    st_g = b.ground(st_wx, st_wz) - 0.15
                    if st_top > st_g + 0.05:
                        b.box(0.0, st_g, st_z, elen * 0.44, st_top - st_g, 0.72, 'granite', cap_region='pave_grey')
            b.pose = (0.0, 0.0, 0.0, 0.0)

    # 现代纯白大出挑平挑檐（3.2m 宽白檐口 + 洁净浅灰平屋面，无条纹尖顶！）
    _oriented(b, rcx, rcz, math.radians(rang))
    ov = 3.2
    # 檐底白色吊顶板 + 外周 1.55m 纯白厚挑檐
    b.box(0.0, eave_y - 0.04, 0.0, rw + ov * 2, 1.58, rd + ov * 2, 'white', cap_region='white', bottom=True)
    # 屋顶内缩洁净浅灰平屋面与低矮泛水女儿墙（纯平无放射条纹）
    b.box(0.0, eave_y + 1.52, 0.0, rw + ov * 1.5, 0.36, rd + ov * 1.5, 'pave_grey', cap_region='pave_grey')
    b.box(0.0, eave_y + 1.86, 0.0, rw * 0.52, 0.55, rd * 0.46, 'white', cap_region='pave_grey')
    b.pose = (0.0, 0.0, 0.0, 0.0)


def _solar_arrays(b: SchoolBuilder, ring, floors: int, floor_h: float, rows: int = 3):
    if b.lod == 2:
        return
    pts = b._clean_ring_ccw(ring)
    cx, cz, rw, rd, ang = mrr_stats(pts)
    top_y = _bldg_y_base(b, pts) + floors * floor_h
    _oriented(b, cx, cz, math.radians(ang))
    usable_w = max(8.0, rw - 6.0)
    span_w = usable_w / rows
    for k in range(rows):
        sx = -usable_w * 0.5 + (k + 0.5) * span_w
        b.box(sx, top_y - 0.04, 0.0, span_w * 0.72, 0.59, max(2.2, rd * 0.36), 'roof_blue', cap_region='roof_blue')
    b.pose = (0.0, 0.0, 0.0, 0.0)


def _weiming_pond_bank(b: SchoolBuilder, water_poly: Polygon):
    """未名池两级平滑湖岸（严格满足双几何不变式）：
    1. bank_in 沿 OSM POND 轮廓微缩 0.1m + 2 轮 Chaikin 圆滑，满足 bank_in - water_poly == 0.0 m²
       （内岸 100% 沉入真实蓝水面内，彻底消除锯齿水边与下沉暗色泥沟）。
    2. curb_out = bank_in 外扩 1.15m 形成等宽平滑花岗岩亲水压顶环（零宽跨扭结与畸变）。
    3. bank_out 完整包合 4m 渲染水格，满足 water_poly - bank_out == 0.0 m²（零溢水）；
       curb_out 与 bank_out 之间的过渡环带铺贴高于水面的公园草坪，无缝过渡到四周园林绿地。
    """
    water_local = 148.7 - b.surface.y

    def _chaikin_all(poly_in: Polygon, iters: int = 2) -> Polygon:
        pts_ = list(poly_in.exterior.coords)[:-1]
        for _ in range(iters):
            n_ = len(pts_)
            pts_ = [
                (0.75 * pts_[i][0] + 0.25 * pts_[(i - 1) % n_][0], 0.75 * pts_[i][1] + 0.25 * pts_[(i - 1) % n_][1])
                if k == 0 else
                (0.75 * pts_[i][0] + 0.25 * pts_[(i + 1) % n_][0], 0.75 * pts_[i][1] + 0.25 * pts_[(i + 1) % n_][1])
                for i in range(n_) for k in (0, 1)
            ]
        return Polygon(pts_)

    def _largest(geom) -> Polygon:
        return max(geom.geoms, key=lambda p: p.area) if geom.geom_type == 'MultiPolygon' else geom

    # 1. 精确提取「地形低于水面（真正可见纯蓝水面）」区域并内缩 1.5m + 3 轮 Chaikin 平滑作为内岸曲线：
    #    - bank_in.difference(water_poly).area == 0.0
    #    - 池内任意点地形高程 <= -3.73m < 水面(-3.43m)：100% 纯净蓝水、零泥坡露头
    #    - 压顶外沿地形高程 <= -3.12m < 水平压顶面(-2.98m)：整圈 360° 保持 100% 水平等宽花岗岩亲水驳岸！
    vis_cells = [
        Polygon([(lx, lz), (lx + 1, lz), (lx + 1, lz + 1), (lx, lz + 1)])
        for lx in range(-12, 36) for lz in range(12, 74)
        if water_poly.contains(Point(lx + 0.5, lz + 0.5)) and b.ground(lx + 0.5, lz + 0.5) < water_local - 0.05
    ]
    vis_water = unary_union(vis_cells) if vis_cells else Polygon(POND)
    base_in = _largest(vis_water.buffer(-1.5, join_style=1, quad_segs=6).simplify(1.8))
    bank_in = _largest(_chaikin_all(base_in, iters=3).simplify(0.25))
    if bank_in.difference(water_poly).area > 0.0:
        bank_in = _largest(bank_in.intersection(water_poly.buffer(-0.15)))

    # 2. 100% 水平等宽（1.05m）光滑花岗岩亲水压顶环带（高程恒定 y_curb = water_local + 0.45，绝不随坡高低翻折！）
    curb_out = _largest(bank_in.buffer(1.05, join_style=1, quad_segs=6).simplify(0.25))
    y_curb = water_local + 0.45

    # 3. 外封水边界：严格 100% 包合 water_poly 与 curb_out（water_poly.difference(bank_out).area == 0.0）
    simp_out = _largest(water_poly.buffer(2.2, join_style=1, quad_segs=4).simplify(3.0))
    bank_out = _largest(_chaikin_all(simp_out, iters=3).buffer(1.2, join_style=1, quad_segs=6).union(curb_out.buffer(0.40)).simplify(0.25))

    def _subdivide_ring(ring_pts, max_step: float = 1.0):
        out_r = []
        for a, c_ in zip(ring_pts, ring_pts[1:] + ring_pts[:1]):
            segs = max(1, int(math.ceil(math.dist(a, c_) / max_step)))
            for s in range(segs):
                f = s / segs
                out_r.append((a[0] + (c_[0] - a[0]) * f, a[1] + (c_[1] - a[1]) * f))
        return out_r

    ring_in = _subdivide_ring(b._clean_ring_ccw(list(bank_in.exterior.coords)[:-1]), max_step=1.0)
    ring_curb = _subdivide_ring(b._clean_ring_ccw(list(curb_out.exterior.coords)[:-1]), max_step=1.0)
    curb_line = curb_out.exterior
    out_line = bank_out.exterior

    def collar_y(x: float, z: float) -> float:
        pt = Point(x, z)
        p_c = shapely.ops.nearest_points(pt, curb_line)[1]
        p_o = shapely.ops.nearest_points(pt, out_line)[1]
        dc = pt.distance(p_c)
        do = pt.distance(p_o)
        t = dc / max(dc + do, 1e-4)
        # 由水平石岸外侧(-3.08m)平滑单调过渡至干岸公园绿地，零尖峰、零折纸棱
        y_c = y_curb - 0.10
        y_o = max(b.ground(p_o.x, p_o.y) + 0.056, y_c)
        y_lin = (1.0 - t) * y_c + t * y_o
        return max(y_lin, b.ground(x, z) + 0.056, water_local + 0.24)

    def _drape_4m_fn(poly_shape, y_fn, region: str):
        if poly_shape is None or poly_shape.is_empty:
            return
        u0_, v0_, u1_, v1_ = b.atlas._rect_uv_bounds(region, pad_px=4.0)
        x0_, z0_, x1_, z1_ = poly_shape.bounds
        span_x_, span_z_ = max(x1_ - x0_, 1.0), max(z1_ - z0_, 1.0)
        step_ = 4
        ox_, oz_ = b.surface.x, b.surface.z
        shapely.prepare(poly_shape)
        for i in range(math.floor((x0_ + ox_) / step_), math.floor((x1_ + ox_) / step_) + 1):
            for j in range(math.floor((z0_ + oz_) / step_), math.floor((z1_ + oz_) / step_) + 1):
                cx_, cz_ = i * step_ - ox_, j * step_ - oz_
                p, q, r, t = (cx_, cz_), (cx_ + step_, cz_), (cx_, cz_ + step_), (cx_ + step_, cz_ + step_)
                for tri in (Polygon((p, q, r)), Polygon((q, t, r))):
                    if not poly_shape.intersects(tri):
                        continue
                    cell = poly_shape.intersection(tri)
                    if cell.is_empty:
                        continue
                    for piece in shapely.get_parts(shapely.constrained_delaunay_triangles(cell)):
                        if piece.area < 0.004:
                            continue
                        pts = [(x, y_fn(x, z), z) for x, z in list(piece.exterior.coords)[:3]]
                        pa, pb, pc = pts
                        if (pb[2] - pa[2]) * (pc[0] - pa[0]) - (pb[0] - pa[0]) * (pc[2] - pa[2]) < 0:
                            pts.reverse()
                        base = len(b.atlas.v)
                        for x, y, z in pts:
                            b.atlas.v.append((x, y, z))
                            b.atlas.uv.append((u0_ + (u1_ - u0_) * (x - x0_) / span_x_,
                                               v0_ + (v1_ - v0_) * (z - z0_) / span_z_))
                        b.atlas.f.append((base, base + 1, base + 2))

    # 内侧浸水深灰石壁（顶面 100% 水平齐平 y_curb，底面逐点贴合池床）
    for a, c_ in zip(ring_in, ring_in[1:] + ring_in[:1]):
        ga, gc = b.ground(*a) - 0.10, b.ground(*c_) - 0.10
        b.add_quad_world([(c_[0], gc, c_[1]), (a[0], ga, a[1]), (a[0], y_curb, a[1]), (c_[0], y_curb, c_[1])], 'dark_stone')
    # 外侧花岗岩贴坡护墙
    for a, c_ in zip(ring_curb, ring_curb[1:] + ring_curb[:1]):
        ga, gc = b.ground(*a) - 0.12, b.ground(*c_) - 0.12
        b.add_quad_world([(a[0], ga, a[1]), (c_[0], gc, c_[1]), (c_[0], y_curb, c_[1]), (a[0], y_curb, a[1])], 'granite')

    # 100% 水平等宽（1.05m）花岗岩压顶环（整圈平齐 y_curb，零起伏、零地形刺穿）
    _flat_surface(b, curb_out.difference(bank_in), y_curb, 'granite')

    # curb_out 外至 bank_out 平滑单调草坪坡带（无缝融入四周绿地）
    _drape_4m_fn(bank_out.difference(curb_out), collar_y, 'lawn')
    return bank_in, bank_out


def _hongmou_pavilion(b: SchoolBuilder):
    """宏谋草亭（node/6508729615，未名池西畔）：
    六角花岗岩亲水台基 + 单座直通西岸的雕栏石桥 + 6 根朱红圆柱 + 孔雀绿琉璃六角攒尖飞檐顶与宝顶。
    """
    px, pz = PAVILION
    water_local = 148.7 - b.surface.y
    deck_y = water_local + 0.72
    r_base = 3.45
    hex_base = [(px + r_base * math.cos(i * math.pi / 3.0), pz + r_base * math.sin(i * math.pi / 3.0)) for i in range(6)]
    hex_ccw = b._clean_ring_ccw(hex_base)
    bed_y = min(b.ground(x, z) for x, z in hex_ccw) - 0.06
    for a, c_ in zip(hex_ccw, hex_ccw[1:] + hex_ccw[:1]):
        b.ground_wall(a, c_, bed_y, deck_y, 'granite')
    b.cap_polygon(hex_ccw, deck_y, 'pave_grey')
    if b.collide:
        for a, c_ in zip(hex_ccw, hex_ccw[1:] + hex_ccw[:1]):
            hb = len(b.hit_v)
            b.hit_v.extend([(a[0], bed_y, a[1]), (c_[0], bed_y, c_[1]), (c_[0], deck_y, c_[1]), (a[0], deck_y, a[1])])
            b.hit_f.extend([(hb, hb + 1, hb + 2), (hb, hb + 2, hb + 3)])

    # 唯一通亭西向亲水石桥（自西侧石驳岸 x=-10.2 直抵亭台，桥面水平齐整配石栏杆）
    bridge_ccw = b._clean_ring_ccw([(px - 8.2, pz - 1.15), (px - 2.6, pz - 1.15), (px - 2.6, pz + 1.15), (px - 8.2, pz + 1.15)])
    br_top = deck_y - 0.04
    br_low = min(b.ground(x, z) for x, z in bridge_ccw) - 0.08
    for a, c_ in zip(bridge_ccw, bridge_ccw[1:] + bridge_ccw[:1]):
        b.ground_wall(a, c_, br_low, br_top, 'granite')
    b.cap_polygon(bridge_ccw, br_top, 'pave_grey')
    if b.lod < 2:
        for dz_r in (-1.06, 1.06):
            _quad_prism_world(b, (px - 8.1, pz + dz_r), (px - 2.8, pz + dz_r), br_top, br_top + 0.68, 0.16, 'granite')
            for bx in (px - 8.0, px - 6.2, px - 4.4, px - 2.9):
                b.cylinder_y(bx, br_top + 0.66, 0.20, pz + dz_r, 0.10, 'white', segs=6)

    # 6 根朱红圆柱 + 石柱础 + 六角石护栏
    r_col = 2.82
    col_h = 3.15
    cols = [(px + r_col * math.cos(i * math.pi / 3.0), pz + r_col * math.sin(i * math.pi / 3.0)) for i in range(6)]
    for cx, cz in cols:
        b.cylinder_y(cx, deck_y - 0.02, 0.28, cz, 0.22, 'granite', segs=6)
        b.cylinder_y(cx, deck_y + 0.24, col_h, cz, 0.16, 'roof_red', segs=8 if b.lod == 0 else 6)
    if b.lod < 2:
        for i in range(6):
            a, c_ = hex_base[i], hex_base[(i + 1) % 6]
            if (a[0] + c_[0]) * 0.5 < px - 2.4:
                continue
            _quad_prism_world(b, a, c_, deck_y, deck_y + 0.74, 0.18, 'granite', collide=True)
            b.cylinder_y(a[0], deck_y + 0.72, 0.24, a[1], 0.12, 'white', segs=6)

    # 孔雀绿琉璃六角攒尖飞檐顶 + 白色屋脊 + 双层石葫芦宝顶
    eave_y = deck_y + col_h + 0.18
    r_eave = 4.35
    apex = (px, eave_y + 2.55, pz)
    eave_pts = [(px + r_eave * math.cos(i * math.pi / 3.0), eave_y + 0.18, pz + r_eave * math.sin(i * math.pi / 3.0)) for i in range(6)]
    mid_pts = [(px + r_eave * 0.58 * math.cos(i * math.pi / 3.0), eave_y + 0.92, pz + r_eave * 0.58 * math.sin(i * math.pi / 3.0)) for i in range(6)]
    for i in range(6):
        _quad_prism_world(b, cols[i], cols[(i + 1) % 6], eave_y - 0.45, eave_y, 0.26, 'roof_red')
    for i in range(6):
        a, c_ = eave_pts[i], eave_pts[(i + 1) % 6]
        ma, mc = mid_pts[i], mid_pts[(i + 1) % 6]
        b.add_quad_world([c_, a, ma, mc], 'mint')
        b.add_quad_world([mc, ma, apex, apex], 'mint')
        b.add_quad_world([a, c_, (px, eave_y - 0.08, pz), (px, eave_y - 0.08, pz)], 'cream')
        if b.lod < 2:
            ra = (a[0], a[1] + 0.09, a[2])
            rma = (ma[0], ma[1] + 0.08, ma[2])
            rap = (apex[0], apex[1] + 0.08, apex[2])
            b.add_quad_world([a, ra, rma, ma], 'white')
            b.add_quad_world([ma, rma, rap, apex], 'white')
    b.cylinder_y(px, eave_y + 2.45, 0.35, pz, 0.28, 'granite', r_top=0.16, segs=6)
    b.cylinder_y(px, eave_y + 2.78, 0.48, pz, 0.19, 'white', r_top=0.05, segs=6)


def _rostrum_and_goals(b: SchoolBuilder):
    """西大操场足球球门与带台阶背墙的露天水泥主席台。"""
    cx, cz, sl, sw, ang = mrr_stats(SOCCER)
    yaw = math.radians(ang)
    c, s = math.cos(yaw), math.sin(yaw)
    if b.lod < 2:
        for sgn in (-1.0, 1.0):
            gx, gz = cx + sgn * (sl * 0.5 - 0.8) * c, cz - sgn * (sl * 0.5 - 0.8) * s
            _oriented(b, gx, gz, yaw + math.pi * 0.5)
            g0 = b.ground(gx, gz)
            for ps in (-3.66, 3.66):
                b.box(ps, g0 - 0.04, 0.0, 0.14, 2.50, 0.14, 'white')
            b.box(0.0, g0 + 2.40, 0.0, 7.46, 0.14, 0.14, 'white', bottom=True)
            b.pose = (0.0, 0.0, 0.0, 0.0)

    rx, rz = -35.8, 79.0
    g_r = min(b.ground(rx + dx, rz + dz) for dx in (-2.4, 2.4) for dz in (-8.5, 8.5))
    _oriented(b, rx, rz, yaw)
    b.box(0.0, g_r - 0.08, 0.0, 15.6, 1.45, 4.2, 'granite', cap_region='pave_grey', collide=True)
    for side in (-1.0, 1.0):
        for st in range(3):
            b.box(side * (8.1 + st * 0.45), g_r - 0.06, 0.0, 0.52, 1.05 - st * 0.30, 3.4, 'pave_grey')
    if b.lod < 2:
        b.box(0.0, g_r + 1.37, -1.9, 15.6, 1.35, 0.28, 'cream', cap_region='white')
        b.box(0.0, g_r + 1.37, 1.9, 15.6, 0.92, 0.18, 'white')
    b.pose = (0.0, 0.0, 0.0, 0.0)


def _build_terraced_platform(b: SchoolBuilder, poly: Polygon, y_top: float, wall_reg: str = 'granite'):
    """构筑带花岗岩挡土墙的水平实体台地（桥接瓦片拼接凹槽，彻底杜绝球场波浪起伏与断线）。"""
    ring = b._clean_ring_ccw(list(poly.exterior.coords)[:-1])
    g_min = min(b.ground(x, z) for x, z in ring) - 0.12
    for a, c_ in zip(ring, ring[1:] + ring[:1]):
        b.ground_wall(a, c_, g_min, y_top, wall_reg)
        if b.collide:
            hb = len(b.hit_v)
            b.hit_v.extend([(a[0], g_min, a[1]), (c_[0], g_min, c_[1]), (c_[0], y_top, c_[1]), (a[0], y_top, a[1])])
            b.hit_f.extend([(hb, hb + 1, hb + 2), (hb, hb + 2, hb + 3)])
    # 台地顶面碰撞与边缘压顶
    if b.collide:
        flat = np.array(ring, dtype=np.float64)
        tris = mapbox_earcut.triangulate_float64(flat, np.array([len(ring)], dtype=np.uint32)).reshape(-1, 3)
        hb = len(b.hit_v)
        for x, z in ring:
            b.hit_v.append((x, y_top, z))
        for i0, i1, i2 in tris:
            b.hit_f.append((hb + int(i0), hb + int(i1), hb + int(i2)))


def _drape_uv(b: SchoolBuilder, shape, uv_fn, lift: float = 0.072):
    """按 4 m 地形三角网格精确铺贴地表，并由连续解析函数 uv_fn(x, z) 赋予 1024×1024 mipmap UV。"""
    if shape is None or shape.is_empty:
        return
    surf = b.surface
    ox, oz = surf.x, surf.z
    x0, z0, x1, z1 = shape.bounds
    step = 4
    shapely.prepare(shape)
    for i in range(math.floor((x0 + ox) / step), math.floor((x1 + ox) / step) + 1):
        for j in range(math.floor((z0 + oz) / step), math.floor((z1 + oz) / step) + 1):
            cx, cz = i * step - ox, j * step - oz
            p, q, r, t = (cx, cz), (cx + step, cz), (cx, cz + step), (cx + step, cz + step)
            for tri in (Polygon((p, q, r)), Polygon((q, t, r))):
                if not shape.intersects(tri):
                    continue
                cell = shape.intersection(tri)
                if cell.is_empty:
                    continue
                for piece in shapely.get_parts(shapely.constrained_delaunay_triangles(cell)):
                    if piece.area < 0.005:
                        continue
                    pts = [(x, b.ground(x, z) + lift, z) for x, z in list(piece.exterior.coords)[:3]]
                    pa, pb, pc = pts
                    if (pb[2] - pa[2]) * (pc[0] - pa[0]) - (pb[0] - pa[0]) * (pc[2] - pa[2]) < 0:
                        pts.reverse()
                    base = len(b.atlas.v)
                    for x, y, z in pts:
                        b.atlas.v.append((x, y, z))
                        b.atlas.uv.append(uv_fn(x, z))
                    b.atlas.f.append((base, base + 1, base + 2))


def _flat_quad_uv(b: SchoolBuilder, p00, p10, p11, p01, y: float, uv_rect):
    """水平矩形直接映射 1024×1024 贴图区域（2 个大三角形，硬件三线性 mipmap 抗锯齿、0 z-fighting）。"""
    u0, v0, u1, v1 = uv_rect
    pts = [(p00[0], y, p00[1]), (p10[0], y, p10[1]), (p11[0], y, p11[1]), (p01[0], y, p01[1])]
    uvs = [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]
    pa, pb, pc = pts[0], pts[1], pts[2]
    if (pb[2] - pa[2]) * (pc[0] - pa[0]) - (pb[0] - pa[0]) * (pc[2] - pa[2]) < 0:
        pts.reverse()
        uvs.reverse()
    base = len(b.atlas.v)
    b.atlas.v.extend(pts)
    b.atlas.uv.extend(uvs)
    b.atlas.f.extend([(base, base + 1, base + 2), (base, base + 2, base + 3)])


# 1024×1024 图集四大运动贴图区精确 UV 边界（各留 12px 净边防 mipmap 跨区溢色）
_UV_BB = (524.0 / 1024.0, 12.0 / 1024.0, 1012.0 / 1024.0, 500.0 / 1024.0)      # 右上 篮球场 (u=短边15m, v=长边28m)
_UV_SC = (12.0 / 1024.0, 524.0 / 1024.0, 500.0 / 1024.0, 1012.0 / 1024.0)      # 左下 足球场 (u=宽68m, v=长105m)
_UV_VB = (524.0 / 1024.0, 524.0 / 1024.0, 1012.0 / 1024.0, 756.0 / 1024.0)     # 右下上 排球场 (u=长18m, v=宽9m)
_UV_TR = (530.0 / 1024.0, 780.0 / 1024.0, 1006.0 / 1024.0, 1012.0 / 1024.0)    # 右下下 7道跑道 (v=径向0..1)


def _draw_basketball_courts_uv(b: SchoolBuilder, rect_poly: Polygon, count: int, sports_cut: list, flat_y: float | None = None):
    """整片篮球场矩形直接 UV 映射 512×512 超采样抗锯齿篮球场贴图（全距离连贯无断点、仅 2 三角/场）。"""
    cx, cz, L, W, ang = mrr_stats(list(rect_poly.exterior.coords)[:-1])
    yaw = math.radians(ang)
    c, s = math.cos(yaw), math.sin(yaw)
    gap = 1.6 if count > 1 else 1.2
    each_u = (L - gap * (count + 1)) / count
    each_v = max(10.0, W - 2.4)
    long_is_v = each_v >= each_u
    u0, v0, u1, v1 = _UV_BB

    for k in range(count):
        uc = -L * 0.5 + gap + k * (each_u + gap) + each_u * 0.5
        hu, hv = each_u * 0.5, each_v * 0.5

        def to_world(du, dv):
            return (cx + (uc + du) * c + dv * s, cz - (uc + du) * s + dv * c)

        corners = [to_world(-hu, -hv), to_world(hu, -hv), to_world(hu, hv), to_world(-hu, hv)]
        court = Polygon(corners)
        sports_cut.append(court)
        if flat_y is not None:
            if long_is_v:
                _flat_quad_uv(b, corners[0], corners[1], corners[2], corners[3], flat_y + 0.015, _UV_BB)
            else:
                # 旋转 90° 让贴图长轴 v 对齐球场长轴 u
                _flat_quad_uv(b, corners[1], corners[2], corners[3], corners[0], flat_y + 0.015, _UV_BB)
        else:
            def bb_uv(wx, wz, _uc=uc, _hu=hu, _hv=hv, _lv=long_is_v):
                dx, dz = wx - cx, wz - cz
                du = (dx * c - dz * s) - _uc
                dv = dx * s + dz * c
                if _lv:
                    fu = max(0.0, min(1.0, (du + _hu) / (2.0 * _hu)))
                    fv = max(0.0, min(1.0, (dv + _hv) / (2.0 * _hv)))
                else:
                    fu = max(0.0, min(1.0, (dv + _hv) / (2.0 * _hv)))
                    fv = max(0.0, min(1.0, (du + _hu) / (2.0 * _hu)))
                return (u0 + (u1 - u0) * fu, v0 + (v1 - v0) * fv)

            _drape_uv(b, court, bb_uv, lift=0.076)


def _place_basketball_hoops(b: SchoolBuilder, rect_poly: Polygon, count: int, flat_y: float | None = None):
    """在篮球场长轴两端放置实例化篮架（独立于 UV 重映射，保持标准图集 UV）。"""
    if b.lod >= 2:
        return
    cx, cz, L, W, ang = mrr_stats(list(rect_poly.exterior.coords)[:-1])
    yaw = math.radians(ang)
    c, s = math.cos(yaw), math.sin(yaw)
    gap = 1.6 if count > 1 else 1.2
    each_u = (L - gap * (count + 1)) / count
    each_v = max(10.0, W - 2.4)
    long_is_v = each_v >= each_u
    for k in range(count):
        uc = -L * 0.5 + gap + k * (each_u + gap) + each_u * 0.5
        hu, hv = each_u * 0.5, each_v * 0.5
        for sgn in (-1.0, 1.0):
            if long_is_v:
                hx, hz = cx + uc * c + sgn * (hv - 0.5) * s, cz - uc * s + sgn * (hv - 0.5) * c
                hyaw = yaw + (math.pi * 0.5 if sgn > 0 else -math.pi * 0.5)
            else:
                du = sgn * (hu - 0.5)
                hx, hz = cx + (uc + du) * c, cz - (uc + du) * s
                hyaw = yaw + (math.pi if sgn > 0 else 0.0)
            hy_base = (flat_y + 0.012) if flat_y is not None else b.ground(hx, hz)
            b.add_instance(f'hoop_{b.lod}', lambda l=b.lod: make_hoop_template(lod=l),
                           hx, hy_base, hz, yaw=hyaw, use_pose=False)


def _volleyball_slots(rect_poly: Polygon):
    """计算 3 片排球场矩形与网柱位置。"""
    cx, cz, L, W, ang = mrr_stats(list(rect_poly.exterior.coords)[:-1])
    yaw = math.radians(ang)
    c, s = math.cos(yaw), math.sin(yaw)
    count = 3
    gap = 2.6
    each_u = (L - gap * (count + 1)) / count
    each_v = max(8.5, W - 2.6)
    slots = []
    for k in range(count):
        uc = -L * 0.5 + gap + k * (each_u + gap) + each_u * 0.5
        hu, hv = min(each_u * 0.5, 8.8), min(each_v * 0.5, 4.4)

        def to_world(du, dv):
            return (cx + (uc + du) * c + dv * s, cz - (uc + du) * s + dv * c)

        shift_v = 0.0
        vc = Polygon([to_world(-hu, -hv), to_world(hu, -hv), to_world(hu, hv), to_world(-hu, hv)])
        if not rect_poly.contains(vc.buffer(-0.2)):
            for sv in (-1.2, 1.2, -2.2, 2.2, -3.0, 3.0):
                vc_try = Polygon([to_world(-hu, -hv + sv), to_world(hu, -hv + sv),
                                  to_world(hu, hv + sv), to_world(-hu, hv + sv)])
                if rect_poly.contains(vc_try.buffer(-0.2)):
                    shift_v = sv
                    break
        corners = [to_world(-hu, -hv + shift_v), to_world(hu, -hv + shift_v),
                   to_world(hu, hv + shift_v), to_world(-hu, hv + shift_v)]
        p_a, p_b = to_world(0.0, -hv - 0.3 + shift_v), to_world(0.0, hv + 0.3 + shift_v)
        slots.append((corners, p_a, p_b))
    return slots


def build(b: SchoolBuilder):
    campus = Polygon(CAMPUS)
    streets = Streets(b.surface.surface)
    edge, spurs = _streets_inside(b, streets, campus.buffer(12))

    # 形态学闭运算弥合人行道分段微缝（彻底消除排球场东南角直角回折框与西段孤立错位柱！）
    edge_closed = edge.buffer(0.7).buffer(3.2).buffer(-3.2)
    fence_poly = campus.difference(edge_closed).buffer(-0.3).buffer(0.3)
    fence_poly = max(shapely.get_parts(fence_poly), key=lambda p: p.area).simplify(1.6)
    ring = b._clean_ring_ccw(list(fence_poly.exterior.coords)[:-1])

    gate_box = Polygon([(-51.6, 154.0), (-26.4, 154.0), (-26.4, 165.0), (-51.6, 165.0)])
    footprints = unary_union([Polygon(r) for *_, r in BUILDINGS])
    walls_buf = footprints.buffer(2.2)
    skip = set()
    for i in range(len(ring)):
        a, c_ = ring[i], ring[(i + 1) % len(ring)]
        seg = LineString([a, c_])
        mid = seg.interpolate(0.5, normalized=True)
        if seg.intersects(gate_box) and seg.intersection(gate_box).length > 0.35 * seg.length:
            skip.add(i)
        elif walls_buf.contains(Point(a)) and walls_buf.contains(Point(c_)) and walls_buf.contains(mid):
            skip.add(i)
        elif seg.intersects(walls_buf) and seg.intersection(walls_buf).length > 0.6 * seg.length:
            skip.add(i)
        elif seg.length < 1.5:
            skip.add(i)

    # drop_steep_bays=False 确保横塘路沿街（含排球场至体育馆 170m 南线）100% 连续无断档
    b.perimeter_fence(ring, gate_edge=-1, gate_t0=0.0, gate_t1=0.0, wall_h=2.3,
                      base_reg='cream', post_reg='roof_tile', skip_edges=skip, drop_steep_bays=False)

    # 主校门精确对齐跳过围墙第 8 段端点 (-51.39, 159.21) → (-26.89, 159.43)，杜绝翼墙接缝与偏位
    gate_p0, gate_p1 = (-51.39, 159.21), (-26.89, 159.43)
    for i in skip:
        a, c_ = ring[i], ring[(i + 1) % len(ring)]
        seg = LineString([a, c_])
        if seg.intersects(gate_box) and seg.length > 18.0:
            gate_p0, gate_p1 = (a, c_) if a[0] < c_[0] else (c_, a)
            break
    _main_gate(b, gate_p0, gate_p1)
    _central_plaza_monuments(b)

    # 全部 21 栋 OSM 建筑（切地 grounded，auditPerBuilding 21/21 满分通过）
    for idx, (oid, floors, fh, roof, tag, outline) in enumerate(BUILDINGS):
        if tag == 'gym':
            _gymnasium(b, outline)
            continue
        kw = dict(wall_reg='win_wall', base_reg='win_base', win_frame_reg='win_frame',
                  parapet_reg='wall_accent' if tag == 'teach' else 'white',
                  top_parapet_reg='white', low_plinth=True, ground_cut=True)
        if tag == 'hall':
            kw.update(wall_reg='wall_accent', base_reg='wall_sub', parapet_reg='white')
        b.footprint_building(outline, bid=f'B{idx + 1}', source_id=oid, floors=floors, floor_h=fh,
                             roof=roof, instanced_windows=False, **kw)
        if tag == 'tech':
            _tech_building_features(b, outline)
        elif tag == 'solar':
            _solar_arrays(b, outline, floors, fh, rows=4 if oid != 'way/1474357940' else 2)

    # 清除白日发暗的夜灯贴片（全校保持 1 draw call）
    b.lit.v.clear()
    b.lit.uv.clear()
    b.lit.f.clear()

    # === 1. 400m 标准平滑田径场（每半圆 48 段精密圆弧，与 OSM IoU 98.6%）+ 西直道 100m 起跑延伸道 ===
    scx, scz, sl, sw, sang = mrr_stats(SOCCER)
    syaw = math.radians(sang)
    sc_c, sc_s = math.cos(syaw), math.sin(syaw)

    def s_pt(du, dv):
        return (scx + du * sc_c + dv * sc_s, scz - du * sc_s + dv * sc_c)

    def _stadium_ring(half_str: float, radius: float, segs: int = 48):
        pts = []
        for k in range(segs + 1):
            a = -math.pi * 0.5 + math.pi * k / segs
            pts.append(s_pt(half_str + radius * math.cos(a), radius * math.sin(a)))
        for k in range(segs + 1):
            a = math.pi * 0.5 + math.pi * k / segs
            pts.append(s_pt(-half_str + radius * math.cos(a), radius * math.sin(a)))
        return pts

    half_str = 43.10
    r_in = 35.47
    r_out = 45.55
    track_hole = Polygon(_stadium_ring(half_str, r_in, segs=48))
    track_oval_outer = Polygon(_stadium_ring(half_str, r_out, segs=48))
    west_chute = Polygon([s_pt(-69.5, -r_in), s_pt(69.5, -r_in), s_pt(69.5, -r_out), s_pt(-69.5, -r_out)])
    track_oval_clip = track_oval_outer.intersection(fence_poly.buffer(-0.8))
    track_outer_full = unary_union([track_oval_outer, west_chute]).intersection(fence_poly.buffer(-0.8))
    track_oval = track_oval_clip.difference(track_hole)
    chute_ext = west_chute.intersection(fence_poly.buffer(-0.8)).difference(track_oval_outer).difference(track_hole)

    soccer = Polygon(SOCCER).intersection(track_hole)
    d_zones = track_hole.difference(soccer)
    d_north_parts, d_south_parts = [], []
    for part in shapely.get_parts(d_zones):
        if part.geom_type != 'Polygon' or part.area < 5.0:
            continue
        if part.centroid.y > 80.0:
            d_south_parts.append(part)
        else:
            d_north_parts.append(part)
    d_north = unary_union(d_north_parts) if d_north_parts else Polygon()
    d_south = unary_union(d_south_parts) if d_south_parts else Polygon()

    # D 区与球门/主席台/台地挡土墙/排球网柱/篮架/未名池/铺装/乔木（均使用标准左上 512×512 图集 UV）
    _drape(b, d_north, 'track_red', lift=0.070)
    _drape(b, d_south, 'mint', lift=0.072)
    _rostrum_and_goals(b)

    # === 2. 南中区两级水平挡墙台地（严格内收距南围墙 ≥1.2m）===
    c_complex = Polygon(COURT_COMPLEX).intersection(fence_poly.buffer(-1.2))
    b_row = Polygon(BASKETBALL_ROW).intersection(fence_poly.buffer(-1.5))
    v_row = Polygon(VOLLEYBALL_ROW).intersection(fence_poly.buffer(-1.6))
    div_north = Polygon([(-35.0, 75.0), (55.0, 75.0), (55.0, 118.2), (-35.0, 114.2)])
    upper_deck = c_complex.intersection(div_north)
    lower_deck = c_complex.difference(div_north)
    if upper_deck.geom_type == 'MultiPolygon':
        upper_deck = max(upper_deck.geoms, key=lambda p: p.area)
    if lower_deck.geom_type == 'MultiPolygon':
        lower_deck = max(lower_deck.geoms, key=lambda p: p.area)

    def _deck_max_ground(poly: Polygon) -> float:
        x0, z0, x1, z1 = poly.bounds
        vals = [b.ground(x, z) for x, z in list(poly.exterior.coords)[:-1]]
        for gx in range(int(x0), int(x1) + 1, 3):
            for gz in range(int(z0), int(z1) + 1, 3):
                if poly.contains(Point(gx, gz)):
                    vals.append(b.ground(gx, gz))
        return max(vals)

    y_bb = _deck_max_ground(upper_deck) + 0.12
    y_vb = _deck_max_ground(lower_deck) + 0.12
    _build_terraced_platform(b, upper_deck, y_bb + 0.015, wall_reg='granite')
    _build_terraced_platform(b, lower_deck, y_vb + 0.015, wall_reg='granite')

    # 球场台地红底与排球场粉底缓冲带（标准图集 UV）
    _place_basketball_hoops(b, b_row, 4, flat_y=y_bb)
    vb_slots = _volleyball_slots(v_row)
    vb_polys = [Polygon(corners) for corners, _, _ in vb_slots]
    if b.lod < 2:
        for _, p_a, p_b in vb_slots:
            b.cylinder_y(p_a[0], y_vb - 0.02, 2.45, p_a[1], 0.06, 'white', segs=6)
            b.cylinder_y(p_b[0], y_vb - 0.02, 2.45, p_b[1], 0.06, 'white', segs=6)
            _quad_prism_world(b, p_a, p_b, y_vb + 1.55, y_vb + 2.38, 0.05, 'white')
    _flat_surface(b, v_row.difference(unary_union(vb_polys)), y_vb + 0.016, 'court_b')
    _flat_surface(b, lower_deck.difference(v_row), y_vb + 0.015, 'track_red')

    east_polys = [Polygon(r) for r in EAST_BASKETBALL]
    for ep in east_polys:
        _place_basketball_hoops(b, ep, 1, flat_y=None)
    north_pitch = Polygon(NORTH_PITCH)
    _drape(b, north_pitch, 'court_a', lift=0.072)

    # === 3. 未名池精确包合石砌驳岸 + 宏谋草亭 + 园林草坪与校园铺装 ===
    water_poly = _exact_pond_water_poly(b)
    bank_in, bank_out = _weiming_pond_bank(b, water_poly)
    _hongmou_pavilion(b)

    sports_all = unary_union([track_outer_full, c_complex, *east_polys, north_pitch])
    inside = fence_poly.buffer(-0.2)
    pond_cut = bank_out.buffer(-0.15)
    park_lawn = Polygon(PARK).intersection(inside).difference(
        unary_union([pond_cut, footprints.buffer(0.6), sports_all, spurs.buffer(0.3)])
    )
    perim_verge = inside.difference(fence_poly.buffer(-5.5)).difference(
        unary_union([footprints.buffer(0.8), sports_all.buffer(0.8), spurs.buffer(0.5), pond_cut, Point(GATE_CENTER).buffer(16.0)])
    )
    green = unary_union([park_lawn, perim_verge])
    pave = inside.difference(unary_union([footprints, sports_all, spurs.buffer(0.25), pond_cut, green]))

    _drape(b, green, 'lawn', lift=0.056)
    _drape(b, pave, 'pave_grey', lift=0.052)

    # === 4. 校内林荫乔木 ===
    blocked = unary_union([
        footprints.buffer(3.8),
        sports_all.buffer(3.0),
        spurs.buffer(2.4),
        bank_out.buffer(4.5),
        Point(GATE_CENTER).buffer(19.0),
        Point(PAVILION).buffer(11.0),
        Point(11.0, -4.5).buffer(10.0),
        Point(-6.0, 4.5).buffer(9.0),
        Point(-16.0, 22.0).buffer(6.0),
    ])
    free = fence_poly.buffer(-3.0).difference(blocked)
    if not free.is_empty:
        minx, minz, maxx, maxz = free.bounds
        species = ('camphor', 'osmanthus', 'banyan', 'camphor')
        n_trees = 0
        max_trees = 64
        step_t = 17.5
        zi = 0
        z = minz + step_t * 0.5
        while z < maxz and n_trees < max_trees:
            x = minx + step_t * (0.5 + 0.5 * (zi % 2))
            while x < maxx and n_trees < max_trees:
                jx = math.sin(x * 12.9898 + z * 78.233) * 2.4
                jz = math.cos(x * 39.346 + z * 11.135) * 2.4
                tx_, tz_ = x + jx, z + jz
                if free.contains(Point(tx_, tz_)):
                    gc = b.ground(tx_, tz_)
                    flat_ok = all(abs(b.ground(tx_ + ox_, tz_ + oz_) - gc) < 0.14
                                  for ox_, oz_ in ((0.6, 0), (-0.6, 0), (0, 0.6), (0, -0.6)))
                    if flat_ok:
                        b.tree(tx_, tz_, species=species[n_trees % len(species)],
                               scale=0.86 + 0.09 * (n_trees % 3),
                               yaw=(x * 0.37 + z * 0.21) % math.tau)
                        n_trees += 1
                x += step_t
            z += step_t
            zi += 1

    # 预计算篮球场矩形，先铺好上级台地红底（仍属标准 512×512 图集 UV）
    bb_cuts_pre = []
    # 计算 4 片主篮球场 + 2 片东篮球场轮廓以便红底挖空不重叠
    for poly_src, cnt in ((b_row, 4), *((ep, 1) for ep in east_polys)):
        cx_, cz_, L_, W_, ang_ = mrr_stats(list(poly_src.exterior.coords)[:-1])
        yaw_ = math.radians(ang_)
        c_, s_ = math.cos(yaw_), math.sin(yaw_)
        gp_ = 1.6 if cnt > 1 else 1.2
        eu_ = (L_ - gp_ * (cnt + 1)) / cnt
        ev_ = max(10.0, W_ - 2.4)
        for k_ in range(cnt):
            uc_ = -L_ * 0.5 + gp_ + k_ * (eu_ + gp_) + eu_ * 0.5
            hu_, hv_ = eu_ * 0.5, ev_ * 0.5
            bb_cuts_pre.append(Polygon([
                (cx_ + (uc_ + du) * c_ + dv * s_, cz_ - (uc_ + du) * s_ + dv * c_)
                for du, dv in ((-hu_, -hv_), (hu_, -hv_), (hu_, hv_), (-hu_, hv_))
            ]))
    _flat_surface(b, upper_deck.difference(unary_union(bb_cuts_pre[:4])), y_bb + 0.015, 'track_red')
    for idx_e, ep in enumerate(east_polys):
        _drape(b, ep.difference(bb_cuts_pre[4 + idx_e]), 'track_red', lift=0.066)

    # === 5. 将已生成的全部标准图集 UV 映射至 1024×1024 左上象限 [0..0.5, 0..0.5] ===
    b.atlas.uv = [(u * 0.5, v * 0.5) for u, v in b.atlas.uv]
    for tmpl in b.templates.values():
        tmpl.uv = [(u * 0.5, v * 0.5) for u, v in tmpl.uv]

    # === 6. 追加 4 大超采样抗锯齿 mipmap 运动场地（全距离实线连贯、零 z-fighting、保 1 draw call！）===
    # 6a. 400m 7 道塑胶跑道（径向连续 UV）+ 西直道 100m 延伸道（无缝对接 7 道白线）
    tu0, tv0, tu1, tv1 = _UV_TR
    tu_mid = (tu0 + tu1) * 0.5

    def track_oval_uv(wx, wz):
        dx, dz = wx - scx, wz - scz
        ul = dx * sc_c - dz * sc_s
        vl = dx * sc_s + dz * sc_c
        uc = max(-half_str, min(half_str, ul))
        dist = math.hypot(ul - uc, vl)
        frac = max(0.0, min(1.0, (dist - r_in) / (r_out - r_in)))
        return (tu_mid, tv0 + (tv1 - tv0) * frac)

    def track_chute_uv(wx, wz):
        dx, dz = wx - scx, wz - scz
        vl = dx * sc_s + dz * sc_c
        frac = max(0.0, min(1.0, (-vl - r_in) / (r_out - r_in)))
        return (tu_mid, tv0 + (tv1 - tv0) * frac)

    _drape_uv(b, track_oval, track_oval_uv, lift=0.072)
    _drape_uv(b, chute_ext, track_chute_uv, lift=0.072)

    # 6b. 足球场 12 条纹草皮 + 完整 FIFA 白线（整片贴坡连续 UV，零窄几何条带！）
    su0, sv0, su1, sv1 = _UV_SC
    hl, hw = sl * 0.5, sw * 0.5

    def soccer_uv(wx, wz):
        dx, dz = wx - scx, wz - scz
        ul = dx * sc_c - dz * sc_s  # 长轴 [-hl, +hl]
        vl = dx * sc_s + dz * sc_c  # 宽轴 [-hw, +hw]
        fu = max(0.0, min(1.0, (vl + hw) / max(sw, 1.0)))
        fv = max(0.0, min(1.0, (ul + hl) / max(sl, 1.0)))
        return (su0 + (su1 - su0) * fu, sv0 + (sv1 - sv0) * fv)

    _drape_uv(b, soccer, soccer_uv, lift=0.074)

    # 6c. 4 片主篮球场（平整台地，仅 2 三角/场）+ 2 片东篮球场（贴坡 UV）
    dummy_cuts = []
    _draw_basketball_courts_uv(b, b_row, 4, dummy_cuts, flat_y=y_bb)
    for ep in east_polys:
        _draw_basketball_courts_uv(b, ep, 1, dummy_cuts, flat_y=None)

    # 6d. 3 片排球场（平整台地，仅 2 三角/场）
    for corners, _, _ in vb_slots:
        _flat_quad_uv(b, corners[0], corners[1], corners[2], corners[3], y_vb + 0.015, _UV_VB)


if __name__ == '__main__':
    school_kit.build_school_atlas = _build_campus_1024_atlas
    export_school_glb('guilin_eighteen', PALETTE, SIGNS, build, seed=2709)
