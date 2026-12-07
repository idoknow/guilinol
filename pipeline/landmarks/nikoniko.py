"""Guilin Weixiaotang Plaza (桂林微笑堂商厦), OSM way/253743030 (~109 x 99 m).

Position, footprint and orientation follow OSM way/253743030 anchored at its
polygon centroid (-974.91, -121.59). Heights are estimated from 1.7 m
pedestrians and 4.2 m double-decker buses in 2019 Wikimedia Commons (CC0) and
2024–2025 aerial/street views: 6-storey retail wings 23.6 m (ground 4.8 m + five
3.76 m upper floors), flanking silver-grey aluminum stair pylons 27.0 m,
stepped corner glass cylinder 30.2 m, and white rooftop crown sign drum 35.0 m.

Shared Group-B procedural textures (public/textures/landmarks/B/) sample hues
from reference photos while keeping low-saturation harmony with docs/style.md:
- curtain_glass.png: #3c657a..#6791a5 blue-teal curtain glass, #283f4d spandrel
- plaza_pave.png: #b4b2aa / #9ea1a4 staggered granite & bluestone slabs
- signs.png: 1024x1024 CJK/Latin signage atlas rendered via system CJK fonts +
  dark glossy SMD LED screen panel (#0d131b..#172331 with sky-sheen highlight)
- surfaces.png: 1024x1024 4x4 procedural swatch sheet (aluminum #c7ccd0,
  warm white #eae5db, beige stone #d5cab7, dark granite #44494e, Shizijie red
  #b84a42 & yellow #cfa346 pavements, redwood #694435, cinnabar #b53b32,
  municipal sign blue #2d5f9a, dark panel #161d24, camphor foliage #395f34 /
  #5b803d, standing-seam roof #5c6468, terracotta #a96e5b, karst stone #9e9686,
  streetlamp bronze #52584f).
"""
from pathlib import Path
import math
import sys

import mapbox_earcut
import numpy as np
from PIL import Image, ImageDraw, ImageEnhance, ImageFont
import trimesh


SIGN_ATLAS = 1024

SWATCHES = dict(
    alum='#c7ccd0',
    white='#eae5db',
    beige='#d5cab7',
    dark='#44494e',
    red_pave='#b84a42',
    yellow_pave='#cfa346',
    wood='#694435',
    red='#b53b32',
    blue='#2d5f9a',
    screen='#141b23',
    leaf='#395f34',
    hedge='#5b803d',
    roof='#5c6468',
    terra='#a96e5b',
    karst='#9e9686',
    bronze='#52584f',
)

# Pixel rects (x, y, w, h) measured from top-left of 1024x1024 signs.png.
SIGN_RECTS = {
    'niko_crown': (0, 0, 1024, 160),
    'niko_arch': (0, 160, 640, 80),
    'gym_title': (640, 160, 384, 80),
    'gym_slogan': (0, 240, 640, 64),
    'xiaoxianggang': (640, 240, 384, 64),
    'road_szj_ns': (0, 304, 256, 192),
    'road_szj_ew': (256, 304, 256, 192),
    'road_yangqiao': (512, 304, 256, 192),
    'police_sign': (768, 304, 256, 96),
    'bus_shelter_hdr': (768, 400, 256, 96),
    'bus_shizijie': (0, 496, 224, 192),
    'bus_yangqiao': (224, 496, 224, 192),
    'stele_guilin': (448, 496, 128, 192),
    'jinma_vert': (576, 496, 128, 192),
    'led_screen': (704, 496, 320, 192),
    'bagui_roof': (0, 688, 384, 96),
    'hexie_sign': (384, 688, 384, 96),
    'nanfang_roof': (768, 688, 256, 96),
    'wenhua_roof': (0, 784, 256, 80),
    'ccb_sign': (256, 784, 384, 80),
    'fire_fascia': (640, 784, 384, 80),
    'shop_0': (0, 864, 256, 80),
    'shop_1': (256, 864, 256, 80),
    'shop_2': (512, 864, 256, 80),
    'shop_3': (768, 864, 256, 80),
    'shop_4': (0, 944, 256, 80),
    'shop_5': (256, 944, 256, 80),
    'shop_6': (512, 944, 256, 80),
    'shop_7': (768, 944, 256, 80),
}

# Dedicated 1024x1024 Guilin bus-sign & shelter lightbox atlas (2x supersampled from 2048x2048).
# Every rect pixel aspect matches its 3D window aspect in zhongshan_road.py within < 0.3%.
BUS_SIGN_ATLAS = 1024
BUS_SIGN_RECTS = {
    'totem_szj': (0, 0, 280, 512),      # 0.5469 <-> 0.84 x 1.54 m (0.5455, err 0.25%)
    'smart_szj': (284, 0, 280, 512),    # 0.5469 <-> 0.84 x 1.54 m (0.5455, err 0.25%)
    'lb_routes': (568, 0, 456, 256),    # 1.7813 <-> 2.00 x 1.12 m (1.7857, err 0.25%)
    'lb_scenic': (568, 260, 456, 256),  # 1.7813 <-> 2.00 x 1.12 m (1.7857, err 0.25%)
    'lb_map': (0, 520, 456, 256),       # 1.7813 <-> 2.00 x 1.12 m (1.7857, err 0.25%)
    'fascia_szj': (0, 784, 960, 64),    # 15.000 <-> 3.60 x 0.24 m (15.000, err 0.00%)
    'totem_yq': (460, 520, 280, 256),   # Yangqiao compact fallback
}


def _font(size, bold=False, sans=False):
    """CJK face for landmark signage (adapted from c_kit._font). Hard error if missing."""
    noto = '/usr/share/fonts/opentype/noto'
    candidates = []
    if sans:
        candidates.extend((
            (f'{noto}/NotoSansCJK-Bold.ttc', 2),
            ('/System/Library/Fonts/STHeiti Medium.ttc', 0),
            ('/System/Library/Fonts/Hiragino Sans GB.ttc', 0),
        ))
    if bold:
        candidates.append(('/System/Library/Fonts/Supplemental/Songti.ttc', 0))
    candidates.extend((
        (f'{noto}/NotoSerifCJK-Bold.ttc', 2),
        (f'{noto}/NotoSansCJK-Bold.ttc', 2),
        (f'{noto}/NotoSerifCJK-Regular.ttc', 2),
        ('/System/Library/Fonts/Supplemental/Songti.ttc', 0 if bold else 1),
        ('/System/Library/Fonts/Hiragino Sans GB.ttc', 0),
        ('/System/Library/Fonts/STHeiti Medium.ttc', 0),
    ))
    for path, index in candidates:
        if not Path(path).exists():
            continue
        try:
            return ImageFont.truetype(path, size, index=index)
        except OSError:
            try:
                return ImageFont.truetype(path, size, index=0)
            except OSError:
                continue
    raise SystemExit(
        'nikoniko: no CJK font for landmark signs. '
        'Need NotoSerifCJK-Bold.ttc / NotoSansCJK-Bold.ttc (or Songti); refusing ImageFont.load_default().'
    )


def _rgb(hex_color):
    hex_color = hex_color.lstrip('#')
    return tuple(int(hex_color[i:i + 2], 16) for i in (0, 2, 4))


def _clamp_img(arr):
    return Image.fromarray(np.uint8(np.clip(arr, 0, 255)))


def _draw_centered(draw, box_xywh, text, font, fill, stroke_w=0, stroke_fill=None):
    bx, by, bw, bh = box_xywh
    tb = draw.textbbox((0, 0), text, font=font, stroke_width=stroke_w)
    tw, th = tb[2] - tb[0], tb[3] - tb[1]
    tx = bx + (bw - tw) / 2.0 - tb[0]
    ty = by + (bh - th) / 2.0 - tb[1]
    draw.text(
        (tx, ty),
        text,
        font=font,
        fill=fill,
        stroke_width=stroke_w,
        stroke_fill=stroke_fill or fill,
    )


