"""崇信路×同心路街角（象山区，IDOK-1310）：中国石化加油站 + 同心路北侧商铺排面。

依据玩家 2026-12 实拍七张（附件 photo-1..7）整体还原：西侧中国石化加油站（红白罩棚、
92/95/98 价格立柱、白墙绿檐站房、混凝土立柱黑铁围栏），同心路北侧「赵一鸣零食 / 蒋记烧烤 /
梅子鸭 / 曾先生白切鸡饭 / 永兴房产」商铺排面（底层招牌 + 卷帘门，上层米色瓷砖住宅、
防盗窗、阳台与屋顶钢架雨棚），后排住宅体块延续天际线。人行道 / 路缘 / 车行路面绑定
seam-surfaces 共享街道材质（IDOK-116）。本地坐标 +x 东、+z 南，原点世界 (-1237, 4421)。
"""
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from shop_lettering import letters
from xiaoyao_tower import generate

COLORS = dict(
    red='#d8232a',      # 石化罩棚 fascia / 赵一鸣 / 梅子鸭
    white='#f2f3f5',    # 罩棚底 / 站房 / 白卷帘
    green='#1f7a4d',    # 站房绿檐
    glass='#5d7078',    # 玻璃（暗灰蓝）
    clock='#14509c',    # 价格蓝牌
    stone='#cfc8b8',    # 上层米色瓷砖
    brick='#9a9a96',    # 灰瓷砖 / 混凝土
    tile='#3a3f45',     # 屋顶钢架 / 深色
    wood='#6b5a44',     # 棕色卷帘
    sign='#1a1a1a',     # 蒋记黑招牌
    earth='#f08c00',    # 曾先生橙
    yellow='#f5b800',   # 永兴黄
    granite='#b7b6b3',  # 混凝土立柱 / 站前场
    pave='#9ca1a6',     # 人行道（seam sidewalk）
    leaf='#4d6a46',
    gold='#d5ab54',
)

ROW_YAW = -math.radians(26.6)  # 同心路 ENE 走向