def build_signs_sheet():
    """Render 1024x1024 procedural CJK/English signage + dark reflective LED atlas."""
    rng = np.random.default_rng(20261905)
    sheet = Image.new('RGB', (SIGN_ATLAS, SIGN_ATLAS), (32, 36, 42))
    draw = ImageDraw.Draw(sheet)

    # 1. Landmark rooftop curved crown banner (original Guilin twin-peak emblem; no corporate conglomerate marks)
    x, y, w, h = SIGN_RECTS['niko_crown']
    draw.rectangle((x, y, x + w - 1, y + h - 1), fill=(242, 239, 232))
    for vx in range(x, x + w, 64):
        draw.line((vx, y, vx, y + h - 1), fill=(214, 212, 206), width=2)
    draw.rectangle((x, y, x + w - 1, y + 8), fill=(184, 190, 196))
    draw.rectangle((x, y + h - 9, x + w - 1, y + h - 1), fill=(176, 182, 188))
    # Original Guilin twin-peak & sweet-osmanthus emblem on left
    draw.polygon([(x + 36, y + 86), (x + 68, y + 26), (x + 100, y + 86)], fill=(44, 122, 66))
    draw.polygon([(x + 82, y + 86), (x + 114, y + 36), (x + 146, y + 86)], fill=(58, 140, 82))
    draw.ellipse((x + 80, y + 22, x + 102, y + 44), fill=(214, 174, 68))
    _draw_centered(draw, (x + 28, y + 98, 126, 44), '桂林名品', _font(24, bold=True, sans=True), (36, 42, 48))
    _draw_centered(
        draw, (x + 164, y + 12, 836, 92), '桂 林 微 笑 堂 商 厦',
        _font(76, bold=True), (28, 34, 42), stroke_w=2, stroke_fill=(28, 34, 42),
    )
    _draw_centered(
        draw, (x + 164, y + 104, 836, 42), 'GUILIN WEIXIAOTANG PLAZA',
        _font(31, bold=True, sans=True), (36, 44, 52), stroke_w=1,
    )

    # 2. Ground entrance arch fascia
    x, y, w, h = SIGN_RECTS['niko_arch']
    draw.rectangle((x, y, x + w - 1, y + h - 1), fill=(224, 228, 232))
    draw.rectangle((x + 3, y + 3, x + w - 4, y + h - 4), outline=(146, 154, 162), width=2)
    draw.polygon([(x + 24, y + 52), (x + 40, y + 20), (x + 56, y + 52)], fill=(44, 122, 66))
    draw.polygon([(x + 48, y + 52), (x + 62, y + 26), (x + 76, y + 52)], fill=(58, 140, 82))
    _draw_centered(draw, (x + 82, y + 6, 540, 42), '桂林微笑堂商厦', _font(36, bold=True), (28, 34, 42), stroke_w=1)
    _draw_centered(draw, (x + 82, y + 48, 540, 24), 'GUILIN WEIXIAOTANG PLAZA', _font(18, bold=True, sans=True), (44, 52, 60))

    # 3. Guilin Gymnasium rooftop '体育馆' & red slogan frieze
    x, y, w, h = SIGN_RECTS['gym_title']
    draw.rectangle((x, y, x + w - 1, y + h - 1), fill=(64, 72, 80))
    draw.rectangle((x + 2, y + 2, x + w - 3, y + h - 3), outline=(156, 164, 172), width=2)
    _draw_centered(
        draw, (x + 10, y + 6, w - 20, h - 12), '体  育  馆',
        _font(54, bold=True), (236, 194, 74), stroke_w=2, stroke_fill=(120, 88, 22),
    )

    x, y, w, h = SIGN_RECTS['gym_slogan']
    draw.rectangle((x, y, x + w - 1, y + h - 1), fill=(204, 210, 216))
    draw.line((x, y + h - 3, x + w - 1, y + h - 3), fill=(142, 150, 158), width=3)
    _draw_centered(
        draw, (x + 12, y + 6, w - 24, h - 12), '呵护未成年人   少年强则国强',
        _font(34, bold=True, sans=True), (178, 44, 38), stroke_w=1,
    )

    # 4. Xiao Xiang Gang Underground Mall portal fascia
    x, y, w, h = SIGN_RECTS['xiaoxianggang']
    draw.rectangle((x, y, x + w - 1, y + h - 1), fill=(32, 84, 146))
    draw.rectangle((x + 4, y + 4, x + w - 5, y + h - 5), outline=(238, 242, 246), width=2)
    _draw_centered(draw, (x + 12, y + 6, w - 24, 36), '小香港商业城', _font(32, bold=True, sans=True), (246, 248, 250), stroke_w=1)
    _draw_centered(draw, (x + 12, y + 42, w - 24, 16), 'XIAO XIANG GANG COMMERCIAL MALL', _font(13, bold=True, sans=True), (216, 228, 242))

    # 5. Municipal royal-blue road direction signs (Guilin standard layout)
    def paint_road_sign(rect_key, top_road, top_en, left_road, right_road, compass='北'):
        rx, ry, rw, rh = SIGN_RECTS[rect_key]
        draw.rectangle((rx, ry, rx + rw - 1, ry + rh - 1), fill=(28, 86, 154))
        draw.rectangle((rx + 6, ry + 6, rx + rw - 7, ry + rh - 7), outline=(242, 245, 248), width=4)
        # White compass badge top-left
        draw.rectangle((rx + 14, ry + 14, rx + 42, ry + 46), fill=(242, 245, 248))
        _draw_centered(draw, (rx + 14, ry + 14, 28, 24), compass, _font(18, bold=True, sans=True), (28, 86, 154))
        # Up arrow + straight road name
        cx = rx + rw // 2
        draw.polygon([(cx, ry + 16), (cx - 14, ry + 36), (cx + 14, ry + 36)], fill=(246, 248, 250))
        draw.rectangle((cx - 5, ry + 34, cx + 5, ry + 152), fill=(246, 248, 250))
        # Horizontal cross-road bar with left/right arrows
        hy = ry + 108
        draw.rectangle((rx + 28, hy - 4, rx + rw - 28, hy + 4), fill=(246, 248, 250))
        draw.polygon([(rx + 18, hy), (rx + 34, hy - 11), (rx + 34, hy + 11)], fill=(246, 248, 250))
        draw.polygon([(rx + rw - 18, hy), (rx + rw - 34, hy - 11), (rx + rw - 34, hy + 11)], fill=(246, 248, 250))
        # Road name labels
        draw.rectangle((cx - 68, ry + 42, cx + 68, ry + 88), fill=(28, 86, 154))
        _draw_centered(draw, (cx - 76, ry + 40, 152, 30), top_road, _font(26, bold=True, sans=True), (248, 250, 252), stroke_w=1)
        _draw_centered(draw, (cx - 84, ry + 70, 168, 18), top_en, _font(14, bold=True, sans=True), (222, 234, 246))
        _draw_centered(draw, (rx + 12, hy + 12, 106, 30), left_road, _font(22, bold=True, sans=True), (248, 250, 252))
        _draw_centered(draw, (rx + rw - 118, hy + 12, 106, 30), right_road, _font(22, bold=True, sans=True), (248, 250, 252))
        draw.line((rx + 10, ry + rh - 28, rx + rw - 10, ry + rh - 28), fill=(224, 234, 244), width=2)

    paint_road_sign('road_szj_ns', '中山中路', 'Zhongshan M. Rd.', '解放西路', '解放东路', '北')
    paint_road_sign('road_szj_ew', '解放东路', 'Jiefang E. Rd.', '中山北路', '中山中路', '东')
    paint_road_sign('road_yangqiao', '中山中路', 'Zhongshan M. Rd.', '西城路', '中心广场', '北')

    # 6. Police kiosk fascia & bus shelter header
    x, y, w, h = SIGN_RECTS['police_sign']
    draw.rectangle((x, y, x + w - 1, y + h - 1), fill=(26, 78, 146))
    draw.rectangle((x, y + h - 14, x + w - 1, y + h - 1), fill=(238, 242, 246))
    _draw_centered(draw, (x + 12, y + 8, w - 24, 48), '桂 林 交 警', _font(36, bold=True, sans=True), (248, 250, 252), stroke_w=1)
    _draw_centered(draw, (x + 12, y + 54, w - 24, 22), 'GUILIN TRAFFIC POLICE', _font(15, bold=True, sans=True), (214, 228, 244))

    x, y, w, h = SIGN_RECTS['bus_shelter_hdr']
    draw.rectangle((x, y, x + w - 1, y + h - 1), fill=(42, 88, 126))
    draw.rectangle((x + 3, y + 3, x + w - 4, y + h - 4), outline=(186, 202, 216), width=2)
    _draw_centered(draw, (x + 8, y + 10, w - 16, 44), '十字街(中心广场)', _font(26, bold=True, sans=True), (234, 238, 242))
    _draw_centered(draw, (x + 8, y + 56, w - 16, 28), '2 · 10 · 11(敬老) · 91 · 100路', _font(15, bold=True, sans=True), (222, 202, 150))

    # 7. Bus stop totems ('十字街' & '阳桥') in muted real-world Guilin red-title / transit-blue card style
    def paint_bus_totem(rect_key, station_zh, station_en, routes_a, routes_b):
        rx, ry, rw, rh = SIGN_RECTS[rect_key]
        draw.rectangle((rx, ry, rx + rw - 1, ry + rh - 1), fill=(214, 219, 223))
        draw.rectangle((rx + 3, ry + 3, rx + rw - 4, ry + rh - 4), outline=(42, 46, 50), width=4)
        draw.rectangle((rx + 8, ry + 8, rx + rw - 9, ry + 74), fill=(208, 215, 220), outline=(92, 120, 148), width=2)
        _draw_centered(draw, (rx + 12, ry + 12, rw - 24, 36), station_zh, _font(28, bold=True, sans=True), (156, 62, 66), stroke_w=1)
        _draw_centered(draw, (rx + 12, ry + 48, rw - 24, 20), station_en, _font(12, bold=True, sans=True), (128, 68, 72))
        draw.rectangle((rx + 8, ry + 80, rx + rw - 9, ry + 116), fill=(42, 88, 126))
        _draw_centered(draw, (rx + 10, ry + 82, rw - 20, 32), routes_a, _font(19, bold=True, sans=True), (234, 238, 242))
        draw.rectangle((rx + 8, ry + 122, rx + rw - 9, ry + 158), fill=(134, 62, 66))
        _draw_centered(draw, (rx + 10, ry + 124, rw - 20, 32), routes_b, _font(19, bold=True, sans=True), (224, 204, 152))
        _draw_centered(draw, (rx + 10, ry + 162, rw - 20, 22), '服务热线 3860887 · 票价2元', _font(13, bold=True, sans=True), (38, 42, 46))

    paint_bus_totem('bus_shizijie', '十字街(中心广场)', 'SHIZIJIE (CENTRAL SQUARE)', '2路  10路  91路  100路', '11路 (敬老爱老专线)')
    paint_bus_totem('bus_yangqiao', '阳  桥', 'YANGQIAO', '3路  10路  91路  100路', '11路 (敬老爱老专线)')

    # 8. Vertical karst boulder stele ('桂林山水甲天下')
    x, y, w, h = SIGN_RECTS['stele_guilin']
    stele_patch = np.full((h, w, 3), (156, 148, 134), dtype=float)
    stele_patch += rng.normal(0, 6.0, (h, w, 1))
    sheet.paste(_clamp_img(stele_patch), (x, y))
    draw = ImageDraw.Draw(sheet)
    stele_font = _font(23, bold=True)
    for idx, ch in enumerate('桂林山水甲天下'):
        _draw_centered(
            draw, (x + 18, y + 10 + idx * 24, w - 36, 24), ch,
            stele_font, (168, 34, 28), stroke_w=1, stroke_fill=(118, 22, 18),
        )

    # 9. Vertical '金马大厦' shaft sign (04-2024.jpg)
    x, y, w, h = SIGN_RECTS['jinma_vert']
    draw.rectangle((x, y, x + w - 1, y + h - 1), fill=(48, 52, 58))
    draw.rectangle((x + 5, y + 5, x + w - 6, y + h - 6), outline=(108, 114, 120), width=2)
    jm_font = _font(36, bold=True)
    for idx, ch in enumerate('金马大厦'):
        _draw_centered(
            draw, (x + 12, y + 12 + idx * 42, w - 24, 40), ch,
            jm_font, (232, 188, 68), stroke_w=1, stroke_fill=(132, 96, 24),
        )

    # 10. Dark glossy outdoor SMD LED billboard screen (Review Item 6)
    x, y, w, h = SIGN_RECTS['led_screen']
    yy, xx = np.mgrid[0:h, 0:w]
    # Diagonal sky-sheen across deep obsidian-navy black-matrix LED modules
    diag = (xx / float(w) * 0.65 + (1.0 - yy / float(h)) * 0.35)
    sheen = np.exp(-((diag - 0.54) / 0.19) ** 2)
    horizon = np.clip(1.0 - yy / float(h), 0.0, 1.0)
    led = np.zeros((h, w, 3), dtype=float)
    led[..., 0] = 13.0 + 9.0 * horizon + 22.0 * sheen
    led[..., 1] = 18.0 + 14.0 * horizon + 30.0 * sheen
    led[..., 2] = 26.0 + 20.0 * horizon + 38.0 * sheen
    # Subtle LED module cabinet grid & fine horizontal scanline matrix
    led[(yy % 24) == 0] *= 0.68
    led[(xx % 32) == 0] *= 0.72
    led[(yy % 3) == 0] *= 0.90
    sheet.paste(_clamp_img(led), (x, y))
    draw = ImageDraw.Draw(sheet)
    draw.rectangle((x, y, x + w - 1, y + h - 1), outline=(22, 26, 32), width=10)
    draw.rectangle((x + 10, y + 10, x + w - 11, y + h - 11), outline=(58, 70, 84), width=2)

    # 11. Rooftop & landmark building plaques
    def paint_banner(rect_key, bg, fg, border, main_text, sub_text=None, main_sz=48):
        rx, ry, rw, rh = SIGN_RECTS[rect_key]
        draw.rectangle((rx, ry, rx + rw - 1, ry + rh - 1), fill=bg)
        draw.rectangle((rx + 4, ry + 4, rx + rw - 5, ry + rh - 5), outline=border, width=3)
        if sub_text:
            _draw_centered(draw, (rx + 10, ry + 6, rw - 20, int(rh * 0.58)), main_text, _font(main_sz, bold=True), fg, stroke_w=1)
            _draw_centered(draw, (rx + 10, ry + int(rh * 0.62), rw - 20, int(rh * 0.30)), sub_text, _font(max(13, main_sz // 3), bold=True, sans=True), fg)
        else:
            _draw_centered(draw, (rx + 10, ry + 6, rw - 20, rh - 12), main_text, _font(main_sz, bold=True), fg, stroke_w=1)

    paint_banner('bagui_roof', (154, 38, 34), (246, 224, 152), (218, 184, 96), '八 桂 大 厦', 'BAGUI MANSION', 46)
    paint_banner('hexie_sign', (38, 108, 174), (246, 214, 88), (226, 236, 246), '和谐心理咨询中心', 'PSYCHOLOGICAL CENTER', 34)
    paint_banner('nanfang_roof', (34, 78, 134), (244, 246, 248), (196, 212, 228), '南 方 大 厦', None, 42)
    paint_banner('wenhua_roof', (134, 48, 42), (244, 232, 188), (204, 178, 122), '文 化 大 厦', None, 38)

    # Original local Guilin commercial bank fascia (no real bank trademarks)
    x, y, w, h = SIGN_RECTS['ccb_sign']
    draw.rectangle((x, y, x + w - 1, y + h - 1), fill=(240, 242, 244))
    draw.rectangle((x, y + h - 10, x + w - 1, y + h - 1), fill=(24, 82, 156))
    draw.rectangle((x + 20, y + 16, x + 62, y + 58), outline=(24, 82, 156), width=5)
    draw.polygon([(x + 41, y + 23), (x + 54, y + 37), (x + 41, y + 51), (x + 28, y + 37)], fill=(24, 82, 156))
    _draw_centered(draw, (x + 74, y + 6, w - 86, 40), '桂城商业银行', _font(34, bold=True, sans=True), (28, 34, 42), stroke_w=1)
    _draw_centered(draw, (x + 74, y + 46, w - 86, 20), 'GUICHENG COMMERCIAL BANK', _font(15, bold=True, sans=True), (48, 56, 66))

    # Fire rescue station fascia ('中国消防救援 / CHINA FIRE AND RESCUE')
    x, y, w, h = SIGN_RECTS['fire_fascia']
    draw.rectangle((x, y, x + w - 1, y + 52), fill=(184, 42, 36))
    draw.rectangle((x, y + 52, x + w - 1, y + h - 1), fill=(28, 76, 144))
    _draw_centered(draw, (x + 10, y + 4, w - 20, 44), '中 国 消 防 救 援', _font(34, bold=True, sans=True), (246, 222, 92), stroke_w=1)
    _draw_centered(draw, (x + 10, y + 54, w - 20, 22), 'CHINA FIRE AND RESCUE', _font(16, bold=True, sans=True), (242, 246, 250))

    # 12. Eight original local Guilin storefront fascia signs (no real-world brand trademarks)
    shops = [
        ('shop_0', (36, 40, 46), (242, 224, 172), '漓翠金玉坊', 'LICUI JADE & GOLD'),
        ('shop_1', (34, 88, 62), (244, 246, 244), '漓 江 商 行', 'LIJIANG CITY BANK'),
        ('shop_2', (164, 44, 38), (248, 226, 142), '桂林米粉 · 老字号', 'GUILIN NOODLES'),
        ('shop_3', (32, 82, 138), (246, 248, 250), '叠彩百草堂', 'DIECAI HERB PHARMACY'),
        ('shop_4', (152, 84, 48), (248, 240, 222), '象鼻山牛肉粉', 'XIANGSHAN NOODLES'),
        ('shop_5', (30, 34, 40), (236, 240, 244), '独秀智联馆', 'DUXIU SMART TECH'),
        ('shop_6', (128, 38, 44), (244, 218, 136), '桂香阁 · 桂林三宝', 'GUILIN SPECIALTIES'),
        ('shop_7', (38, 92, 106), (242, 246, 246), '漓 江 书 院', 'LIJIANG BOOKSTORE'),
    ]
    for key, bg, fg, zh, en in shops:
        paint_banner(key, bg, fg, tuple(min(255, c + 36) for c in bg), zh, en, 28)

    return sheet


def build_bus_signs_sheet():
    """Render high-res 1024x1024 Guilin bus-stop & shelter lightbox atlas (2x supersampled)."""
    S = 2
    W = BUS_SIGN_ATLAS * S
    sheet = Image.new('RGB', (W, W), (34, 37, 40))
    draw = ImageDraw.Draw(sheet)

    # Realistic weathered Guilin outdoor transit palette (restrained saturation matching misty karst streetscape)
    C_FRIT = (38, 41, 44)        # #26292C tempered-glass ceramic frit border
    C_PAPER = (212, 217, 221)    # #D4D9DD muted matte print paper under glass
    C_HDR_BG = (206, 213, 218)   # #CED5DA muted pale cyan-grey header
    C_HDR_LN = (92, 120, 148)    # #5C7894 restrained municipal blue rule
    C_BLUE = (42, 88, 126)       # #2A587E realistic weathered Guilin transit blue
    C_BLUE_LT = (66, 108, 142)
    C_RED = (156, 62, 66)        # #9C3E42 realistic muted vermilion title & current-stop frame
    C_RED_EN = (128, 68, 72)     # #804448 subdued red English subtitle
    C_SENIOR = (134, 62, 66)     # #863E42 calm brick-crimson for Route 11 senior-friendly line
    C_GOLD = (224, 204, 152)     # #E0CC98 soft matte warm gold Route 11 number
    C_GREEN = (62, 118, 86)      # #3E7656 natural camphor-tinted transit green
    C_INK = (32, 36, 40)         # #202428 deep charcoal station text
    C_MUTED = (84, 92, 98)
    C_MAGENTA = (146, 76, 94)    # #924C5E muted transfer pill
    C_RULE = (176, 182, 188)
    C_WHITE = (232, 235, 238)

    # Real Shizijie (Central Square) routes from web/src/bus/routes-data.json
    SZJ_ROUTES = [
        {
            'code': '2路', 'senior': False, 'hours': '6:45-19:15',
            'end': '琴潭中隐路口', 'next': '文明路',
            'short_stops': ['叠彩山', '凤北路口', '乐群路口', '十字街', '文明路', '象山公园', '民主路', '上海路口', '琴潭'],
            'full_stops': ['解放桥', '伏波山', '叠彩山', '凤北路口', '乐群路口', '十字街', '文明路', '象山公园', '民主路', '安新小区', '上海路口', '翠竹路', '琴潭中隐'],
            'roads': [('滨江北路', 0, 2), ('中山北/中路', 3, 5), ('文明/民主路', 6, 9), ('上海/翠竹路', 10, 12)],
            'transfer': '可换乘 10/11/91/100路',
        },
        {
            'code': '10路', 'senior': False, 'hours': '6:00-22:40',
            'end': '联达广场', 'next': '阳桥',
            'short_stops': ['桂林理工', '七星公园', '解放桥', '十字街', '阳桥', '西城路口', '南门桥南', '桂林站', '联达广场'],
            'full_stops': ['电子科大', '彭家岭', '桂林理工', '建干路口', '七星公园', '解放桥', '十字街', '阳桥', '西城路口', '南门桥南', '桂林站', '铁西车场', '联达广场'],
            'roads': [('建干/栖霞路', 0, 3), ('解放东路', 4, 5), ('中山中/南路', 6, 10), ('环城西路', 11, 12)],
            'transfer': '可换乘 2/11/91/100路',
        },
        {
            'code': '11路', 'senior': True, 'hours': '6:00-23:00',
            'end': '十一中学', 'next': '阳桥',
            'short_stops': ['七星公园', '解放桥', '十字街', '阳桥', '西城路口', '南门桥南', '桂林站', '瓦窑口', '十一中学'],
            'full_stops': ['七星公园', '解放桥', '十字街', '阳桥', '西城路口', '南门桥南', '桂林站', '上海路口', '翠竹路口', '瓦窑口', '桂青路', '十一中学', '万福广场'],
            'roads': [('解放东路', 0, 1), ('中山中路', 2, 4), ('中山南路', 5, 9), ('凯风路', 10, 12)],
            'transfer': '敬老爱老示范线 · 双层观光',
        },
        {
            'code': '91路', 'senior': False, 'hours': '6:15-19:00',
            'end': '平桂西路北', 'next': '阳桥',
            'short_stops': ['解放桥', '十字街', '阳桥', '西城路口', '南门桥南', '桂林站', '机场路口', '翠竹路', '平桂西路'],
            'full_stops': ['解放桥', '十字街', '阳桥', '西城路口', '南门桥南', '桂林站', '黑山路口', '机场路口', '翠竹路', '琴潭客运', '中隐路', '平桂西路北'],
            'roads': [('解放东路', 0, 0), ('中山中/南路', 1, 5), ('翠竹/机场路', 6, 9), ('平桂西路', 10, 11)],
            'transfer': '可换乘 1/2/10/11/100路',
        },
        {
            'code': '100路', 'senior': False, 'hours': '6:00-22:30',
            'end': '和平村', 'next': '阳桥',
            'short_stops': ['北极广场', '凤北路口', '乐群路口', '十字街', '阳桥', '西城路口', '南门桥南', '桂林站', '和平村'],
            'full_stops': ['桂林北站', '商贸城', '北极广场', '观音阁', '东镇路', '凤北路口', '乐群路口', '十字街', '阳桥', '西城路口', '南门桥南', '桂林站', '上海路口', '和平村'],
            'roads': [('中山北路', 0, 6), ('中山中路', 7, 9), ('中山南路', 10, 12), ('凯风南路', 13, 13)],
            'transfer': '南北主轴干线 · 双层巴士',
        },
    ]

    def rect2x(key):
        rx, ry, rw, rh = BUS_SIGN_RECTS[key]
        return rx * S, ry * S, rw * S, rh * S

    def draw_frit_border(x, y, w, h, bw=14, inner_bg=C_PAPER):
        draw.rectangle((x, y, x + w - 1, y + h - 1), fill=C_FRIT)
        # Subtle silk-screen ceramic frit dot fade along inner glass edge
        ix, iy, iw, ih = x + bw, y + bw, w - bw * 2, h - bw * 2
        draw.rectangle((ix, iy, ix + iw - 1, iy + ih - 1), fill=inner_bg)
        dot_step = 8
        for ring, sz in ((0, 3), (5, 2)):
            for dx in range(ix + 2, ix + iw - 2, dot_step):
                draw.rectangle((dx, iy + ring, dx + sz, iy + ring + sz), fill=(72, 78, 86))
                draw.rectangle((dx, iy + ih - 1 - ring - sz, dx + sz, iy + ih - 1 - ring), fill=(72, 78, 86))
            for dy in range(iy + 2, iy + ih - 2, dot_step):
                draw.rectangle((ix + ring, dy, ix + ring + sz, dy + sz), fill=(72, 78, 86))
                draw.rectangle((ix + iw - 1 - ring - sz, dy, ix + iw - 1 - ring, dy + sz), fill=(72, 78, 86))
        return ix + 8, iy + 8, iw - 16, ih - 16

    def draw_bus_emblem(cx, cy, r, dark_bg=False):
        # Authentic Guilin Bus badge: emerald green outer ring + crimson oval 'BUS'
        draw.ellipse((cx - r, cy - r, cx + r, cy + r), fill=C_GREEN)
        ir = int(r * 0.78)
        draw.ellipse((cx - ir, cy - ir, cx + ir, cy + ir), fill=C_WHITE)
        ox, oy = int(r * 0.72), int(r * 0.44)
        draw.ellipse((cx - ox, cy - oy, cx + ox, cy + oy), fill=C_RED)
        _draw_centered(draw, (cx - ox, cy - oy, ox * 2, oy * 2), 'BUS', _font(max(12, int(r * 0.54)), bold=True, sans=True), C_WHITE)
        if not dark_bg:
            _draw_centered(draw, (cx - r - 6, cy + r + 2, (r + 6) * 2, int(r * 0.50)), '桂林公交', _font(max(11, int(r * 0.44)), bold=True, sans=True), C_BLUE)

    def draw_mini_qr(x, y, sz):
        draw.rectangle((x, y, x + sz, y + sz), fill=C_WHITE, outline=(140, 148, 156), width=1)
        u = max(2, sz // 7)
        for fx, fy in ((0, 0), (4, 0), (0, 4)):
            draw.rectangle((x + 2 + fx * u, y + 2 + fy * u, x + 2 + (fx + 2) * u, y + 2 + (fy + 2) * u), fill=C_INK)
            draw.rectangle((x + 4 + fx * u, y + 4 + fy * u, x + (fx + 2) * u, y + (fy + 2) * u), fill=C_WHITE)
        for gx, gy in ((3, 1), (3, 3), (4, 3), (5, 4), (3, 5), (5, 5), (4, 6)):
            draw.rectangle((x + 2 + gx * u, y + 2 + gy * u, x + 2 + (gx + 1) * u - 1, y + 2 + (gy + 1) * u - 1), fill=C_INK)

    def draw_vertical_stop(cx, y0, y1, text, f_sz, col_w, is_cur=False):
        chars = list(text)
        n = len(chars)
        top_pad = 6 if is_cur else 5
        bot_pad = 5
        avail = max(16, (y1 - y0) - top_pad - bot_pad)
        char_sz = min(f_sz, max(11, int(avail / max(n, 2) * 0.94)))
        ft = _font(char_sz, bold=is_cur, sans=True)
        if is_cur:
            # Guilin signature: white fill + thin crimson rounded vertical frame with top breathing room
            bw = max(char_sz + 8, min(col_w - 2, int(char_sz * 1.44)))
            draw.rounded_rectangle(
                (cx - bw / 2, y0 + 4, cx + bw / 2, y1 - 2),
                radius=max(4, bw // 4), fill=(255, 255, 255), outline=C_RED, width=3,
            )
        color = C_RED if is_cur else C_INK
        if n == 1:
            _draw_centered(draw, (cx - col_w / 2, y0 + top_pad, col_w, avail), chars[0], ft, color)
        elif n == 2:
            # Balanced centered spacing for 2-char station names (natural rhythm, not stretched apart)
            gap = min(int(char_sz * 0.55), max(4, (avail - char_sz * 2) // 2))
            block_h = char_sz * 2 + gap
            by0 = y0 + top_pad + (avail - block_h) / 2.0
            _draw_centered(draw, (cx - col_w / 2, by0, col_w, char_sz + 2), chars[0], ft, color)
            _draw_centered(draw, (cx - col_w / 2, by0 + char_sz + gap, col_w, char_sz + 2), chars[1], ft, color)
        else:
            step = avail / n
            for idx, ch in enumerate(chars):
                cy = y0 + top_pad + idx * step
                _draw_centered(draw, (cx - col_w / 2, cy, col_w, step), ch, ft, color)

    def draw_direction_arrow(x0, x1, y_mid, label='开往方向'):
        # Guilin solid crimson right-pointing single-barb transit arrow
        f_lbl = _font(13, bold=True, sans=True)
        tb = draw.textbbox((0, 0), label, font=f_lbl)
        lw = tb[2] - tb[0]
        draw.text((x0 + 2, y_mid - (tb[3] - tb[1]) / 2 - tb[1]), label, font=f_lbl, fill=C_RED)
        ax0 = x0 + lw + 10
        ax1 = x1 - 4
        if ax1 - ax0 > 24:
            draw.line((ax0, y_mid, ax1 - 14, y_mid), fill=C_RED, width=3)
            draw.polygon([(ax1, y_mid), (ax1 - 18, y_mid - 6), (ax1 - 14, y_mid), (ax1 - 18, y_mid + 6)], fill=C_RED)

    def draw_route_card(x, y, w, h, rt, compact=False, current_stop='十字街'):
        # Card frame
        draw.rectangle((x, y, x + w - 1, y + h - 1), fill=C_PAPER, outline=(196, 204, 212), width=2)
        hdr_h = int(h * (0.24 if compact else 0.24))
        foot_h = int(h * (0.17 if compact else 0.16))
        body_y0 = y + hdr_h + 2
        body_y1 = y + h - foot_h - 2

        # 1) Header strip: Cobalt blue (standard) or Chinese crimson + bright gold (Route 11 senior-friendly)
        hdr_bg = C_SENIOR if rt['senior'] else C_BLUE
        draw.rectangle((x, y, x + w - 1, y + hdr_h), fill=hdr_bg)

        code_w = int(w * (0.23 if compact else 0.18))
        code_sz = int(hdr_h * (0.76 if compact else 0.80))
        f_code = _font(code_sz, bold=True, sans=True)
        if rt['senior']:
            _draw_centered(draw, (x + 4, y + 1, code_w, hdr_h - 2), rt['code'], f_code, C_GOLD, stroke_w=1, stroke_fill=(96, 20, 24))
        else:
            # Crisp thin white outline + muted outdoor crimson route number on transit blue header
            _draw_centered(draw, (x + 4, y + 1, code_w, hdr_h - 2), rt['code'], f_code, (206, 84, 80), stroke_w=2, stroke_fill=C_WHITE)

        # Center destination & next stop
        right_w = int(w * (0.31 if compact else 0.27))
        mid_x = x + code_w + 6
        mid_w = w - code_w - right_w - 12
        dir_txt = f"往{rt['end']} · 下站:{rt['next']}"
        if rt['senior']:
            dir_txt = f"敬老 · 往{rt['end']} · 下站:{rt['next']}"
        f_dir = _font(max(13, int(hdr_h * (0.45 if compact else 0.48))), bold=True, sans=True)
        tb = draw.textbbox((0, 0), dir_txt, font=f_dir)
        while (tb[2] - tb[0]) > mid_w and f_dir.size > 11:
            f_dir = _font(f_dir.size - 1, bold=True, sans=True)
            tb = draw.textbbox((0, 0), dir_txt, font=f_dir)
        draw.text((mid_x, y + (hdr_h - (tb[3] - tb[1])) / 2 - tb[1]), dir_txt, font=f_dir, fill=C_WHITE)

        # Right side 2-line hours + fare
        f_meta = _font(max(10, int(hdr_h * 0.36)), bold=True, sans=True)
        rx0 = x + w - right_w - 4
        _draw_centered(draw, (rx0, y + 2, right_w, hdr_h // 2 - 1), f"首末班 {rt['hours']}", f_meta, (240, 246, 252))
        _draw_centered(draw, (rx0, y + hdr_h // 2, right_w, hdr_h // 2 - 2), '票价2元 刷卡示证', f_meta, C_GOLD if rt['senior'] else (216, 232, 246))

        # 2) Vertical stop sequence (generous height, crisp +2px sizing)
        stops = rt['short_stops'] if compact else rt['full_stops']
        n_stops = len(stops)
        pad_x = 10
        col_w = (w - pad_x * 2) / n_stops
        stop_font_sz = 20
        for idx, st in enumerate(stops):
            cx = x + pad_x + (idx + 0.5) * col_w
            is_cur = (st == current_stop)
            draw_vertical_stop(cx, body_y0 + 1, body_y1 - 1, st, stop_font_sz, col_w, is_cur=is_cur)

        # 3) Bottom strip: crisp magenta transfer pill + Guilin crimson direction arrow
        fy = body_y1 + 2
        pill_w = min(192, int(w * 0.45))
        pill_y0 = fy + 1
        pill_y1 = max(pill_y0 + 12, y + h - 3)
        draw.rounded_rectangle((x + pad_x, pill_y0, x + pad_x + pill_w, pill_y1), radius=5, fill=C_MAGENTA)
        _draw_centered(draw, (x + pad_x + 4, pill_y0, pill_w - 8, pill_y1 - pill_y0), rt['transfer'], _font(12 if compact else 11, bold=True, sans=True), C_WHITE)
        draw_direction_arrow(x + pad_x + pill_w + 10, x + w - pad_x, (pill_y0 + pill_y1) // 2)

    # ------------------------------------------------------------------
    # 1. 'totem_szj' (560 x 1024 at 2x): Modern Guilin standing bus totem
    # ------------------------------------------------------------------
    tx, ty, tw, th = rect2x('totem_szj')
    ix, iy, iw, ih = draw_frit_border(tx, ty, tw, th, bw=14, inner_bg=C_PAPER)

    # Header block (~146px tall)
    hdr_h = 148
    top_h = 96
    draw.rectangle((ix, iy, ix + iw - 1, iy + top_h), fill=C_HDR_BG, outline=C_HDR_LN, width=3)
    draw_bus_emblem(ix + 54, iy + 40, 28)
    _draw_centered(draw, (ix + 96, iy + 10, iw - 106, 52), '十字街(中心广场)', _font(40, bold=True, sans=True), C_RED, stroke_w=1)
    _draw_centered(draw, (ix + 96, iy + 64, iw - 106, 26), 'SHIZIJIE (CENTRAL SQUARE)', _font(19, bold=True, sans=True), C_RED_EN)

    # Sub-header slogan + real Guilin hotlines + mini QRs
    draw.rectangle((ix, iy + top_h + 2, ix + iw - 1, iy + hdr_h), fill=(246, 248, 250), outline=C_RULE, width=1)
    draw.text((ix + 10, iy + top_h + 7), '公交优先  绿色出行  排队上车  文明乘车', font=_font(15, bold=True, sans=True), fill=C_INK)
    draw.text((ix + 10, iy + top_h + 28), '服务热线：3860887  3860897', font=_font(15, bold=True, sans=True), fill=C_BLUE)
    draw_mini_qr(ix + iw - 88, iy + top_h + 6, 38)
    draw_mini_qr(ix + iw - 44, iy + top_h + 6, 38)

    # 5 real Shizijie route cards
    cards_y0 = iy + hdr_h + 8
    cards_gap = 6
    card_h = (ih - hdr_h - 14 - cards_gap * 4) // 5
    for idx, rt in enumerate(SZJ_ROUTES):
        cy = cards_y0 + idx * (card_h + cards_gap)
        draw_route_card(ix, cy, iw, card_h, rt, compact=True)

    # ------------------------------------------------------------------
    # 2. 'smart_szj' (560 x 1024 at 2x): Guilin Smart Bus Real-Time LCD
    # ------------------------------------------------------------------
    sx, sy, sw, sh = rect2x('smart_szj')
    draw.rectangle((sx, sy, sx + sw - 1, sy + sh - 1), fill=(61, 67, 75))  # #3D434B matte steel bezel
    six, siy, siw, sih = draw_frit_border(sx + 8, sy + 8, sw - 16, sh - 16, bw=10, inner_bg=(236, 241, 246))

    # Top single-color red LED ticker bar (authentic transit LED, no neon glow)
    led_h = 74
    draw.rectangle((six, siy, six + siw - 1, siy + led_h), fill=(21, 26, 32))
    for ly in range(siy + 4, siy + led_h, 4):
        draw.line((six + 2, ly, six + siw - 3, ly), fill=(15, 19, 24), width=1)
    _draw_centered(draw, (six + 10, siy + 14, siw - 20, 44), '欢迎乘坐桂林公交 · 请有序排队上车', _font(26, bold=True, sans=True), (198, 76, 72))

    # Cobalt blue smart station header
    shdr_y = siy + led_h + 6
    shdr_h = 104
    draw.rectangle((six, shdr_y, six + siw - 1, shdr_y + shdr_h), fill=C_BLUE)
    draw_bus_emblem(six + 48, shdr_y + 52, 26, dark_bg=True)
    draw.text((six + 88, shdr_y + 14), '十字街(中心广场)', font=_font(34, bold=True, sans=True), fill=C_WHITE)
    draw.text((six + 88, shdr_y + 60), 'SHIZIJIE · 实时到站预报  14:26', font=_font(18, bold=True, sans=True), fill=(198, 224, 246))

    # 5 crisp high-contrast live arrival cards (2/10/11/91/100路)
    live_info = [
        ('2路', False, '往 琴潭中隐路口', '即将进站', '距本站 1 站 · 约1分钟', (58, 120, 84), 0.72),
        ('10路', False, '往 联达广场', '约 3 分钟', '距本站 2 站 · 解放桥', C_BLUE, 0.50),
        ('11路', True, '敬老线 · 往十一中学', '约 2 分钟', '距本站 1 站 · 解放桥', (156, 62, 66), 0.68),
        ('91路', False, '往 平桂西路北', '约 5 分钟', '距本站 3 站 · 七星公园', C_BLUE, 0.34),
        ('100路', False, '往 和平村', '约 4 分钟', '距本站 2 站 · 乐群路口', C_BLUE, 0.56),
    ]
    list_y0 = shdr_y + shdr_h + 12
    foot_bar_h = 114
    card_gap = 10
    lcard_h = (sih - (list_y0 - siy) - foot_bar_h - 16 - card_gap * 4) // 5
    for idx, (code, is_sen, dest, eta, sub, accent, prog) in enumerate(live_info):
        cy = list_y0 + idx * (lcard_h + card_gap)
        draw.rounded_rectangle((six + 4, cy, six + siw - 5, cy + lcard_h), radius=10, fill=C_WHITE, outline=(202, 212, 222), width=2)
        # Left route badge
        badge_w = 118
        badge_bg = C_SENIOR if is_sen else C_BLUE
        draw.rounded_rectangle((six + 14, cy + 12, six + 14 + badge_w, cy + lcard_h - 14), radius=8, fill=badge_bg)
        _draw_centered(draw, (six + 14, cy + 16, badge_w, lcard_h - 46), code, _font(32, bold=True, sans=True), C_GOLD if is_sen else C_WHITE)
        _draw_centered(draw, (six + 14, cy + lcard_h - 36, badge_w, 20), '敬老专线' if is_sen else '2元空调', _font(14, bold=True, sans=True), (242, 224, 174) if is_sen else (202, 224, 244))

        # Middle dest + ETA pill (auto-fit width with >= 10px margin before ETA pill)
        mx = six + 146
        eta_w = 118
        dest_max_w = (six + siw - eta_w - 26) - mx
        f_dest = _font(20, bold=True, sans=True)
        while draw.textbbox((0, 0), dest, font=f_dest)[2] > dest_max_w and f_dest.size > 14:
            f_dest = _font(f_dest.size - 1, bold=True, sans=True)
        draw.text((mx, cy + 16), dest, font=f_dest, fill=C_INK)
        draw.text((mx, cy + 46), sub, font=_font(16, bold=False, sans=True), fill=C_MUTED)
        draw.rounded_rectangle((six + siw - eta_w - 14, cy + 14, six + siw - 14, cy + 54), radius=8, fill=accent)
        _draw_centered(draw, (six + siw - eta_w - 14, cy + 14, eta_w, 40), eta, _font(20, bold=True, sans=True), C_WHITE)

        # Mini transit progress track at bottom of card
        tr_x0, tr_x1, tr_y = mx, six + siw - 22, cy + lcard_h - 22
        draw.line((tr_x0, tr_y, tr_x1, tr_y), fill=(208, 216, 224), width=4)
        cur_x = tr_x0 + int((tr_x1 - tr_x0) * 0.84)
        bus_x = tr_x0 + int((tr_x1 - tr_x0) * prog)
        draw.line((bus_x, tr_y, cur_x, tr_y), fill=accent, width=4)
        for frac in (0.0, 0.28, 0.56, 0.84, 1.0):
            px = tr_x0 + int((tr_x1 - tr_x0) * frac)
            r_dot = 6 if abs(frac - 0.84) < 0.01 else 4
            fill_dot = C_WHITE if abs(frac - 0.84) < 0.01 else (164, 174, 184)
            out_dot = C_RED if abs(frac - 0.84) < 0.01 else (120, 130, 140)
            draw.ellipse((px - r_dot, tr_y - r_dot, px + r_dot, tr_y + r_dot), fill=fill_dot, outline=out_dot, width=2)
        draw.rounded_rectangle((bus_x - 10, tr_y - 8, bus_x + 10, tr_y + 8), radius=3, fill=C_RED)

    # Bottom QR + info bar
    fy = siy + sih - foot_bar_h
    draw.rectangle((six, fy, six + siw - 1, siy + sih - 1), fill=(224, 232, 240), outline=(190, 202, 214), width=1)
    draw_mini_qr(six + 18, fy + 16, 80)
    draw_mini_qr(six + 110, fy + 16, 80)
    draw.text((six + 206, fy + 20), '扫码乘车 · 桂林智慧公交', font=_font(23, bold=True, sans=True), fill=C_BLUE)
    draw.text((six + 206, fy + 56), '票价 2元/人次 · 支持市民卡/乘车码', font=_font(16, bold=True, sans=True), fill=C_INK)
    draw.text((six + 206, fy + 82), '服务监督热线：0773-3860887', font=_font(15, bold=False, sans=True), fill=C_MUTED)

    # ------------------------------------------------------------------
    # 3. 'lb_routes' (912 x 512 at 2x): Center Shelter Lightbox (2-Col x 3-Row 5-Line Board)
    # ------------------------------------------------------------------
    rx, ry, rw, rh = rect2x('lb_routes')
    rix, riy, riw, rih = draw_frit_border(rx, ry, rw, rh, bw=12, inner_bg=C_PAPER)

    lhdr_h = 62
    draw.rectangle((rix, riy, rix + riw - 1, riy + lhdr_h), fill=C_HDR_BG, outline=C_HDR_LN, width=2)
    draw_bus_emblem(rix + 34, riy + 24, 19)
    draw.text((rix + 68, riy + 6), '十字街(中心广场)', font=_font(32, bold=True, sans=True), fill=C_RED)
    draw.text((rix + 350, riy + 17), 'SHIZIJIE (CENTRAL SQUARE)', font=_font(19, bold=True, sans=True), fill=C_RED_EN)
    draw.text((rix + riw - 220, riy + 8), '公交优先 · 绿色出行', font=_font(15, bold=True, sans=True), fill=C_INK)
    draw.text((rix + riw - 220, riy + 33), '热线 3860887 3860897', font=_font(14, bold=True, sans=True), fill=C_BLUE)

    # 2 columns x 3 rows: gives each route card generous 130px height (2x) so every vertical stop is crisp
    grid_y0 = riy + lhdr_h + 6
    col_gap = 8
    row_gap = 6
    col_w2 = (riw - col_gap) // 2
    row_h3 = (rih - lhdr_h - 10 - row_gap * 2) // 3
    placements = [
        (0, 0, SZJ_ROUTES[0]),
        (0, 1, SZJ_ROUTES[1]),
        (0, 2, SZJ_ROUTES[2]),
        (1, 0, SZJ_ROUTES[3]),
        (1, 1, SZJ_ROUTES[4]),
    ]
    for c_idx, r_idx, rt in placements:
        cx0 = rix + c_idx * (col_w2 + col_gap)
        cy0 = grid_y0 + r_idx * (row_h3 + row_gap)
        rt_view = dict(rt)
        rt_view['full_stops'] = rt['short_stops']
        rt_view['roads'] = [
            ('解放东路 / 叠彩', 0, 2),
            ('中山中路 · 十字街', 3, 5),
            ('中山南路 / 终点', 6, len(rt['short_stops']) - 1),
        ]
        draw_route_card(cx0, cy0, col_w2, row_h3, rt_view, compact=False)

    # Bottom-right slot: Guilin Transit Hub Transfer & Fare Card (text wrapped clear of QR)
    info_x = rix + col_w2 + col_gap
    info_y = grid_y0 + 2 * (row_h3 + row_gap)
    draw.rectangle((info_x, info_y, info_x + col_w2 - 1, info_y + row_h3 - 1), fill=C_HDR_BG, outline=C_HDR_LN, width=2)
    draw.rectangle((info_x, info_y, info_x + col_w2 - 1, info_y + 28), fill=C_BLUE)
    draw.text((info_x + 12, info_y + 4), '十字街核心换乘枢纽 · 乘车指南', font=_font(16, bold=True, sans=True), fill=C_WHITE)
    draw.text((info_x + 12, info_y + 36), '本站：2·10·11(敬老)·91·100路', font=_font(15, bold=True, sans=True), fill=C_RED)
    draw.text((info_x + 12, info_y + 60), '解放路侧换乘：1路 · 3路 · 24路', font=_font(14, bold=True, sans=True), fill=C_INK)
    draw.text((info_x + 12, info_y + 82), '票价 2元/人次 · 刷卡/扫码乘车', font=_font(14, bold=False, sans=True), fill=C_MUTED)
    draw.text((info_x + 12, info_y + 104), '服务热线：3860887  3860897', font=_font(14, bold=True, sans=True), fill=C_BLUE)
    draw_mini_qr(info_x + col_w2 - 74, info_y + 44, 62)

    # ------------------------------------------------------------------
    # 4. 'lb_scenic' (912 x 512 at 2x): Left Shelter Lightbox (Guilin Ink-Wash Landscape)
    # ------------------------------------------------------------------
    lx, ly, lw, lh = rect2x('lb_scenic')
    lix, liy, liw, lih = draw_frit_border(lx, ly, lw, lh, bw=12, inner_bg=(236, 240, 236))

    # Painterly Song/Yuan cyan-ink Guilin karst & Li River gradient canvas
    yy, xx = np.mgrid[0:lih, 0:liw]
    t_y = yy / float(max(1, lih - 1))
    t_x = xx / float(max(1, liw - 1))
    canvas = np.zeros((lih, liw, 3), dtype=float)
    # Soft misty rice-paper sky -> pale jade river horizon -> calm water reflection
    sky_r = 240.0 - 18.0 * t_y - 6.0 * t_x
    sky_g = 244.0 - 11.0 * t_y - 3.0 * t_x
    sky_b = 240.0 - 4.0 * t_y + 4.0 * t_x
    canvas[..., 0], canvas[..., 1], canvas[..., 2] = sky_r, sky_g, sky_b
    # Subtle warm dawn glow behind distant peaks
    sun = np.exp(-(((t_x - 0.68) / 0.18) ** 2 + ((t_y - 0.30) / 0.20) ** 2))
    canvas[..., 0] += 14.0 * sun
    canvas[..., 1] += 10.0 * sun
    canvas[..., 2] += 2.0 * sun
    # Gentle Li River lower zone (y > 0.68)
    water_mask = np.clip((t_y - 0.68) / 0.04, 0.0, 1.0)
    canvas[..., 0] = canvas[..., 0] * (1.0 - 0.16 * water_mask) + 178.0 * 0.16 * water_mask
    canvas[..., 1] = canvas[..., 1] * (1.0 - 0.16 * water_mask) + 206.0 * 0.16 * water_mask
    canvas[..., 2] = canvas[..., 2] * (1.0 - 0.16 * water_mask) + 210.0 * 0.16 * water_mask

    # Karst mountain ridges (3 layered ink-wash depths with misty bases)
    def paint_karst_layer(peaks, base_y, color_rgb, mist_strength):
        ridge = np.full(liw, base_y, dtype=float)
        for px, height, width in peaks:
            ridge = np.minimum(ridge, base_y - height * np.exp(-((t_x - px) / width) ** 2))
        in_peak = (t_y >= ridge[None, :]) & (t_y <= base_y)
        depth = np.clip((t_y - ridge[None, :]) / np.maximum(0.06, base_y - ridge[None, :]), 0.0, 1.0)
        alpha = np.where(in_peak, 1.0 - mist_strength * (depth ** 1.6), 0.0)
        for ch in range(3):
            canvas[..., ch] = canvas[..., ch] * (1.0 - alpha) + color_rgb[ch] * alpha

    paint_karst_layer(
        [(0.12, 0.24, 0.055), (0.24, 0.31, 0.06), (0.38, 0.22, 0.07), (0.54, 0.35, 0.065), (0.72, 0.28, 0.075), (0.88, 0.33, 0.06)],
        0.69, (158, 180, 184), 0.62,
    )
    paint_karst_layer(
        [(0.06, 0.20, 0.045), (0.31, 0.26, 0.05), (0.61, 0.29, 0.052), (0.80, 0.24, 0.058), (0.94, 0.27, 0.048)],
        0.70, (112, 144, 148), 0.45,
    )
    # Foreground Elephant Trunk Hill silhouette + water reflection on right-center
    paint_karst_layer(
        [(0.74, 0.24, 0.068), (0.83, 0.18, 0.036)],
        0.71, (68, 98, 102), 0.18,
    )
    # Soft reflections in Li River
    refl = np.exp(-(((t_x - 0.76) / 0.11) ** 2)) * np.clip((t_y - 0.71) / 0.03, 0.0, 1.0) * np.exp(-((t_y - 0.71) / 0.14))
    for ch, col in enumerate((98, 128, 132)):
        canvas[..., ch] = canvas[..., ch] * (1.0 - 0.42 * refl) + col * (0.42 * refl)

    # Subtle paper texture grain
    rng = np.random.default_rng(72601)
    canvas += rng.normal(0, 1.8, (lih, liw, 1))
    sheet.paste(_clamp_img(canvas), (lix, liy))
    draw = ImageDraw.Draw(sheet)

    # Water-Moon Cave arch under Elephant Trunk Hill
    arch_cx, arch_cy = lix + int(liw * 0.795), liy + int(lih * 0.705)
    draw.pieslice((arch_cx - 22, arch_cy - 32, arch_cx + 22, arch_cy + 16), 180, 360, fill=(214, 226, 224))
    # Sun & Moon Twin Pagodas slender silhouettes on mid-right shoreline
    for px_f, ph_px, pcol in ((0.525, 48, (186, 152, 86)), (0.555, 38, (148, 162, 170))):
        px = lix + int(liw * px_f)
        py_base = liy + int(lih * 0.695)
        for tier in range(5):
            ty0 = py_base - int(ph_px * (tier + 1) / 5.0)
            ty1 = py_base - int(ph_px * tier / 5.0)
            tw_t = max(4, 13 - tier * 2)
            draw.rectangle((px - tw_t // 2, ty0, px + tw_t // 2, ty1), fill=pcol)
            draw.line((px - tw_t, ty0 + 2, px + tw_t, ty0 + 2), fill=pcol, width=2)
    # Single bamboo raft silhouette on quiet river
    raft_x, raft_y = lix + int(liw * 0.44), liy + int(lih * 0.80)
    draw.line((raft_x - 24, raft_y, raft_x + 28, raft_y), fill=(58, 76, 78), width=3)
    draw.line((raft_x + 28, raft_y, raft_x + 34, raft_y - 5), fill=(58, 76, 78), width=3)
    draw.line((raft_x - 8, raft_y - 1, raft_x - 8, raft_y - 16), fill=(58, 76, 78), width=3)
    draw.line((raft_x - 8, raft_y - 12, raft_x + 8, raft_y + 2), fill=(72, 92, 94), width=2)
    # Gentle water ripple strokes
    for ry_off, rx0_f, rx1_f in ((0.76, 0.14, 0.34), (0.83, 0.56, 0.84), (0.89, 0.22, 0.48)):
        wy = liy + int(lih * ry_off)
        draw.line((lix + int(liw * rx0_f), wy, lix + int(liw * rx1_f), wy), fill=(214, 228, 230), width=2)

    # Editorial left-aligned Guilin typography + vermilion seal
    draw.text((lix + 44, liy + 52), '桂林山水甲天下', font=_font(54, bold=True, sans=False), fill=(36, 54, 58))
    # Red square seal stamp
    seal_x, seal_y = lix + 44 + 392, liy + 62
    draw.rounded_rectangle((seal_x, seal_y, seal_x + 42, seal_y + 42), radius=4, fill=C_RED)
    _draw_centered(draw, (seal_x, seal_y, 42, 42), '桂林', _font(17, bold=True, sans=False), C_WHITE)
    draw.line((lix + 46, liy + 126, lix + 310, liy + 126), fill=(94, 122, 126), width=2)
    draw.text((lix + 46, liy + 142), '绿色公交 · 文明出行 · 畅游两江四湖', font=_font(24, bold=True, sans=True), fill=(46, 70, 76))
    draw.text((lix + 46, liy + 180), 'GUILIN PUBLIC TRANSIT  ·  ECO MOBILITY', font=_font(16, bold=True, sans=True), fill=(58, 82, 88))
    draw_bus_emblem(lix + 76, liy + lih - 52, 22)
    draw.text((lix + 114, liy + lih - 64), '桂林公交集团 · 文明城市公益宣传', font=_font(17, bold=True, sans=True), fill=(52, 74, 80))

    # ------------------------------------------------------------------
    # 5. 'lb_map' (912 x 512 at 2x): Right Shelter Lightbox (Shizijie Area Transit Map)
    # ------------------------------------------------------------------
    mx, my, mw, mh = rect2x('lb_map')
    mix, miy, miw, mih = draw_frit_border(mx, my, mw, mh, bw=12, inner_bg=(242, 241, 236))

    # Map title bar
    mhdr_h = 54
    draw.rectangle((mix, miy, mix + miw - 1, miy + mhdr_h), fill=C_BLUE)
    draw.text((mix + 18, miy + 10), '十字街周边公交与步行导览图', font=_font(28, bold=True, sans=True), fill=C_WHITE)
    draw.text((mix + 418, miy + 18), 'SHIZIJIE TRANSIT & WALKING MAP', font=_font(17, bold=True, sans=True), fill=(204, 226, 246))

    # Map canvas on left (68% width) + Walking guide card on right (32% width)
    map_w = int(miw * 0.67)
    map_y0 = miy + mhdr_h + 6
    map_h = mih - mhdr_h - 10
    draw.rectangle((mix, map_y0, mix + map_w, map_y0 + map_h), fill=(244, 242, 236), outline=(196, 202, 208), width=2)

    # Parks & civic green zones
    draw.rounded_rectangle((mix + 224, map_y0 + 26, mix + 372, map_y0 + 126), radius=10, fill=(208, 228, 198))  # Jingjiang Palace / Dongxi Alley
    draw.rounded_rectangle((mix + 216, map_y0 + 182, mix + 318, map_y0 + 286), radius=8, fill=(214, 230, 206))  # Central Square
    draw.rounded_rectangle((mix + 494, map_y0 + 68, mix + 586, map_y0 + 252), radius=12, fill=(198, 222, 188))  # Qixing Park
    draw.rounded_rectangle((mix + 340, map_y0 + 332, mix + 448, map_y0 + 402), radius=10, fill=(202, 226, 192))  # Elephant Trunk Park

    # Li River (east) & Shanhu / Ronghu Lakes (south)
    river_poly = [
        (mix + 448, map_y0 + 2), (mix + 494, map_y0 + 2),
        (mix + 478, map_y0 + 170), (mix + 492, map_y0 + 310),
        (mix + 472, map_y0 + map_h - 2), (mix + 422, map_y0 + map_h - 2),
        (mix + 442, map_y0 + 305), (mix + 430, map_y0 + 170),
    ]
    draw.polygon(river_poly, fill=(176, 212, 226))
    # Ronghu (west) & Shanhu (east) lakes crossing Zhongshan Rd at Yangqiao
    draw.rounded_rectangle((mix + 32, map_y0 + 298, mix + 162, map_y0 + 362), radius=24, fill=(176, 212, 226))
    draw.rounded_rectangle((mix + 206, map_y0 + 300, mix + 382, map_y0 + 364), radius=24, fill=(176, 212, 226))
    # Twin pagodas dots in Shanhu
    draw.ellipse((mix + 292, map_y0 + 324, mix + 306, map_y0 + 338), fill=(212, 166, 68), outline=C_WHITE, width=2)
    draw.ellipse((mix + 312, map_y0 + 328, mix + 324, map_y0 + 340), fill=(166, 184, 196), outline=C_WHITE, width=2)

    # Major roads (amber arterial corridors + crisp grey edge strokes)
    # Zhongshan N/M/S Rd (vertical at x = mix + 186)
    zx = mix + 186
    draw.rectangle((zx - 13, map_y0 + 2, zx + 13, map_y0 + map_h - 2), fill=(244, 222, 170), outline=(186, 168, 128), width=2)
    # Jiefang W/E Rd & Jiefang Bridge (horizontal at y = map_y0 + 156)
    jy = map_y0 + 156
    draw.rectangle((mix + 2, jy - 12, mix + map_w - 2, jy + 12), fill=(244, 222, 170), outline=(186, 168, 128), width=2)
    # Zhengyang Pedestrian St (vertical east of Central Square)
    draw.rectangle((mix + 336, map_y0 + 168, mix + 350, map_y0 + 298), fill=(238, 226, 212), outline=(196, 182, 168), width=1)
    # Wenming / Binjiang Rd
    draw.rectangle((mix + 386, map_y0 + 168, mix + 398, map_y0 + map_h - 2), fill=(232, 228, 218))

    # Weixiaotang Plaza landmark block
    draw.rounded_rectangle((mix + 104, map_y0 + 178, mix + 166, map_y0 + 244), radius=6, fill=(224, 220, 212), outline=(140, 146, 154), width=2)

    # Map labels (high-contrast crisp road & POI labels)
    f_mp = _font(17, bold=True, sans=True)
    f_sm = _font(15, bold=True, sans=True)
    draw.text((mix + 236, map_y0 + 62), '东西巷 / 靖江王城', font=f_mp, fill=(44, 74, 40))
    draw.text((mix + 228, map_y0 + 224), '中心广场', font=f_mp, fill=(40, 72, 40))
    draw.text((mix + 108, map_y0 + 196), '微笑堂', font=f_sm, fill=C_INK)
    draw.text((mix + 500, map_y0 + 146), '七星公园', font=f_mp, fill=(42, 74, 40))
    draw.text((mix + 348, map_y0 + 358), '象山公园', font=f_sm, fill=(42, 74, 40))
    draw.text((mix + 436, map_y0 + 80), '漓江', font=f_mp, fill=(24, 78, 108))
    draw.text((mix + 216, map_y0 + 320), '杉湖·双塔', font=f_sm, fill=(24, 78, 108))
    draw.text((mix + 62, map_y0 + 320), '榕湖', font=f_sm, fill=(24, 78, 108))
    draw.text((mix + 22, jy - 9), '解放西路', font=f_sm, fill=(78, 56, 22))
    draw.text((mix + 260, jy - 9), '解放东路', font=f_sm, fill=(78, 56, 22))
    draw.text((mix + 422, jy - 9), '解放桥', font=f_sm, fill=C_BLUE)
    draw.text((zx + 18, map_y0 + 42), '中山北路', font=f_sm, fill=(78, 56, 22))
    draw.text((zx + 18, map_y0 + 258), '中山中路', font=f_sm, fill=(78, 56, 22))
    draw.text((zx - 16, map_y0 + 322), '阳桥', font=f_sm, fill=C_BLUE)
    # Compass N badge
    draw.ellipse((mix + 18, map_y0 + 16, mix + 52, map_y0 + 50), fill=C_WHITE, outline=C_BLUE, width=2)
    _draw_centered(draw, (mix + 18, map_y0 + 16, 34, 34), 'N', _font(18, bold=True, sans=True), C_BLUE)

    # "You Are Here" red-white bullseye pin with clean callout badge positioned clearly to the left
    px_here, py_here = zx - 14, map_y0 + 234
    bx0, by0, bx1, by1 = mix + 12, map_y0 + 244, mix + 142, map_y0 + 280
    draw.line((bx1, (by0 + by1) // 2, px_here - 10, py_here), fill=C_RED, width=3)
    draw.rounded_rectangle((bx0, by0, bx1, by1), radius=6, fill=C_RED)
    _draw_centered(draw, (bx0 + 2, by0, bx1 - bx0 - 4, by1 - by0), '您在此处·十字街', _font(15, bold=True, sans=True), C_WHITE)
    draw.ellipse((px_here - 12, py_here - 12, px_here + 12, py_here + 12), fill=C_RED, outline=C_WHITE, width=3)
    draw.ellipse((px_here - 4, py_here - 4, px_here + 4, py_here + 4), fill=C_WHITE)

    # Right walking & transfer guide sidebar
    sb_x = mix + map_w + 10
    sb_w = miw - map_w - 10
    draw.rectangle((sb_x, map_y0, sb_x + sb_w - 1, map_y0 + map_h), fill=C_WHITE, outline=(196, 202, 208), width=2)
    draw.rectangle((sb_x, map_y0, sb_x + sb_w - 1, map_y0 + 38), fill=C_HDR_BG)
    draw.text((sb_x + 12, map_y0 + 8), '周边步行导览', font=_font(19, bold=True, sans=True), fill=C_BLUE)
    pois = [
        ('微笑堂商厦', '约 40m · 步行1分'),
        ('中心广场', '约 120m · 步行2分'),
        ('正阳步行街', '约 180m · 步行3分'),
        ('东西巷历史街区', '约 280m · 步行4分'),
        ('阳桥 / 两江四湖', '约 380m · 步行5分'),
        ('象山公园北门', '约 750m · 步行10分'),
    ]
    for idx, (pname, pdist) in enumerate(pois):
        py_row = map_y0 + 48 + idx * 44
        draw.ellipse((sb_x + 12, py_row + 8, sb_x + 22, py_row + 18), fill=C_BLUE)
        draw.text((sb_x + 28, py_row + 2), pname, font=_font(16, bold=True, sans=True), fill=C_INK)
        draw.text((sb_x + 28, py_row + 22), pdist, font=_font(13, bold=False, sans=True), fill=C_MUTED)
        if idx < len(pois) - 1:
            draw.line((sb_x + 12, py_row + 41, sb_x + sb_w - 12, py_row + 41), fill=(228, 232, 236), width=1)
    # Transfer summary box at bottom of sidebar
    tr_y = map_y0 + map_h - 86
    draw.rounded_rectangle((sb_x + 10, tr_y, sb_x + sb_w - 10, map_y0 + map_h - 10), radius=8, fill=(236, 242, 248), outline=C_HDR_LN, width=1)
    draw.text((sb_x + 18, tr_y + 8), '本站及邻近换乘线路', font=_font(15, bold=True, sans=True), fill=C_BLUE)
    draw.text((sb_x + 18, tr_y + 32), '本站：2·10·11·91·100路', font=_font(15, bold=True, sans=True), fill=C_RED)
    draw.text((sb_x + 18, tr_y + 54), '解放路侧：1·3·24路', font=_font(14, bold=True, sans=True), fill=C_INK)

    # ------------------------------------------------------------------
    # 6. 'fascia_szj' (1920 x 128 at 2x): Shelter Front Eave Fascia Band
    # ------------------------------------------------------------------
    fx, fy, fw, fh = rect2x('fascia_szj')
    draw.rectangle((fx, fy, fx + fw - 1, fy + fh - 1), fill=C_BLUE)
    draw.line((fx, fy + 4, fx + fw - 1, fy + 4), fill=(184, 206, 228), width=3)
    draw.line((fx, fy + fh - 5, fx + fw - 1, fy + fh - 5), fill=(184, 206, 228), width=3)
    # Left Guilin Bus emblem + title
    draw_bus_emblem(fx + 76, fy + fh // 2, 36, dark_bg=True)
    draw.text((fx + 128, fy + 24), '桂林公交', font=_font(38, bold=True, sans=True), fill=C_WHITE)
    draw.text((fx + 130, fy + 74), 'GUILIN BUS', font=_font(22, bold=True, sans=True), fill=(198, 222, 246))
    draw.line((fx + 320, fy + 22, fx + 320, fy + fh - 22), fill=(116, 162, 208), width=3)
    # Center prominent station name
    _draw_centered(draw, (fx + 340, fy + 10, 900, 68), '十字街(中心广场)', _font(58, bold=True, sans=True), C_WHITE, stroke_w=1)
    _draw_centered(draw, (fx + 340, fy + 78, 900, 36), 'SHIZIJIE (CENTRAL SQUARE)', _font(26, bold=True, sans=True), (206, 228, 248))
    draw.line((fx + 1260, fy + 22, fx + 1260, fy + fh - 22), fill=(116, 162, 208), width=3)
    # Right route pills (with 11路 in Guilin crimson + warm gold)
    pills = [('2路', False), ('10路', False), ('11路', True), ('91路', False), ('100路', False)]
    px_cur = fx + 1292
    for ptxt, is_sen in pills:
        pw = 112 if len(ptxt) >= 4 else 98
        pbg = C_SENIOR if is_sen else (238, 245, 252)
        pfg = C_GOLD if is_sen else C_BLUE
        draw.rounded_rectangle((px_cur, fy + 28, px_cur + pw, fy + fh - 28), radius=12, fill=pbg, outline=C_GOLD if is_sen else None, width=2 if is_sen else 0)
        _draw_centered(draw, (px_cur, fy + 28, pw, fh - 56), ptxt, _font(32, bold=True, sans=True), pfg)
        px_cur += pw + 18

    # ------------------------------------------------------------------
    # 7. 'totem_yq' (560 x 512 at 2x): Yangqiao authentic card (highlights 阳桥, next 西城路口)
    # ------------------------------------------------------------------
    yx, yy0, yw, yh = rect2x('totem_yq')
    yix, yiy, yiw, yih = draw_frit_border(yx, yy0, yw, yh, bw=12, inner_bg=C_PAPER)
    draw.rectangle((yix, yiy, yix + yiw - 1, yiy + 110), fill=C_HDR_BG, outline=C_HDR_LN, width=2)
    draw_bus_emblem(yix + 48, yiy + 44, 24)
    _draw_centered(draw, (yix + 88, yiy + 12, yiw - 96, 54), '阳 桥', _font(42, bold=True, sans=True), C_RED, stroke_w=1)
    _draw_centered(draw, (yix + 88, yiy + 68, yiw - 96, 28), 'YANGQIAO  ·  服务热线 3860887', _font(18, bold=True, sans=True), C_RED_EN)
    yq_routes = [
        dict(SZJ_ROUTES[1], next='西城路口'),
        dict(SZJ_ROUTES[2], next='西城路口'),
    ]
    for idx, rt in enumerate(yq_routes):
        draw_route_card(yix, yiy + 120 + idx * 176, yiw, 168, rt, compact=True, current_stop='阳桥')

    # Subtle global outdoor desaturation pass (0.86x) so scenic art, map, & signage blend naturally into Guilin daylight
    out = sheet.resize((BUS_SIGN_ATLAS, BUS_SIGN_ATLAS), Image.Resampling.LANCZOS)
    return ImageEnhance.Color(out).enhance(0.86)


def build_shop_signs_sheet():
    """Render dedicated independent signage texture for '漓尚服饰' (IDOK-126: zero mall names/trademarks)."""
    w, h = 1024, 128
    sheet = Image.new('RGB', (w, h), (26, 30, 36))
    draw = ImageDraw.Draw(sheet)
    # Subtle brushed anodized slate texture + champagne-gold architectural frame
    for vx in range(0, w, 16):
        tone = 29 if (vx // 16) % 2 == 0 else 25
        draw.line((vx, 6, vx, h - 7), fill=(tone, tone + 4, tone + 10), width=1)
    draw.rectangle((4, 4, w - 5, h - 5), outline=(214, 184, 118), width=3)
    draw.rectangle((11, 11, w - 12, h - 12), outline=(142, 118, 72), width=1)
    # Strictly prints ONLY '漓尚服饰' in true 1:1 unstretched proportions (1024x128 matches ~9.2x1.0 m sign)
    _draw_centered(
        draw, (40, 10, w - 80, h - 20), '漓   尚   服   饰',
        _font(86, bold=True), (246, 234, 198), stroke_w=2, stroke_fill=(132, 102, 54),
    )
    return sheet


def build_surfaces_sheet():
    rng = np.random.default_rng(20261901)
    sheet = Image.new('RGB', (1024, 1024))
    for idx, (key, hex_col) in enumerate(SWATCHES.items()):
        base = _rgb(hex_col)
        panel = Image.new('RGB', (256, 256), base)
        draw = ImageDraw.Draw(panel)
        if key == 'alum':
            for y in range(0, 256, 32):
                draw.line((0, y, 255, y), fill=(168, 174, 180), width=2)
            for x in range(0, 256, 64):
                draw.line((x, 0, x, 255), fill=(172, 178, 184), width=2)
                for y in range(16, 256, 32):
                    draw.rectangle((x + 4, y - 10, x + 60, y + 10), outline=(210, 215, 220), width=1)
        elif key in ('white', 'beige', 'terra'):
            step = 16 if key == 'white' else 24
            joint = tuple(max(0, c - 18) for c in base)
            for y in range(0, 256, step):
                draw.line((0, y, 255, y), fill=joint, width=1)
                for x in range((y // step % 2) * 24, 256, 48):
                    shade = int(rng.integers(-6, 7))
                    col = tuple(np.clip(c + shade, 0, 255) for c in base)
                    draw.rectangle((x + 1, y + 1, x + 46, y + step - 1), fill=col)
        elif key == 'dark':
            for y in range(0, 256, 32):
                draw.line((0, y, 255, y), fill=(52, 56, 60), width=2)
                for x in range(0, 256, 64):
                    shade = int(rng.integers(-8, 9))
                    col = tuple(np.clip(c + shade, 0, 255) for c in base)
                    draw.rectangle((x + 2, y + 2, x + 62, y + 30), fill=col)
        elif key in ('red_pave', 'yellow_pave'):
            for _ in range(380):
                px, py = int(rng.integers(0, 254)), int(rng.integers(0, 254))
                shade = int(rng.integers(-14, 15))
                draw.rectangle((px, py, px + 2, py + 2), fill=tuple(np.clip(c + shade, 0, 255) for c in base))
            if key == 'yellow_pave':
                for y in range(12, 256, 24):
                    for x in range(12, 256, 24):
                        draw.ellipse((x - 4, y - 4, x + 4, y + 4), fill=(224, 182, 84))
        elif key == 'wood':
            for x in range(0, 256, 16):
                shade = int(rng.integers(-10, 10))
                col = tuple(np.clip(c + shade, 0, 255) for c in base)
                draw.rectangle((x, 0, x + 14, 255), fill=col)
                draw.line((x + 15, 0, x + 15, 255), fill=(72, 44, 34), width=2)
        elif key == 'blue':
            draw.rectangle((10, 10, 245, 245), outline=(238, 242, 246), width=5)
            draw.line((10, 172, 245, 172), fill=(238, 242, 246), width=3)
        elif key == 'screen':
            for y in range(16, 240, 4):
                draw.line((16, y, 240, y), fill=(15, 20, 27), width=1)
            draw.rectangle((8, 8, 247, 247), outline=(28, 32, 38), width=8)
        elif key in ('leaf', 'hedge'):
            for _ in range(260):
                cx, cy = int(rng.integers(0, 256)), int(rng.integers(0, 256))
                rad = int(rng.integers(6, 18))
                shade = int(rng.integers(-18, 20))
                col = tuple(np.clip(c + shade, 0, 255) for c in base)
                draw.ellipse((cx - rad, cy - rad, cx + rad, cy + rad), fill=col)
        elif key == 'roof':
            for x in range(0, 256, 12):
                draw.line((x, 0, x, 255), fill=(72, 79, 83), width=2)
                draw.line((x + 2, 0, x + 2, 255), fill=(108, 116, 120), width=1)
        elif key == 'karst':
            for x in range(0, 256, 6):
                streak = int(rng.integers(-28, 12))
                col = tuple(np.clip(c + streak, 0, 255) for c in base)
                draw.line((x, 0, x + int(rng.integers(-4, 5)), 255), fill=col, width=4)
        arr = np.asarray(panel, dtype=float) + rng.normal(0, 2.5, (256, 256, 1))
        sheet.paste(_clamp_img(arr), ((idx % 4) * 256, (idx // 4) * 256))
    return sheet.resize((512, 512), Image.Resampling.LANCZOS)


def build_curtain_glass():
    rng = np.random.default_rng(20261902)
    arr = np.zeros((512, 512, 3), dtype=float)
    y_grid, x_grid = np.mgrid[0:512, 0:512]
    t = (y_grid % 128) / 128.0
    sheen = 0.5 + 0.5 * np.sin((x_grid * 0.7 + y_grid * 0.45) * 2 * math.pi / 256.0)
    arr[..., 0] = 58 + 28 * (1 - t) + 14 * sheen
    arr[..., 1] = 98 + 32 * (1 - t) + 16 * sheen
    arr[..., 2] = 118 + 34 * (1 - t) + 16 * sheen
    spandrel = (y_grid % 128) < 22
    arr[spandrel] = [40, 63, 77]
    arr += rng.normal(0, 1.8, (512, 512, 1))
    img = _clamp_img(arr)
    draw = ImageDraw.Draw(img)
    for x in range(0, 512, 64):
        draw.line((x, 0, x, 511), fill=(176, 184, 190), width=3)
        draw.line((x + 2, 0, x + 2, 511), fill=(118, 128, 136), width=1)
    for y in range(0, 512, 128):
        draw.rectangle((0, y, 511, y + 4), fill=(186, 192, 198))
        draw.line((0, y + 22, 511, y + 22), fill=(154, 164, 170), width=2)
    return img


def build_plaza_pave():
    rng = np.random.default_rng(20261903)
    img = Image.new('RGB', (512, 512), (168, 168, 162))
    draw = ImageDraw.Draw(img)
    h = 32
    w = 64
    for row in range(512 // h):
        y0 = row * h
        offset = (row % 2) * (w // 2)
        for col in range(-1, 512 // w + 1):
            x0 = col * w + offset
            tone = 178 if (row + col) % 3 else 160
            jitter = int(rng.integers(-8, 9))
            rgb = (tone + jitter + 2, tone + jitter + 1, tone + jitter - 2)
            draw.rectangle((x0 + 2, y0 + 2, x0 + w - 1, y0 + h - 1), fill=rgb)
            draw.line((x0, y0, x0 + w, y0), fill=(132, 134, 132), width=2)
            draw.line((x0, y0, x0, y0 + h), fill=(132, 134, 132), width=2)
    arr = np.asarray(img, dtype=float) + rng.normal(0, 3.2, (512, 512, 1))
    return _clamp_img(arr)


def facade_finishes(textures):
    """Embedded finishes for this facade only, not the shared Group B atlases."""
    yy, xx = np.mgrid[:256, :256]
    reflection = 0.5 + 0.5 * np.cos(2 * np.pi * (xx + yy) / 256)
    sky = np.array([121, 185, 222]) + reflection[..., None] * [43, 35, 22]
    sky[(xx % 64 < 3) | (yy % 64 < 3)] = [60, 94, 111]
    sky[(xx % 64 == 3) | (yy % 64 == 3)] = [209, 226, 232]
    textures['glass'] = _clamp_img(sky)
    panels = Image.new('RGB', (128, 128), '#dae0e3')
    drawing = ImageDraw.Draw(panels)
    drawing.rectangle((0, 0, 127, 127), outline='#949fa6', width=2)
    textures['silver'] = panels
    atlas = textures['signs'].copy()
    drawing = ImageDraw.Draw(atlas)
    left, top, width, height = SIGN_RECTS['niko_crown']
    drawing.rectangle((left, top, left+width-1, top+height-1), fill='#f5f5ef')
    for row in range(top+6, top+height, 12):
        drawing.line((left, row, left+width-1, row), fill='#abb2b4', width=2)
    _draw_centered(drawing, (left, top, width, height), '微 笑 堂 商 厦',
                   _font(106, bold=True), (31, 45, 50))
    left, top, width, height = SIGN_RECTS['led_screen']
    yy, xx = np.mgrid[:height, :width]
    ribbon = np.cos(2*np.pi*(xx/width + .5*(yy/height)**2))**8
    pixels = np.array([207, 22, 42]) + ribbon[..., None]*[45, 104, 38]
    pixels[yy % 4 == 0] *= .88
    screen = _clamp_img(pixels)
    ImageDraw.Draw(screen).rectangle((0, 0, width-1, height-1), outline='#191d22', width=11)
    atlas.paste(screen, (left, top))
    textures['signs'] = atlas


def ensure_b_textures():
    tex_dir = Path(__file__).resolve().parents[2] / 'public/textures/landmarks/B'
    tex_dir.mkdir(parents=True, exist_ok=True)
    textures = {
        'surfaces': build_surfaces_sheet(),
        'glass': build_curtain_glass(),
        'pave': build_plaza_pave(),
        'signs': build_signs_sheet(),
        'shop_signs': build_shop_signs_sheet(),
        'bus_signs': build_bus_signs_sheet(),
    }
    filenames = {
        'surfaces': 'surfaces.png',
        'glass': 'curtain_glass.png',
        'pave': 'plaza_pave.png',
        'signs': 'signs.png',
        'shop_signs': 'nikoniko_shop_signs.png',
        'bus_signs': 'bus_signs.png',
    }
    for key, img in textures.items():
        img.save(tex_dir / filenames[key], optimize=True)
    return textures


class Builder:
    """Low-draw-call geometry accumulator (<= 7 meshes per LOD)."""

    TILED_SCALES = {
        'glass': (5.2, 15.0),
        'pave': (4.8, 4.8),
    }

    def __init__(self, detail=True):
        self.detail = detail
        self.follow_grade = False
        self.visible = []
        self.named_parts = {}
        self.named_solids = {}
        self.uv = []
        self.tiled = {k: [] for k in self.TILED_SCALES}
        self.sign_tris = []
        self.sign_uv = []
        self.bus_lightbox_tris = []
        self.bus_lightbox_uv = []
        self.screen_tris = []
        self.screen_uv = []
        self.shop_sign_tris = []
        self.shop_sign_uv = []
        self.shop_glass_tris = []
        self.shop_glass_uv = []
        self.water_tris = {'water': [], 'water_jet': []}
        self.water_uv = {'water': [], 'water_jet': []}
        self.shop_lit_tris = []
        self.shop_lit_uv = []
        self.lit_tris = []
        self.lit_uv = []
        self.solid = []
        self.pose = (0.0, 0.0, 0.0, 0.0)

    def _transform(self, verts):
        out = np.asarray(verts, dtype=float).copy()
        dx, dy, dz, angle = self.pose
        if angle:
            c, s = math.cos(angle), math.sin(angle)
            x, z = out[..., 0].copy(), out[..., 2].copy()
            out[..., 0] = x * c + z * s + dx
            out[..., 2] = -x * s + z * c + dz
        else:
            out[..., 0] += dx
            out[..., 2] += dz
        out[..., 1] += dy
        if self.follow_grade:
            unique, indices = np.unique(out[...,[0,2]].reshape(-1,2),axis=0,return_inverse=True)
            offsets = np.array([self.surface.ground(x,z) for x,z in unique])
            out[...,1] += offsets[indices].reshape(out.shape[:-1])
        return out

    def sign_quad(self, x, y0, z, w, h, sign_key, double_sided=False):
        """Place a UV-mapped CJK/Latin sign or dark glossy LED quad facing local +Z."""
        rx, ry, rw, rh = SIGN_RECTS[sign_key]
        u0 = (rx + 1.5) / SIGN_ATLAS
        u1 = (rx + rw - 1.5) / SIGN_ATLAS
        # glTF samples V from bottom of image: top of rect has larger V, bottom has smaller V.
        v_top = 1.0 - (ry + 1.5) / SIGN_ATLAS
        v_bot = 1.0 - (ry + rh - 1.5) / SIGN_ATLAS

        hw = w / 2.0
        quad = self._transform([
            (x - hw, y0, z),
            (x + hw, y0, z),
            (x + hw, y0 + h, z),
            (x - hw, y0 + h, z),
        ])
        uvs = np.array([
            (u0, v_bot),
            (u1, v_bot),
            (u1, v_top),
            (u0, v_top),
        ], dtype=float)
        idx = [[0, 1, 2], [0, 2, 3]]
        self.sign_tris.append(quad[idx])
        self.sign_uv.append(uvs[idx])

        if double_sided:
            # Viewed from -Z (looking +Z): viewer's left is +X, viewer's right is -X.
            back = self._transform([
                (x + hw, y0, z - 0.04),
                (x - hw, y0, z - 0.04),
                (x - hw, y0 + h, z - 0.04),
                (x + hw, y0 + h, z - 0.04),
            ])
            self.sign_tris.append(back[idx])
            self.sign_uv.append(uvs[idx])

    def bus_sign_quad(self, x, y0, z, w, h, rect_key, facing='+z', double_sided=False, back_key=None, back_offset=0.15):
        """Place a 1:1 UV-mapped Guilin bus-sign / shelter lightbox quad (B_bus_lightbox_lit).

        Supports facing in ('+z', '-z', '+x', '-x') with outward-facing CCW winding and
        unmirrored left-to-right reading order from the viewer's perspective.
        """
        def _rect_uvs(key):
            rx, ry, rw, rh = BUS_SIGN_RECTS[key]
            inset = 0.25 if min(rw, rh) <= 80 else 1.0
            u0 = (rx + inset) / BUS_SIGN_ATLAS
            u1 = (rx + rw - inset) / BUS_SIGN_ATLAS
            v_top = 1.0 - (ry + inset) / BUS_SIGN_ATLAS
            v_bot = 1.0 - (ry + rh - inset) / BUS_SIGN_ATLAS
            return np.array([(u0, v_bot), (u1, v_bot), (u1, v_top), (u0, v_top)], dtype=float)

        def _emit(cx, cy0, cz, face_dir, key):
            hw = w / 2.0
            if face_dir == '+z':
                pts = [(cx - hw, cy0, cz), (cx + hw, cy0, cz), (cx + hw, cy0 + h, cz), (cx - hw, cy0 + h, cz)]
            elif face_dir == '-z':
                pts = [(cx + hw, cy0, cz), (cx - hw, cy0, cz), (cx - hw, cy0 + h, cz), (cx + hw, cy0 + h, cz)]
            elif face_dir == '+x':
                pts = [(cx, cy0, cz + hw), (cx, cy0, cz - hw), (cx, cy0 + h, cz - hw), (cx, cy0 + h, cz + hw)]
            elif face_dir == '-x':
                pts = [(cx, cy0, cz - hw), (cx, cy0, cz + hw), (cx, cy0 + h, cz + hw), (cx, cy0 + h, cz - hw)]
            else:
                raise ValueError(f'Unsupported facing: {face_dir}')
            quad = self._transform(pts)
            uvs = _rect_uvs(key)
            idx = [[0, 1, 2], [0, 2, 3]]
            self.bus_lightbox_tris.append(quad[idx])
            self.bus_lightbox_uv.append(uvs[idx])

        _emit(x, y0, z, facing, rect_key)
        if double_sided:
            opp = {'+z': ('-z', 0.0, -back_offset), '-z': ('+z', 0.0, back_offset),
                   '+x': ('-x', -back_offset, 0.0), '-x': ('+x', back_offset, 0.0)}[facing]
            _emit(x + opp[1], y0, z + opp[2], opp[0], back_key or rect_key)

    def part_mesh(self, vertices, faces, part_key, mat_name, color, *, roughness=0.45, metallic=0.35, emissive=None, collide=False):
        """Append solid-colored PBR triangles to a merged named_parts entry (zero VRAM)."""
        verts = np.asarray(vertices, dtype=float)
        idx = np.asarray(faces, dtype=np.int64)
        if len(idx) == 0:
            return
        tris = self._transform(verts[idx])
        if collide:
            self.solid.append(tris)
        if part_key not in self.named_parts:
            pbr = dict(roughnessFactor=roughness, metallicFactor=metallic)
            if emissive is not None:
                pbr['emissiveFactor'] = list(emissive)
            self.named_parts[part_key] = ([tris], mat_name, color, pbr)
        else:
            self.named_parts[part_key][0].append(tris)

    def part_box(self, x, y, z, w, h, d, part_key, mat_name, color, *, roughness=0.45, metallic=0.35, emissive=None, collide=False, footing=False):
        cube = trimesh.creation.box([w, h, d])
        vertices = cube.vertices + [x, y + h / 2.0, z]
        if footing:
            bottom = vertices[:, 1] < y + h / 2.0
            vertices[bottom, 1] = self.feet_at_grade(vertices[bottom]) - 0.04
        self.part_mesh(vertices, cube.faces, part_key, mat_name, color, roughness=roughness, metallic=metallic, emissive=emissive, collide=collide)

    def part_beam(self, start, end, r, part_key, mat_name, color, *, sections=10, roughness=0.38, metallic=0.45, collide=False):
        seg = np.asarray([start, end], dtype=float)
        if np.linalg.norm(seg[1] - seg[0]) < 1e-4:
            return
        cyl = trimesh.creation.cylinder(radius=r, sections=sections, segment=seg)
        self.part_mesh(cyl.vertices, cyl.faces, part_key, mat_name, color, roughness=roughness, metallic=metallic, collide=collide)

    def sign_arc(self, cx, cz, radius, y0, h, center_yaw, span_rad, sign_key, segs=16):
        """Place a curved cylindrical banner facing outward around (cx, cz)."""
        rx, ry, rw, rh = SIGN_RECTS[sign_key]
        u_left = (rx + 2.0) / SIGN_ATLAS
        u_right = (rx + rw - 2.0) / SIGN_ATLAS
        v_top = 1.0 - (ry + 2.0) / SIGN_ATLAS
        v_bot = 1.0 - (ry + rh - 2.0) / SIGN_ATLAS

        for i in range(segs):
            t0 = i / float(segs)
            t1 = (i + 1) / float(segs)
            a0 = center_yaw - span_rad / 2.0 + span_rad * t0
            a1 = center_yaw - span_rad / 2.0 + span_rad * t1
            x0, z0 = cx + math.sin(a0) * radius, cz + math.cos(a0) * radius
            x1, z1 = cx + math.sin(a1) * radius, cz + math.cos(a1) * radius
            quad = self._transform([
                (x0, y0, z0),
                (x1, y0, z1),
                (x1, y0 + h, z1),
                (x0, y0 + h, z0),
            ])
            uu0 = u_left + (u_right - u_left) * t0
            uu1 = u_left + (u_right - u_left) * t1
            uvs = np.array([
                (uu0, v_bot),
                (uu1, v_bot),
                (uu1, v_top),
                (uu0, v_top),
            ], dtype=float)
            idx = [[0, 1, 2], [0, 2, 3]]
            if sign_key == 'led_screen':
                self.screen_tris.append(quad[idx])
                self.screen_uv.append(uvs[idx])
            else:
                self.sign_tris.append(quad[idx])
                self.sign_uv.append(uvs[idx])

    def shop_sign_quad(self, x, y0, z, w, h, double_sided=False):
        """Place the dedicated independent '漓尚服饰' signboard quad facing local +Z."""
        hw = w / 2.0
        quad = self._transform([
            (x - hw, y0, z),
            (x + hw, y0, z),
            (x + hw, y0 + h, z),
            (x - hw, y0 + h, z),
        ])
        uvs = np.array([
            (0.01, 0.02),
            (0.99, 0.02),
            (0.99, 0.98),
            (0.01, 0.98),
        ], dtype=float)
        idx = [[0, 1, 2], [0, 2, 3]]
        self.shop_sign_tris.append(quad[idx])
        self.shop_sign_uv.append(uvs[idx])

        if double_sided:
            back = self._transform([
                (x + hw, y0, z - 0.04),
                (x - hw, y0, z - 0.04),
                (x - hw, y0 + h, z - 0.04),
                (x + hw, y0 + h, z - 0.04),
            ])
            self.shop_sign_tris.append(back[idx])
            self.shop_sign_uv.append(uvs[idx])

    def mesh(self, vertices, faces, mat, collide=False, uv_scale=None):
        verts = np.asarray(vertices, dtype=float)
        idx = np.asarray(faces, dtype=np.int64)
        if len(idx) == 0:
            return
        local = verts[idx]
        tris = self._transform(local)

        if collide:
            self.solid.append(tris)

        cross = np.cross(local[:, 1] - local[:, 0], local[:, 2] - local[:, 0])
        normal_axis = np.abs(cross).argmax(axis=1)
        axes = np.array([[2, 1], [0, 2], [0, 1]])[normal_axis]
        coords = np.take_along_axis(local, axes[:, None, :], axis=2)

        if mat == 'stone':
            mat = 'beige'

        if mat == 'shop_glass':
            cmin = coords.min(axis=1, keepdims=True)
            span = np.maximum(coords.max(axis=1, keepdims=True) - cmin, 1e-6)
            self.shop_glass_tris.append(tris)
            self.shop_glass_uv.append((coords - cmin) / span)
            return

        if mat in self.water_tris:
            cmin = coords.min(axis=1, keepdims=True)
            span = np.maximum(coords.max(axis=1, keepdims=True) - cmin, 1e-6)
            self.water_tris[mat].append(tris)
            self.water_uv[mat].append((coords - cmin) / span)
            return

        if mat in self.tiled:
            scale = uv_scale or self.TILED_SCALES[mat]
            self.tiled[mat].append((tris, coords / scale))
            return

        is_shop_lit = False
        is_lit = False
        swatch_key = mat
        if mat.endswith('_shop_lit'):
            is_shop_lit = True
            swatch_key = mat[:-9]
            if swatch_key not in SWATCHES:
                swatch_key = 'beige'
        elif mat.endswith('_lit'):
            is_lit = True
            swatch_key = mat[:-4]
            if swatch_key not in SWATCHES:
                swatch_key = 'white'

        cmin = coords.min(axis=1, keepdims=True)
        span = np.maximum(coords.max(axis=1, keepdims=True) - cmin, 1e-6)
        norm_uv = (coords - cmin) / span
        cell = list(SWATCHES).index(swatch_key)
        mapped_uv = (norm_uv * 0.90 + 0.05 + [cell % 4, 3 - cell // 4]) / 4.0

        if is_shop_lit:
            self.shop_lit_tris.append(tris)
            self.shop_lit_uv.append(mapped_uv)
        elif is_lit:
            self.lit_tris.append(tris)
            self.lit_uv.append(mapped_uv)
        else:
            self.visible.append(tris)
            self.uv.append(mapped_uv)

    def feet_at_grade(self, vertices):
        """Return local Y of the final surface at each posed XZ coordinate."""
        return np.array([self.surface.ground(x,z)-self.pose[1]
                         for x, _, z in self._transform(vertices)])

    def box(self, x, y, z, w, h, d, mat, collide=False, uv_scale=None, footing=False):
        cube = trimesh.creation.box([w, h, d])
        vertices = cube.vertices + [x, y + h / 2.0, z]
        if footing:
            bottom = vertices[:,1] < y + h/2
            vertices[bottom,1] = self.feet_at_grade(vertices[bottom]) - .04
        self.mesh(vertices, cube.faces, mat, collide, uv_scale)

    def beam(self, start, end, r, mat, sections=8, collide=False):
        seg = np.asarray([start, end], dtype=float)
        if np.linalg.norm(seg[1] - seg[0]) < 1e-4:
            return
        cyl = trimesh.creation.cylinder(radius=r, sections=sections, segment=seg)
        self.mesh(cyl.vertices, cyl.faces, mat, collide)

    def cylinder_y(self, x, y0, h, z, r, mat, sections=16, collide=False, uv_scale=None):
        cyl = trimesh.creation.cylinder(radius=r, height=h, sections=sections)
        verts = cyl.vertices[:, [0, 2, 1]].copy()
        verts[:, 2] *= -1
        verts += [x, y0 + h / 2.0, z]
        self.mesh(verts, cyl.faces, mat, collide, uv_scale)

    def prism(self, poly_xz, y0, h, mat, collide=False, cap_mat=None, uv_scale=None, wall_mask=None, footing=False, paving=False):
        """Extrude a 2D polygon [(x, z), ...] vertically from y0 to y0 + h."""
        pts = np.asarray(poly_xz, dtype=float)
        if np.allclose(pts[0], pts[-1]):
            pts = pts[:-1]
        n = len(pts)
        if n < 3:
            return
        signed_area = 0.5 * np.sum(pts[:, 0] * np.roll(pts[:, 1], -1) - np.roll(pts[:, 0], -1) * pts[:, 1])
        if signed_area < 0:
            pts = pts[::-1]
            if wall_mask is not None:
                wall_mask = list(reversed(wall_mask))
        tris_2d = mapbox_earcut.triangulate_float64(pts, np.array([n], dtype=np.uint32)).reshape(-1, 3)
        top_verts = np.column_stack([pts[:, 0], np.full(n, y0 + h), pts[:, 1]])
        bottom = np.full(n, y0, dtype=float)
        if footing or paving:
            bottom = self.feet_at_grade(top_verts) - .04
        if paving:
            top_verts[:,1] = bottom + .10
        self.mesh(top_verts, tris_2d[:, ::-1], cap_mat or mat, collide, uv_scale)
        for i in range(n):
            if wall_mask is not None and not wall_mask[i]:
                continue
            j = (i + 1) % n
            x0, z0 = pts[i]
            x1, z1 = pts[j]
            quad_v = [
                (x0, bottom[i], z0),
                (x1, bottom[j], z1),
                top_verts[j],
                top_verts[i],
            ]
            self.mesh(quad_v, [[0, 2, 1], [0, 3, 2]], mat, collide, uv_scale)

    def poly_wall_strip(self, chain_xz, y0, h, thickness, mat, collide=False, cap_mat=None, uv_scale=None):
        """Extrude a polyline strip of given thickness from y0 to y0 + h."""
        pts = np.asarray(chain_xz, dtype=float)
        for i in range(len(pts) - 1):
            p0, p1 = pts[i], pts[i + 1]
            dx, dz = p1 - p0
            ln = math.hypot(dx, dz)
            if ln < 1e-3:
                continue
            nx, nz = -dz / ln * (thickness / 2.0), dx / ln * (thickness / 2.0)
            quad = [
                (p0[0] - nx, p0[1] - nz),
                (p1[0] - nx, p1[1] - nz),
                (p1[0] + nx, p1[1] + nz),
                (p0[0] + nx, p0[1] + nz),
            ]
            self.prism(quad, y0, h, mat, collide=collide, cap_mat=cap_mat, uv_scale=uv_scale)

    def cluster_lamp(self, x, y0, z, height=7.2, globes=5, collide=False):
        """Guilin municipal multi-globe decorative streetlamp (玉兰/五头球灯)."""
        self.box(x, y0, z, 0.52, 0.55, 0.52, 'dark', collide=collide)
        self.beam([x, y0 + 0.55, z], [x, y0 + height - 0.12, z], 0.11, 'bronze', sections=6, collide=collide)
        if not self.detail:
            self.box(x, y0 + height - 0.5, z, 0.9, 0.65, 0.9, 'white_lit')
            return
        self.cylinder_y(x, y0 + height - 0.15, 0.46, z, 0.24, 'white_lit', sections=8)
        arms = max(2, globes - 1)
        for i in range(arms):
            ang = i * (2 * math.pi / arms) + 0.4
            gx = x + math.cos(ang) * 0.68
            gz = z + math.sin(ang) * 0.68
            gy = y0 + height - 0.65
            self.beam([x, y0 + height - 1.15, z], [gx, gy, gz], 0.045, 'bronze', sections=5)
            self.cylinder_y(gx, gy, 0.38, gz, 0.20, 'white_lit', sections=8)
        self.box(x + 0.28, y0 + height * 0.46, z, 0.36, 0.95, 0.05, 'red')
        self.box(x - 0.28, y0 + height * 0.46, z, 0.36, 0.95, 0.05, 'red')

    def street_tree(self, x, y0, z, height=8.5, spread=3.4, kind='camphor', lanterns=False, collide=False):
        """Low-poly camphor / banyan or date-palm street tree."""
        if kind == 'palm':
            self.beam([x, y0, z], [x, y0 + height * 0.78, z], 0.24, 'wood', sections=7, collide=collide)
            fronds = 9 if self.detail else 4
            top = y0 + height * 0.78
            for i in range(fronds):
                ang = i * (2 * math.pi / fronds)
                dx, dz = math.cos(ang), math.sin(ang)
                px, pz = -dz * 0.45, dx * 0.45
                verts = [
                    (x, top - 0.04, z),
                    (x + dx * spread * 0.52 + px, top + 0.85, z + dz * spread * 0.52 + pz),
                    (x + dx * spread, top - 0.65, z + dz * spread),
                    (x + dx * spread * 0.52 - px, top + 0.85, z + dz * spread * 0.52 - pz),
                ]
                self.mesh(verts, [[0, 1, 2], [0, 2, 3]], 'hedge' if i % 2 == 0 else 'leaf')
            return

        trunk_h = height * 0.44
        self.beam([x, y0, z], [x, y0 + trunk_h, z], 0.26, 'wood', sections=6, collide=collide)
        if not self.detail:
            self.cylinder_y(x, y0 + trunk_h - 0.4, height * 0.55, z, spread * 0.85, 'leaf', sections=7)
            return
        blobs = [
            (0.0, trunk_h + height * 0.24, 0.0, spread * 0.82, height * 0.36, 'leaf'),
            (-spread * 0.38, trunk_h + height * 0.14, spread * 0.25, spread * 0.62, height * 0.28, 'hedge'),
            (spread * 0.36, trunk_h + height * 0.16, -spread * 0.28, spread * 0.60, height * 0.28, 'leaf'),
            (0.08 * spread, trunk_h + height * 0.38, 0.1 * spread, spread * 0.54, height * 0.24, 'hedge'),
        ]
        for bx, by, bz, br, bh, mat in blobs:
            ico = trimesh.creation.icosphere(subdivisions=1, radius=1.0)
            v = ico.vertices.copy()
            v[:, 0] = v[:, 0] * br + x + bx
            v[:, 1] = v[:, 1] * bh + y0 + by
            v[:, 2] = v[:, 2] * br + z + bz
            self.mesh(v, ico.faces, mat)
        if lanterns:
            for ang in (0.6, 2.5, 4.4):
                lx = x + math.cos(ang) * spread * 0.52
                lz = z + math.sin(ang) * spread * 0.52
                ly = y0 + trunk_h + 0.15
                self.beam([x,y0+trunk_h-.35,z],[lx,ly+.68,lz],.08,'wood',sections=5)
                self.beam([lx,ly+.68,lz],[lx,ly+.31,lz],.035,'bronze',sections=4)
                self.cylinder_y(lx, ly, 0.34, lz, 0.16, 'red_lit', sections=6)


def export_landmark(name, build_fn, *, reuse_atlas=False):
    if reuse_atlas:
        folder = Path(__file__).resolve().parents[2] / 'public/textures/landmarks/B'
        textures = {key: Image.open(folder / filename) for key, filename in (
            ('surfaces', 'surfaces.png'), ('glass', 'curtain_glass.png'),
            ('pave', 'plaza_pave.png'), ('signs', 'signs.png'))}
        bus_path = folder / 'bus_signs.png'
        if bus_path.exists():
            textures['bus_signs'] = Image.open(bus_path)
        else:
            textures['bus_signs'] = build_bus_signs_sheet()
            textures['bus_signs'].save(bus_path, optimize=True)
    else:
        textures = ensure_b_textures()
    if name == 'nikoniko':
        facade_finishes(textures)
    scene = trimesh.Scene()

    mat_surfaces = trimesh.visual.material.PBRMaterial(
        name='B_surfaces',
        baseColorTexture=textures['surfaces'],
        roughnessFactor=0.92,
        metallicFactor=0.04,
        doubleSided=True,
    )
    mat_signs = trimesh.visual.material.PBRMaterial(
        name='B_signs',
        baseColorTexture=textures['signs'],
        roughnessFactor=0.22,
        metallicFactor=0.26,
        doubleSided=True,
    )
    mat_lit = trimesh.visual.material.PBRMaterial(
        name='B_surfaces_lit',
        baseColorTexture=textures['surfaces'],
        emissiveFactor=[0.18, 0.16, 0.12],
        roughnessFactor=0.65,
        metallicFactor=0.05,
        doubleSided=True,
    )
    mat_shop_lit = trimesh.visual.material.PBRMaterial(
        name='nikoniko_shop_lit',
        baseColorTexture=textures['surfaces'],
        emissiveFactor=[0.56, 0.44, 0.28],
        roughnessFactor=0.55,
        metallicFactor=0.04,
        doubleSided=True,
    )
    mat_shop_signs = trimesh.visual.material.PBRMaterial(
        name='nikoniko_shop_signs',
        baseColorTexture=textures.get('shop_signs'),
        roughnessFactor=0.22,
        metallicFactor=0.20,
        doubleSided=True,
    ) if 'shop_signs' in textures else None
    mat_shop_glass = trimesh.visual.material.PBRMaterial(
        name='nikoniko_showcase_glass',
        baseColorFactor=[188, 214, 226, 84],
        emissiveFactor=[0.02, 0.03, 0.04],
        alphaMode='BLEND',
        roughnessFactor=0.10,
        metallicFactor=0.18,
        doubleSided=True,
    )
    # Pool water reads as deep teal over the dark basin; jets are paler aerated
    # streams with a faint self-glow so they stay legible against the paving.
    water_mats = {
        'water': trimesh.visual.material.PBRMaterial(
            name='nikoniko_fountain_water',
            baseColorFactor=[64, 128, 150, 190],
            emissiveFactor=[0.01, 0.03, 0.04],
            alphaMode='BLEND',
            roughnessFactor=0.06,
            metallicFactor=0.15,
            doubleSided=True,
        ),
        'water_jet': trimesh.visual.material.PBRMaterial(
            name='nikoniko_fountain_jet',
            baseColorFactor=[226, 240, 248, 165],
            emissiveFactor=[0.10, 0.12, 0.14],
            alphaMode='BLEND',
            roughnessFactor=0.1,
            metallicFactor=0.0,
            doubleSided=True,
        ),
    }
    tiled_mats = {
        'glass': trimesh.visual.material.PBRMaterial(
            name='B_curtain_glass',
            baseColorTexture=textures['glass'],
            roughnessFactor=0.28,
            metallicFactor=0.35,
            doubleSided=True,
        ),
        'pave': trimesh.visual.material.PBRMaterial(
            name='B_plaza_pave',
            baseColorTexture=textures['pave'],
            roughnessFactor=0.95,
            metallicFactor=0.0,
            doubleSided=True,
        ),
    }

    def pack_tris(tri_list):
        verts = np.concatenate(tri_list, axis=0).reshape(-1, 3)
        faces = np.arange(len(verts), dtype=np.int64).reshape(-1, 3)
        return trimesh.Trimesh(vertices=verts, faces=faces, process=False)

    for lod in (0, 1):
        builder = Builder(detail=(lod == 0))
        if name == 'nikoniko':
            builder.TILED_SCALES = {**builder.TILED_SCALES, 'glass': (6., 6.), 'silver': (1.55, 1.25)}
            builder.tiled['silver'] = []
            tiled_mats['silver'] = trimesh.visual.material.PBRMaterial(
                name='nikoniko_silver_panels', baseColorTexture=textures['silver'],
                roughnessFactor=.62, metallicFactor=.06)
            tiled_mats['glass'].metallicFactor = .06
        build_fn(builder)
        layer = f'lod{lod}'
        scene.graph.update(frame_to=layer)

        for part, spec in builder.named_parts.items():
            if len(spec) == 4:
                triangles, material, color, pbr = spec
            else:
                triangles, material, color = spec
                pbr = dict(roughnessFactor=.92, metallicFactor=0)
            mesh = pack_tris(triangles)
            mesh.visual = trimesh.visual.TextureVisuals(material=trimesh.visual.material.PBRMaterial(
                name=material, baseColorFactor=color, doubleSided=True, **pbr))
            scene.add_geometry(mesh, node_name=f'{layer}_{part}', parent_node_name=layer)

        if builder.visible:
            mesh = pack_tris(builder.visible)
            uv = np.concatenate(builder.uv, axis=0).reshape(-1, 2)
            mesh.visual = trimesh.visual.TextureVisuals(uv=uv, material=mat_surfaces)
            scene.add_geometry(mesh, node_name=f'{layer}_joinery', parent_node_name=layer)

        for key, parts in builder.tiled.items():
            if not parts:
                continue
            mesh = pack_tris([t for t, _ in parts])
            uv = np.concatenate([u for _, u in parts], axis=0).reshape(-1, 2)
            mesh.visual = trimesh.visual.TextureVisuals(uv=uv, material=tiled_mats[key])
            scene.add_geometry(mesh, node_name=f'{layer}_{key}', parent_node_name=layer)

        if builder.sign_tris:
            mesh = pack_tris(builder.sign_tris)
            uv = np.concatenate(builder.sign_uv, axis=0).reshape(-1, 2)
            mesh.visual = trimesh.visual.TextureVisuals(uv=uv, material=mat_signs)
            scene.add_geometry(mesh, node_name=f'{layer}_signs', parent_node_name=layer)

        if builder.bus_lightbox_tris:
            mesh = pack_tris(builder.bus_lightbox_tris)
            uv = np.concatenate(builder.bus_lightbox_uv, axis=0).reshape(-1, 2)
            # Restrained neutral-cool internal backlight tuned for night exposure 1.45 (natural outdoor realism)
            mat_bus_lightbox = trimesh.visual.material.PBRMaterial(
                name='B_bus_lightbox_lit',
                baseColorTexture=textures['bus_signs'],
                emissiveTexture=textures['bus_signs'],
                emissiveFactor=[0.27, 0.29, 0.31],
                roughnessFactor=0.18,
                metallicFactor=0.06,
                doubleSided=True,
            )
            mesh.visual = trimesh.visual.TextureVisuals(uv=uv, material=mat_bus_lightbox)
            scene.add_geometry(mesh, node_name=f'{layer}_bus_lightbox', parent_node_name=layer)

        if builder.screen_tris:
            mesh = pack_tris(builder.screen_tris)
            uv = np.concatenate(builder.screen_uv, axis=0).reshape(-1, 2)
            screen = trimesh.visual.material.PBRMaterial(name='nikoniko_led',
                baseColorTexture=textures['signs'], emissiveTexture=textures['signs'],
                emissiveFactor=[.85, .85, .85], metallicFactor=0, roughnessFactor=.78)
            mesh.visual = trimesh.visual.TextureVisuals(uv=uv, material=screen)
            scene.add_geometry(mesh, node_name=f'{layer}_screen', parent_node_name=layer)

        if builder.shop_sign_tris and mat_shop_signs is not None:
            mesh = pack_tris(builder.shop_sign_tris)
            uv = np.concatenate(builder.shop_sign_uv, axis=0).reshape(-1, 2)
            mesh.visual = trimesh.visual.TextureVisuals(uv=uv, material=mat_shop_signs)
            scene.add_geometry(mesh, node_name=f'{layer}_shop_signs', parent_node_name=layer)

        if builder.shop_glass_tris:
            mesh = pack_tris(builder.shop_glass_tris)
            uv = np.concatenate(builder.shop_glass_uv, axis=0).reshape(-1, 2)
            mesh.visual = trimesh.visual.TextureVisuals(uv=uv, material=mat_shop_glass)
            scene.add_geometry(mesh, node_name=f'{layer}_shop_glass', parent_node_name=layer)

        for kind, water_mat in water_mats.items():
            if not builder.water_tris[kind]:
                continue
            mesh = pack_tris(builder.water_tris[kind])
            uv = np.concatenate(builder.water_uv[kind], axis=0).reshape(-1, 2)
            mesh.visual = trimesh.visual.TextureVisuals(uv=uv, material=water_mat)
            scene.add_geometry(mesh, node_name=f'{layer}_{kind}', parent_node_name=layer)

        if builder.lit_tris:
            mesh = pack_tris(builder.lit_tris)
            uv = np.concatenate(builder.lit_uv, axis=0).reshape(-1, 2)
            mesh.visual = trimesh.visual.TextureVisuals(uv=uv, material=mat_lit)
            scene.add_geometry(mesh, node_name=f'{layer}_lit', parent_node_name=layer)

        if builder.shop_lit_tris:
            mesh = pack_tris(builder.shop_lit_tris)
            uv = np.concatenate(builder.shop_lit_uv, axis=0).reshape(-1, 2)
            mesh.visual = trimesh.visual.TextureVisuals(uv=uv, material=mat_shop_lit)
            scene.add_geometry(mesh, node_name=f'{layer}_shop_lit', parent_node_name=layer)

        if lod == 0 and builder.solid:
            coll = pack_tris(builder.solid)
            scene.add_geometry(coll, node_name='collision_surface')
        if lod == 0:
            for part, triangles in builder.named_solids.items():
                scene.add_geometry(pack_tris(triangles), node_name=f'collision_{part}')

    out_dir = Path(sys.argv[1])
    out_dir.mkdir(parents=True, exist_ok=True)
    scene.export(out_dir / f'{name}.glb')


# Exact OSM way/253743030 polygon vertices relative to centroid (-974.905, -121.586)
FOOTPRINT = [
    (-44.00, -43.57),
    (-55.60, 8.50),
    (-55.18, 13.84),
    (-53.08, 19.08),
    (-48.54, 20.86),
    (-0.96, 32.50),
    (13.38, 46.01),
    (38.80, 52.82),
    (53.67, -2.19),
    (50.70, -14.83),
    (47.55, -17.59),
    (46.11, -18.85),
    (43.08, -21.51),
    (41.52, -22.87),
    (27.48, -26.63),
    (29.09, -33.31),
    (-17.98, -41.96),
    (-40.41, -46.09),
]


def _facade_run(m: Builder, p0, p1, ground_h=4.8, upper_h=18.2, bays=8, brand_seed=0, skip_bays=(), skip_mid_pillars=()):
    """Build detailed ground-floor storefronts + upper blue glass curtain wall."""
    dx, dz = p1[0] - p0[0], p1[1] - p0[1]
    length = math.hypot(dx, dz)
    ux, uz = dx / length, dz / length
    nx, nz = -uz, ux
    if p0[0] + p1[0] > 40 and nx < 0:
        nx, nz = -nx, -nz
    if p0[1] + p1[1] < -50 and nz > 0:
        nx, nz = -nx, -nz

    bay_w = length / bays
    midx = (p0[0] + p1[0]) / 2.0 + nx * 0.45
    midz = (p0[1] + p1[1]) / 2.0 + nz * 0.45
    facade_yaw = math.atan2(nx, nz)
    m.pose = (midx, 0.0, midz, facade_yaw)
    m.box(0, ground_h - 0.35, 0, length + 0.4, 0.85, 0.95, 'alum')
    m.box(0, ground_h + upper_h, 0, length + 0.5, 1.35, 1.05, 'alum')
    m.box(0, ground_h + upper_h + 1.35, 0, length + 0.7, 0.28, 1.25, 'dark')

    # Upper blue-teal curtain glass plane slightly proud of core
    m.box(0, ground_h + 0.5, 0.22, length - 0.4, upper_h - 0.5, 0.36, 'glass')

    if not m.detail:
        m.pose = (0.0, 0.0, 0.0, 0.0)
        return

    for i in range(bays + 1):
        lx = -length / 2.0 + i * bay_w
        if i not in skip_mid_pillars:
            m.box(lx, -1.5, 0.25, 0.72, ground_h + 1.5, 0.85, 'dark', collide=True, footing=True)
        m.box(lx, ground_h + 0.5, 0.44, 0.24, upper_h - 0.5, 0.22, 'alum')
        if i < bays:
            cx = lx + bay_w / 2.0
            if i not in skip_bays:
                m.box(cx, 0.15, -0.05, bay_w - 0.82, 3.35, 0.24, 'glass', footing=True)
                m.box(cx, 3.52, 0.30, bay_w - 0.76, 0.92, 0.26, 'dark')
                m.sign_quad(cx, 3.55, 0.45, bay_w - 0.82, 0.86, f'shop_{(i + brand_seed) % 8}')
            for fl in range(1, 5):
                m.box(cx, ground_h + fl * (upper_h / 5.0), 0.42, bay_w - 0.24, 0.18, 0.16, 'alum')
    m.pose = (0.0, 0.0, 0.0, 0.0)


def _mannequin(m: Builder, x, z, base_y, coat_mat, shirt_mat, pants_mat, skew_x=0.0):
    """Low-poly 1.65 m display mannequin rooted smoothly onto its plinth (overlap 2 cm)."""
    # Bronze base disc + chrome support stand overlapping plinth top
    m.cylinder_y(x, base_y, 0.05, z, 0.22, 'bronze', sections=10)
    m.cylinder_y(x, base_y + 0.04, 0.52, z, 0.032, 'alum', sections=8)
    # Tapered legs & shoes grounded cleanly to pedestal
    for side in (-1, 1):
        lx = x + side * 0.095
        lz = z + side * skew_x * 0.03
        m.box(lx, base_y + 0.04, lz, 0.10, 0.06, 0.16, 'dark')
        m.cylinder_y(lx, base_y + 0.08, 0.66, lz, 0.055, pants_mat, sections=8)
    # Hips & tailored boutique coat torso
    m.box(x, base_y + 0.72, z, 0.30, 0.20, 0.18, pants_mat)
    m.box(x, base_y + 0.88, z, 0.38, 0.48, 0.21, coat_mat)
    m.box(x, base_y + 0.92, z + 0.095, 0.13, 0.40, 0.04, shirt_mat)
    # Posed arms & shoulders
    for side in (-1, 1):
        sx = x + side * 0.22
        m.beam([sx, base_y + 1.31, z], [sx + side * 0.04, base_y + 0.92, z + (0.08 if side < 0 else -0.02)], 0.048, coat_mat, sections=6)
    # Neck & faceless sculpt head (total 1.65 m from base_y + 0.02 to +1.67 m)
    m.cylinder_y(x, base_y + 1.35, 0.09, z, 0.048, 'beige', sections=8)
    m.cylinder_y(x, base_y + 1.43, 0.21, z, 0.086, 'white', sections=10)
    m.cylinder_y(x, base_y + 1.62, 0.05, z, 0.062, 'white', sections=10)


def _build_lishang_storefront(m: Builder, p0, p1, ground_h=4.8, bays=9):
    """Build open-front '漓尚服饰' flagship clothing store at bay 5 + bay 6 of EastWing_Main."""
    dx, dz = p1[0] - p0[0], p1[1] - p0[1]
    length = math.hypot(dx, dz)
    ux, uz = dx / length, dz / length
    nx, nz = -uz, ux
    if nx < 0:
        nx, nz = -nx, -nz
    facade_yaw = math.atan2(nx, nz)
    bay_w = length / bays

    # Re-close bays 0..4 and bays 7..8 ground wall along omitted edge 7 (depth 0.28 inside footprint)
    def wall_seg(t0, t1):
        seg_len = (t1 - t0) * length
        mx = p0[0] + dx * ((t0 + t1) / 2.0) - nx * 0.14
        mz = p0[1] + dz * ((t0 + t1) / 2.0) - nz * 0.14
        m.pose = (mx, 0.0, mz, facade_yaw)
        m.box(0.0, -1.5, 0.0, seg_len + 0.06, ground_h + 1.5, 0.28, 'dark', collide=True, footing=True)

    wall_seg(0.0, 5.0 / bays)
    wall_seg(7.0 / bays, 1.0)

    # Center local pose at bay 5 + bay 6 wall line (d = 0); +Z points East toward Zhongshan Middle Rd
    shop_t = 6.0 / bays
    shop_cx = p0[0] + dx * shop_t
    shop_cz = p0[1] + dz * shop_t
    m.pose = (shop_cx, 0.0, shop_cz, facade_yaw)

    # Interior floor slab (clears max nearby B_plaza_pave +0.313 m; footing=True anchors to terrain)
    floor_top = 0.34
    m.box(0.0, -0.5, -1.24, 11.96, floor_top + 0.5, 2.82, 'beige', collide=True, footing=True)

    # Recessed solid enclosure walls + warm backlit ceiling cove (sits cleanly behind piers i=5/7)
    m.box(0.0, 0.32, -2.54, 11.96, 4.18, 0.24, 'beige', collide=True)
    m.box(-5.86, 0.32, -1.32, 0.22, 4.18, 2.56, 'bronze', collide=True)
    m.box(5.86, 0.32, -1.32, 0.22, 4.18, 2.56, 'bronze', collide=True)
    m.box(0.0, 3.85, -1.24, 11.52, 0.65, 2.66, 'white_shop_lit')

    # Fascia header lintel + champagne-bronze slim canopy + independent nikoniko_shop_signs ('漓尚服饰')
    m.box(0.0, 3.36, 0.45, 11.90, 1.08, 0.90, 'bronze', collide=True)
    m.box(0.0, 3.24, 0.50, 11.96, 0.13, 1.00, 'bronze')
    m.box(0.0, 3.21, 0.50, 3.60, 0.04, 0.42, 'white_shop_lit')
    m.shop_sign_quad(0.0, 3.40, 0.92, 9.20, 1.00)

    # Outer entrance threshold pad inside B_plaza_pave (narrow accent strips < 0.6 m avoid seam flags)
    m.box(0.0, -0.4, 0.68, 3.80, 0.315 + 0.4, 0.96, 'pave', collide=True, footing=True)
    m.box(0.0, 0.305, 0.22, 3.20, 0.030, 0.22, 'bronze')
    m.box(0.0, 0.315, 0.58, 2.80, 0.024, 0.38, 'terra')

    # Showcase sills, bronze mullions & central boutique double glass doors (always present across LODs)
    m.box(-3.82, 0.32, 0.12, 4.12, 0.30, 0.24, 'bronze', collide=True)
    m.box(3.82, 0.32, 0.12, 4.12, 0.30, 0.24, 'bronze', collide=True)
    m.box(-3.82, 0.60, 0.12, 4.02, 2.64, 0.03, 'shop_glass', collide=True)
    m.box(3.82, 0.60, 0.12, 4.02, 2.64, 0.03, 'shop_glass', collide=True)
    for mx in (-5.78, -1.78, 1.78, 5.78):
        m.box(mx, 0.32, 0.14, 0.14, 2.94, 0.26, 'bronze', collide=True)

    # Recessed glass vestibule entrance doors & bronze vertical handles
    m.box(0.0, 0.32, -0.35, 3.46, 2.94, 0.04, 'shop_glass', collide=True)
    m.box(0.0, 2.78, -0.35, 3.52, 0.48, 0.12, 'bronze')
    for hx in (-0.16, 0.16):
        m.cylinder_y(hx, 0.96, 0.86, -0.31, 0.025, 'yellow_pave', sections=8)

    if not m.detail:
        m.pose = (0.0, 0.0, 0.0, 0.0)
        return

    # Side return wall liners & backlit interior gallery wall bays (night warmth via nikoniko_shop_lit)
    m.box(-5.70, 0.32, -1.32, 0.06, 3.55, 2.30, 'beige_shop_lit')
    m.box(5.70, 0.32, -1.32, 0.06, 3.55, 2.30, 'beige_shop_lit')
    for gx in (-3.82, 0.0, 3.82):
        m.box(gx, 0.86, -2.39, 2.50, 2.70, 0.06, 'beige_shop_lit')
        m.box(gx - 1.28, 0.86, -2.38, 0.06, 2.70, 0.08, 'white_shop_lit')
        m.box(gx + 1.28, 0.86, -2.38, 0.06, 2.70, 0.08, 'white_shop_lit')

    # Left & right grounded showcase display plinths + 2 sculpted 1.65 m display mannequins
    for sx in (-3.82, 3.82):
        m.box(sx, 0.32, -0.78, 3.00, 0.27, 1.20, 'beige')
        m.box(sx, 0.58, -0.78, 3.06, 0.05, 1.26, 'white_shop_lit')
    _mannequin(m, -3.82, -0.76, 0.61, coat_mat='red', shirt_mat='white', pants_mat='dark', skew_x=1.0)
    _mannequin(m, 3.82, -0.76, 0.61, coat_mat='blue', shirt_mat='beige', pants_mat='dark', skew_x=-1.0)

    # Interior bronze hanging garment racks & folded boutique display shelves (overlaps floor_top = 0.34)
    garments = ('white', 'blue', 'terra', 'yellow_pave', 'red', 'beige')
    for r_idx, rx in enumerate((-3.82, 3.82)):
        m.cylinder_y(rx - 1.12, 0.32, 1.56, -1.78, 0.032, 'bronze', sections=6)
        m.cylinder_y(rx + 1.12, 0.32, 1.56, -1.78, 0.032, 'bronze', sections=6)
        m.beam([rx - 1.12, 1.86, -1.78], [rx + 1.12, 1.86, -1.78], 0.030, 'bronze', sections=6)
        for g_idx in range(6):
            gx = rx - 0.85 + g_idx * 0.34
            m.box(gx, 1.06, -1.78, 0.22, 0.78, 0.36, garments[(g_idx + r_idx * 2) % len(garments)])

    for side_x in (-1.68, 1.68):
        m.box(side_x, 0.32, -1.86, 0.88, 0.76, 0.56, 'wood')
        m.box(side_x, 1.06, -1.86, 0.92, 0.05, 0.60, 'beige_lit')
        m.box(side_x - 0.22, 1.10, -1.86, 0.30, 0.14, 0.36, 'white')
        m.box(side_x + 0.20, 1.10, -1.86, 0.30, 0.18, 0.36, 'terra')

    m.pose = (0.0, 0.0, 0.0, 0.0)


def _buttress_pylon(m: Builder, cx, cz, yaw):
    """Flanking chamfered silver-grey aluminum stair/elevator pylon (27.0 m)."""
    m.pose = (cx, 0.0, cz, yaw)
    m.box(0, -2.0, 0, 10.6, 28.6, 9.2, 'silver', collide=True, footing=True)
    m.box(0, 5.9, 3.9, 13.8, 20.7, 1.55, 'silver')
    m.box(0, 26.6, 0, 10.5, .85, 8.8, 'silver')
    sections = 20 if m.detail else 12
    m.cylinder_y(-.65, 5.9, 18.9, 4.15, 2.05, 'glass', sections=sections)
    for sill in (5.9, 9.65, 13.4, 17.15, 20.9, 24.65):
        m.cylinder_y(-.65, sill, .2, 4.15, 2.09, 'silver', sections=sections)
    m.pose = (0.0, 0.0, 0.0, 0.0)


def build_nikoniko(m: Builder):
    from c_kit import landmark_surface
    m.surface = landmark_surface('nikoniko')
    # 1. Granite sidewalk & corner forecourt plaza (flush at ground y=0, skirt to -2.0 m)
    # Tightly hugs OSM way/253743030 north setback so Jiefang West Rd carriageway keeps full width!
    apron = [
        (-45.5, -48.0),
        (-57.5, 9.5),
        (-55.5, 21.5),
        (-1.5, 35.0),
        (14.0, 48.5),
        (41.5, 55.5),
        (57.8, -1.5),
        (58.5, -16.5),
        (49.5, -35.0),
        (31.2, -36.2),
        (-18.0, -45.2),
    ]
    from plaza_seam import civic_plaza
    from shizijie_underpass import NIKONIKO_ORIGIN, STAIRWELLS, stair_opening_ring
    sw_stair = next(s for s in STAIRWELLS if s['corner'] == 'sw')
    civic_plaza(m, apron, holes=[stair_opening_ring(sw_stair, NIKONIKO_ORIGIN, margin=0.02)])

    # 2. Main 6-storey retail body extruded from exact OSM footprint
    # Note: FOOTPRINT has negative signed area so m.prism() reverses pts & wall_mask;
    # index 8 in un-reversed mask omits edge FOOTPRINT[7]->FOOTPRINT[8] (EastWing_Main).
    n_edges = len(FOOTPRINT)
    ground_mask = [i not in (8, 9, 10, 11, 12) for i in range(n_edges)]
    m.prism(FOOTPRINT, -2.0, 6.8, 'dark', collide=True, cap_mat='alum', wall_mask=ground_mask, footing=True)
    m.prism(FOOTPRINT, 4.8, 18.2, 'white', collide=True, cap_mat='roof')

    m.pose = (-8.0, 0.0, -4.0, 0.22)
    m.box(0, 23.0, 0, 34.0, 3.2, 24.0, 'alum')
    m.box(0, 26.2, 0, 22.0, 1.4, 14.0, 'roof')
    m.pose = (0.0, 0.0, 0.0, 0.0)

    # 3. East Wing (along Zhongshan Middle Rd) & exact 2-segment North Wing (along Jiefang West Rd, IMG_1385/1386!)
    _facade_run(m, (38.80, 52.82), (53.67, -2.19), ground_h=4.8, upper_h=18.2, bays=9, brand_seed=1, skip_bays=(5, 6), skip_mid_pillars=(6,))
    _build_lishang_storefront(m, (38.80, 52.82), (53.67, -2.19), ground_h=4.8, bays=9)
    _facade_run(m, (53.67, -2.19), (50.70, -14.83), ground_h=4.8, upper_h=18.2, bays=2, brand_seed=0)
    _facade_run(m, (29.09, -33.31), (-17.98, -41.96), ground_h=4.8, upper_h=18.2, bays=8, brand_seed=3)
    _facade_run(m, (-17.98, -41.96), (-40.41, -46.09), ground_h=4.8, upper_h=18.2, bays=4, brand_seed=5)
    _facade_run(m, (-44.00, -43.57), (-55.60, 8.50), ground_h=4.8, upper_h=18.2, bays=7, brand_seed=2)
    _facade_run(m, (13.38, 46.01), (38.80, 52.82), ground_h=4.8, upper_h=18.2, bays=4, brand_seed=0)

    # North facade warm pink/coral commercial ad billboard panels visible through trees (IMG_1385, IMG_1386!)
    for bx, bz in ((22.5, -32.8), (-4.0, -39.8)):
        m.pose = (bx, 0.0, bz, math.atan2(0.18, -0.98))
        m.box(0, 8.5, 0.65, 11.5, 11.2, 0.22, 'terra')
        m.box(0, 8.1, 0.60, 12.1, 12.0, 0.14, 'white')
        m.pose = (0.0, 0.0, 0.0, 0.0)

    # Cantilevered semi-cylindrical glass bay on upper-west end of North Wing (00-2019.jpg right)
    m.cylinder_y(-33.5, 13.8, 7.6, -45.6, 2.6, 'glass', sections=12 if m.detail else 6)
    m.cylinder_y(-33.5, 13.4, 0.4, -45.6, 2.75, 'alum', sections=12 if m.detail else 6)
    m.cylinder_y(-33.5, 21.4, 0.45, -45.6, 2.75, 'alum', sections=12 if m.detail else 6)

    # 4. NE Corner Rotunda Glass Tower + Flanking Pylons strictly within OSM way/253743030 setback (IMG_1386!)
    corner_cx, corner_cz = 41.5, -12.5
    corner_yaw = math.atan2(1.0, -0.88)

    _buttress_pylon(m, 48.8, -6.8, corner_yaw - 0.34)
    _buttress_pylon(m, 31.8, -20.2, corner_yaw + 0.34)

    # Walkable recessed corner entrance lobby floor + rear glass doors
    m.pose = (corner_cx + 2.6, 0.0, corner_cz - 2.4, corner_yaw)
    for step in range(2):
        m.box(0, step * 0.11, 6.2 - step * 0.9, 11.2, 0.12, 1.0, 'pave', collide=True, footing=True)
    m.box(0, 0.2, 1.8, 10.6, 5.8, 0.5, 'glass', collide=True, footing=True)
    if m.detail:
        for jamb in (-5.15, -2.6, 0, 2.6, 5.15):
            m.box(jamb, .2, 2.06, .14, 5.8, .12, 'alum', footing=True)
        m.box(0, 2.75, 2.08, 10.4, .16, .14, 'alum')
    for side in (-1, 1):
        m.cylinder_y(side * 4.4, 0.0, 6.8, 5.4, 0.58, 'red', sections=12 if m.detail else 6, collide=True)

    # Semi-circular fan-ribbed glass arch canopy over main corner entrance (IMG_1386 lower-left!)
    arch_r = 4.35
    arch_y0 = 3.65
    arch_segs = 12 if m.detail else 6
    for idx in range(arch_segs):
        a0 = math.pi * idx / arch_segs
        a1 = math.pi * (idx + 1) / arch_segs
        x0, y0 = arch_r * math.cos(a0), arch_y0 + arch_r * math.sin(a0) * 0.82
        x1, y1 = arch_r * math.cos(a1), arch_y0 + arch_r * math.sin(a1) * 0.82
        quad = [(x0, y0, 4.8), (x1, y1, 4.8), (x1, y1, 7.1), (x0, y0, 7.1)]
        m.mesh(quad, [[0, 1, 2], [0, 2, 3]], 'alum')
        fan = [(0.0, arch_y0, 6.95), (x0, y0, 6.95), (x1, y1, 6.95)]
        m.mesh(fan, [[0, 1, 2]], 'glass')
        if m.detail:
            m.beam([0.0, arch_y0, 7.02], [x0, y0, 7.02], 0.045, 'white', sections=4)
    # Entrance canopy header ('桂林微笑堂商厦 / GUILIN WEIXIAOTANG PLAZA')
    m.box(0, arch_y0 - 0.88, 6.82, 8.8, 0.96, 0.48, 'alum')
    m.sign_quad(0, arch_y0 - 0.84, 7.09, 8.0, 0.88, 'niko_arch')
    m.pose = (0.0, 0.0, 0.0, 0.0)

    # Main corner curved blue-teal glass drum (radius 10.4 m matching OSM corner!) + stepped upper cylinder
    m.cylinder_y(corner_cx, 6.6, 19.4, corner_cz, 10.4, 'glass', sections=24 if m.detail else 10, collide=True)
    m.cylinder_y(corner_cx, 25.8, 0.55, corner_cz, 10.65, 'alum', sections=24 if m.detail else 10)
    m.cylinder_y(corner_cx, 26.3, 3.9, corner_cz, 9.1, 'glass', sections=20 if m.detail else 10)
    m.cylinder_y(corner_cx, 30.1, 0.45, corner_cz, 9.3, 'alum', sections=20 if m.detail else 10)
    m.sign_arc(corner_cx, corner_cz, 10.65, 9.4, 8.4, corner_yaw,
               span_rad=1.82, sign_key='led_screen', segs=20 if m.detail else 12)

    # White cylindrical rooftop crown signboard drum (y=30.5..35.0 m)
    m.pose = (0.0, 0.0, 0.0, 0.0)
    m.cylinder_y(corner_cx, 30.5, 4.45, corner_cz, 8.2, 'white', sections=24 if m.detail else 10)
    m.cylinder_y(corner_cx, 34.85, 0.22, corner_cz, 8.35, 'alum', sections=24 if m.detail else 10)
    m.cylinder_y(corner_cx, 30.93, .12, corner_cz, 8.34, 'white', sections=48)
    for side in range(3):
        m.sign_arc(corner_cx, corner_cz, 8.32, 30.76, 3.95, corner_yaw + side*math.tau/3,
                   span_rad=math.tau/3, sign_key='niko_crown', segs=18 if m.detail else 10)
    # The SW stairwell guard, canopy and walls come from the runtime (web/src/shizijie/look/stairwell-geometry.ts).
    if m.detail:
        for lx, lz in ((56.8, 12.0), (52.0, 34.0), (14.0, -37.2), (-14.0, -42.5)):
            m.cluster_lamp(lx, m.surface.ground(lx,lz)+.04, lz, height=6.8, globes=5, collide=True)

    # Continuous camphor street tree row along Weixiaotang's north sidewalk (IMG_1385 & IMG_1386!)
    for tx, tz, th, tsp in (
        (31.5, -26.8, 10.2, 4.2),
        (23.5, -31.8, 10.6, 4.4),
        (14.5, -34.8, 9.8, 4.0),
        (5.5, -36.5, 10.4, 4.3),
        (-4.5, -38.4, 9.6, 4.0),
        (-14.5, -40.2, 10.2, 4.2),
        (-25.5, -42.2, 9.8, 4.0),
        (-36.5, -44.2, 9.5, 3.8),
    ):
        m.street_tree(tx, m.surface.ground(tx,tz)+.02, tz, height=th, spread=tsp, kind='camphor', lanterns=False, collide=True)


if __name__ == '__main__':
    export_landmark('nikoniko', build_nikoniko)