def sign_bay(model, x0, x1, sign_mat, text, letter_mat, shutter_mat, sign_h=1.5):
    """One shop bay in row-local coords: facade faces +z (street), depth toward -z."""
    w = x1 - x0
    cx = (x0 + x1) / 2
    depth = 8.0
    # ground floor shell (back + sides), facade open at z=0
    model.box(cx, 0, -depth / 2, w, 4.2, depth, 'stone', True)
    # roller shutter / storefront on the facade
    model.box(cx, 0.05, 0.02, w - 0.5, 3.0, 0.12, shutter_mat)
    model.box(cx, 3.05, 0.05, w - 0.4, 0.18, 0.2, 'brick')
    # protruding sign band
    model.box(cx, 3.4, 0.28, w - 0.2, sign_h, 0.35, sign_mat)
    model.box(cx, 3.4 + sign_h, 0.28, w - 0.2, 0.12, 0.4, 'tile')
    if model.detail and text:
        letters(model, text, (cx, 3.55, 0.47), w - 0.9, sign_h - 0.35, letter_mat, facing=1)
    # upper residential floors (2 levels) with window grilles + balconies
    for floor, base in enumerate((4.2, 7.3)):
        model.box(cx, base, -depth / 2, w, 3.1, depth, 'stone', True)
        n = max(1, int(w // 2.4))
        for i in range(n):
            wx = x0 + (i + 0.5) * w / n
            model.box(wx, base + 0.9, 0.03, 1.5, 1.6, 0.1, 'glass')
            model.box(wx, base + 0.9, 0.10, 1.6, 1.7, 0.06, 'brick')  # grille frame
            if floor == 0 and i % 2 == 0:
                model.box(wx, base + 0.1, 0.55, 1.8, 0.12, 1.1, 'brick')  # balcony slab
                model.box(wx, base + 0.55, 1.05, 1.8, 0.8, 0.06, 'tile')  # railing
        model.box(cx, base + 3.0, 0.02, w, 0.15, 0.15, 'brick')  # floor band
    # rooftop steel awning truss
    model.box(cx, 10.4, -depth / 2, w, 0.2, depth, 'tile')
    for px in (x0 + 0.4, cx, x1 - 0.4):
        model.box(px, 10.6, -1.0, 0.15, 1.8, 0.15, 'tile')
        model.box(px, 10.6, -depth + 1.0, 0.15, 1.8, 0.15, 'tile')
    model.box(cx, 12.3, -depth / 2, w + 0.4, 0.12, depth + 0.6, 'tile')


def shop_row(model):
    model.pose = (16, 0, -1, ROW_YAW)
    bays = [
        (0.0, 8.0, 'red', '赵一鸣零食', 'white', 'white', 2.1),
        (8.0, 13.5, 'sign', '蒋记烧烤', 'red', 'wood', 1.5),
        (13.5, 18.0, 'red', '梅子鸭', 'white', 'wood', 1.5),
        (18.0, 23.0, 'earth', '曾先生白切鸡饭', 'white', 'glass', 1.3),
        (23.0, 27.5, 'yellow', '永兴房产', 'sign', 'glass', 1.3),
    ]
    for x0, x1, sm, text, lm, shut, sh in bays:
        sign_bay(model, x0, x1, sm, text, lm, shut, sh)
    # sidewalk + curb in front of the row (seam-bound)
    model.box(13.75, -0.18, 1.9, 27.5, 0.36, 3.4, 'pave', True)
    model.box(13.75, 0.0, 3.7, 27.5, 0.16, 0.3, 'curb')
    model.pose = (0, 0, 0, 0)


def station(model):
    # station house (2F white, green trim) — replaces part47
    model.box(12.4, 0, -19.9, 16.2, 7.2, 19.3, 'white', True)
    model.box(12.4, 3.5, -19.9, 16.4, 0.3, 19.5, 'green')
    model.box(12.4, 7.2, -19.9, 16.6, 0.5, 19.7, 'green')
    for wx in (7.0, 12.4, 17.8):
        model.box(wx, 0.4, -10.2, 3.4, 2.6, 0.15, 'glass')
        model.box(wx, 4.4, -10.2, 3.0, 1.6, 0.12, 'glass')
    # canopy over the forecourt
    model.box(9.0, 5.6, -1.0, 18.0, 0.5, 14.0, 'white', True)
    model.box(9.0, 5.35, -1.0, 18.2, 0.55, 14.2, 'red')  # fascia band
    model.box(9.0, 6.1, -1.0, 18.0, 0.18, 14.0, 'red')   # top edge
    for cx in (2.5, 15.5):
        for cz in (-6.0, 4.0):
            model.box(cx, 0, cz, 0.7, 5.6, 0.7, 'white', True)
    if model.detail:
        letters(model, '中国石化', (9.0, 5.42, 6.15), 6.0, 0.5, 'white', facing=1)
        letters(model, 'SINOPEC', (9.0, 5.42, -8.15), 5.0, 0.45, 'white', facing=-1)
    # pump islands
    for px in (6.0, 12.0):
        model.box(px, 0, -1.0, 1.2, 0.25, 5.0, 'granite', True)
        for pz in (-2.4, 0.4):
            model.box(px, 0.25, pz, 0.7, 1.7, 0.5, 'white', True)
            model.box(px, 1.0, pz, 0.72, 0.5, 0.52, 'red')
    # price totem near the road frontage
    model.box(1.0, 0, 5.0, 1.0, 6.0, 0.6, 'white', True)
    model.box(1.0, 4.4, 5.0, 1.05, 1.5, 0.65, 'red')
    for i, grade in enumerate(('92', '95', '98')):
        model.box(1.0, 3.6 - i * 0.7, 5.32, 0.8, 0.55, 0.05, 'clock')
        if model.detail:
            letters(model, grade, (1.0, 3.45 - i * 0.7, 5.36), 0.6, 0.3, 'white', facing=1)
    # concrete forecourt apron
    model.box(10.0, -0.12, -2.0, 24.0, 0.24, 30.0, 'granite', True)


def fence(model):
    # black iron fence on low concrete plinth along Chongxin Rd frontage (west edge)
    for z in range(-32, 9, 5):
        model.box(-1.0, -0.2, z, 0.5, 0.6, 5.0, 'brick', True)  # plinth
        model.box(-1.0, 0.4, z, 0.45, 1.7, 0.45, 'granite', True)  # concrete post
        model.box(-1.0, 2.1, z, 0.55, 0.12, 0.55, 'brick')
        if z + 5 <= 8:
            for h in (0.7, 1.9):
                model.box(-1.0, h, z + 2.5, 0.06, 0.06, 5.0, 'tile')
            if model.detail:
                for off in (0.6, 1.4, 2.2, 3.0, 3.8, 4.6):
                    model.box(-1.0, 0.6, z + off, 0.04, 1.5, 0.04, 'tile')
    # gate barriers (yellow-black) near the entry
    for bz in (2.0, 3.2):
        model.box(-1.0, 0.3, bz, 0.3, 0.8, 0.9, 'yellow', True)


def rear_blocks(model):
    blocks = [
        (10.3, -39.3, 16.7, 19.2, 12.5),  # part45 4F
        (36.2, -18.5, 30.5, 13.0, 12.5),  # part52 4F
        (40.0, -41.0, 40.0, 14.0, 7.0),   # part15 2F
    ]
    for cx, cz, w, d, h in blocks:
        model.box(cx, 0, cz, w, h, d, 'stone', True)
        model.box(cx, h, cz, w + 0.3, 0.3, d + 0.3, 'tile')
        floors = int(h // 3.1)
        for f in range(floors):
            base = 1.0 + f * 3.1
            n = max(2, int(w // 3.0))
            for i in range(n):
                wx = cx - w / 2 + (i + 0.5) * w / n
                for side in (cz + d / 2 + 0.03, cz - d / 2 - 0.03):
                    model.box(wx, base, side, 1.6, 1.5, 0.1, 'glass')
            model.box(cx, base + 1.7, cz + d / 2 + 0.02, w, 0.12, 0.12, 'brick')


def groundworks(model):
    # Chongxin Rd east sidewalk + curb (seam-bound), axis-aligned approx of the ~10deg road
    model.box(-2.6, -0.18, -12.0, 2.6, 0.36, 42.0, 'pave', True)
    model.box(-4.0, 0.0, -12.0, 0.3, 0.16, 42.0, 'curb')


def corner(model):
    model.fit_to_grade('chongxin_corner')
    groundworks(model)
    station(model)
    fence(model)
    shop_row(model)
    rear_blocks(model)


if __name__ == '__main__':
    generate('chongxin_corner', corner, colors=COLORS)