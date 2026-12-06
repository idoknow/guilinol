#!/usr/bin/env python3
"""
Generate high-detail 12-layer WebGL2 PBR facade DataArrayTexture strips for Guilin Online (IDOK-1041).

Outputs (512 x 6144 = 12 layers of 512x512 stacked vertically, top=floorTop, bottom=floorBottom):
  - public/city-upgrade/facade-albedo.webp  (sRGB RGB)
  - public/city-upgrade/facade-normh.png    (RG = tangent normal XY, B = relief height [0..255])
  - public/city-upgrade/facade-props.png    (R = roughness, G = night interior emissive mask, B = tag)

Channel contracts matched by web/src/look/buildings.ts:
  - props.r in [0.10..0.21] (26..54)   => glass (fresnel sky reflection + per-unit curtains/blinds)
  - props.r in [0.26..0.34] (66..87)   => metal trim / aluminum frame / stainless bars / galvanized shutter
  - props.r in [0.36..0.47] (92..120)  => wood frame / uPVC frame / stone sill / dark piers (untinted)
  - props.r in [0.58..0.95] (148..242) => masonry wall (receives per-building tint + 8-layer world micro-PBR + weathering)
  - props.b in [0.24..0.42] (62..108)  => tintable window frame class (allows per-building alu/uPVC/wood frame variation)
  - props.b >= 0.65 (166..255)         => accent/sign emissive band

No 2D painted fake AC boxes! Real 3D AC units, security window cages, sills, drying poles & planters
are provided by web/src/city-upgrade/props.ts and web/src/city-upgrade/facade-details.ts aligned to
the exact window bay coordinates below.
"""
from __future__ import annotations

import math
from pathlib import Path
import numpy as np
from PIL import Image

S = 512
LAYERS = 12
REPO_ROOT = Path(__file__).resolve().parents[2]
OUT_DIR = REPO_ROOT / "public/city-upgrade"


def fbm2d(h: int, w: int, seed: int, freqs=(4, 8, 16, 32)) -> np.ndarray:
    rng = np.random.default_rng(seed)
    acc = np.zeros((h, w), dtype=np.float32)
    amp = 0.5
    norm = 0.0
    yy = np.linspace(0, 1, h, endpoint=False, dtype=np.float32)[:, None]
    xx = np.linspace(0, 1, w, endpoint=False, dtype=np.float32)[None, :]
    for f in freqs:
        grid = rng.random((f, f), dtype=np.float32)
        gx = xx * f
        gy = yy * f
        x0 = np.floor(gx).astype(np.int32) % f
        y0 = np.floor(gy).astype(np.int32) % f
        x1 = (x0 + 1) % f
        y1 = (y0 + 1) % f
        tx = gx - np.floor(gx)
        ty = gy - np.floor(gy)
        tx = tx * tx * (3.0 - 2.0 * tx)
        ty = ty * ty * (3.0 - 2.0 * ty)
        a = grid[y0, x0]
        b = grid[y0, x1]
        c = grid[y1, x0]
        d = grid[y1, x1]
        n = (a + (b - a) * tx) + ((c + (d - c) * tx) - (a + (b - a) * tx)) * ty
        acc += n * amp
        norm += amp
        amp *= 0.5
    return acc / norm


class LayerCanvas:
    def __init__(self, seed: int):
        self.alb = np.full((S, S, 3), 0.85, dtype=np.float32)
        self.h = np.full((S, S), 0.72, dtype=np.float32)
        self.rough = np.full((S, S), 0.84, dtype=np.float32)
        self.emit = np.zeros((S, S), dtype=np.float32)
        self.tag = np.zeros((S, S), dtype=np.float32)
        self.seed = seed
        self.n_low = fbm2d(S, S, seed + 1, (3, 6, 12))
        self.n_hi = fbm2d(S, S, seed + 2, (16, 32, 64))

    def fill_rect(
        self,
        x0: int,
        y0: int,
        x1: int,
        y1: int,
        rgb=None,
        h=None,
        rough=None,
        emit=None,
        tag=None,
        alpha: float = 1.0,
    ):
        x0, x1 = max(0, x0), min(S, x1)
        y0, y1 = max(0, y0), min(S, y1)
        if x1 <= x0 or y1 <= y0:
            return
        if rgb is not None:
            col = np.array(rgb, dtype=np.float32)
            if alpha >= 0.999:
                self.alb[y0:y1, x0:x1] = col
            else:
                self.alb[y0:y1, x0:x1] = self.alb[y0:y1, x0:x1] * (1.0 - alpha) + col * alpha
        if h is not None:
            if alpha >= 0.999:
                self.h[y0:y1, x0:x1] = h
            else:
                self.h[y0:y1, x0:x1] = self.h[y0:y1, x0:x1] * (1.0 - alpha) + h * alpha
        if rough is not None:
            self.rough[y0:y1, x0:x1] = rough
        if emit is not None:
            self.emit[y0:y1, x0:x1] = emit
        if tag is not None:
            self.tag[y0:y1, x0:x1] = tag

    def add_ao_grad(self, x0: int, y0: int, x1: int, y1: int, direction: str, strength: float):
        """Directional soft shadow / contact AO inside a rectangle."""
        x0, x1 = max(0, x0), min(S, x1)
        y0, y1 = max(0, y0), min(S, y1)
        if x1 <= x0 or y1 <= y0:
            return
        hh, ww = y1 - y0, x1 - x0
        if direction == "top":
            t = np.linspace(0.0, 1.0, hh, dtype=np.float32)[:, None]
            fac = 1.0 - strength * (1.0 - t) ** 2
        elif direction == "bottom":
            t = np.linspace(0.0, 1.0, hh, dtype=np.float32)[:, None]
            fac = 1.0 - strength * (t ** 2)
        elif direction == "left":
            t = np.linspace(0.0, 1.0, ww, dtype=np.float32)[None, :]
            fac = 1.0 - strength * (1.0 - t) ** 2
        else:
            t = np.linspace(0.0, 1.0, ww, dtype=np.float32)[None, :]
            fac = 1.0 - strength * (t ** 2)
        self.alb[y0:y1, x0:x1] *= fac[..., None]

    def paint_masonry_base(self, base_rgb, rough: float, noise_amp: float = 0.045, tile_grid=None, brick_bond=None):
        """Base neutral masonry surface that pairs cleanly with runtime 8-layer world micro-PBR."""
        col = np.array(base_rgb, dtype=np.float32)[None, None, :]
        mod = 1.0 + (self.n_low - 0.5) * noise_amp * 2.0 + (self.n_hi - 0.5) * (noise_amp * 0.9)
        self.alb[:] = np.clip(col * mod[..., None], 0.04, 0.98)
        self.rough[:] = np.clip(rough + (self.n_hi - 0.5) * 0.06, 0.58, 0.95)
        self.h[:] = np.clip(0.72 + (self.n_hi - 0.5) * 0.05, 0.55, 0.85)

        if tile_grid is not None:
            cols, rows, g_dark, g_w = tile_grid
            yy = np.arange(S, dtype=np.float32)[:, None]
            xx = np.arange(S, dtype=np.float32)[None, :]
            cw = S / cols
            ch = S / rows
            fx = np.minimum(xx % cw, cw - (xx % cw))
            fy = np.minimum(yy % ch, ch - (yy % ch))
            grout = np.clip(1.0 - np.minimum(fx, fy) / g_w, 0.0, 1.0)
            # Subtle per-tile luminance jitter
            ci = (xx // cw).astype(np.int64)
            ri = (yy // ch).astype(np.int64)
            jit = (((ci * 73856093) ^ (ri * 19349663) ^ (self.seed * 83492791)) & 255) / 255.0
            self.alb *= (0.965 + jit[..., None] * 0.065) * (1.0 - grout[..., None] * g_dark)
            self.h -= grout * 0.06
            self.rough = np.clip(self.rough + grout * 0.14, 0.58, 0.96)

        if brick_bond is not None:
            cols, rows, mortar_rgb, dark_var = brick_bond
            yy = np.arange(S, dtype=np.float32)[:, None]
            xx = np.arange(S, dtype=np.float32)[None, :]
            cw = S / cols
            ch = S / rows
            ri = (yy // ch).astype(np.int64)
            stagger = (ri & 1) * (cw * 0.5)
            xs = (xx + stagger) % S
            ci = (xs // cw).astype(np.int64)
            fx = np.minimum(xs % cw, cw - (xs % cw))
            fy = np.minimum(yy % ch, ch - (yy % ch))
            mortar = np.clip(1.0 - np.minimum(fx / 1.8, fy / 1.5), 0.0, 1.0)
            jit = (((ci * 374761393) ^ (ri * 668265263) ^ (self.seed * 1442695041)) & 255) / 255.0
            self.alb *= (1.0 - dark_var * 0.5 + jit[..., None] * dark_var)
            mcol = np.array(mortar_rgb, dtype=np.float32)[None, None, :]
            self.alb = self.alb * (1.0 - mortar[..., None] * 0.72) + mcol * (mortar[..., None] * 0.72)
            self.h -= mortar * 0.10
            self.rough = np.clip(self.rough + mortar * 0.06, 0.62, 0.96)

    def paint_sill_runoff(self, x0: int, y_sill: int, x1: int, depth: int = 86, strength: float = 0.22):
        """Authentic Guilin humid sill runoff streaks directly beneath window sills."""
        y0 = max(0, y_sill)
        y1 = min(S, y_sill + depth)
        x0, x1 = max(0, x0), min(S, x1)
        if y1 <= y0 or x1 <= x0:
            return
        hh, ww = y1 - y0, x1 - x0
        ty = np.linspace(0.0, 1.0, hh, dtype=np.float32)[:, None]
        tx = np.linspace(0.0, 1.0, ww, dtype=np.float32)[None, :]
        # Stronger near the left/right corners of the sill where rainwater drips off!
        edge_bias = 0.45 + 0.55 * (np.exp(-((tx - 0.08) / 0.14) ** 2) + np.exp(-((tx - 0.92) / 0.14) ** 2))
        col_noise = self.n_hi[y0:y0 + 1, x0:x1] * 0.65 + self.n_low[y0:y0 + 1, x0:x1] * 0.35
        streak = np.clip((col_noise - 0.28) * 1.9, 0.0, 1.0) * edge_bias
        decay = np.exp(-ty * (2.6 + (1.0 - col_noise) * 3.0))
        stain = np.clip(streak * decay * strength, 0.0, 0.45)
        stain_rgb = np.array([0.36, 0.34, 0.30], dtype=np.float32)[None, None, :]
        self.alb[y0:y1, x0:x1] = self.alb[y0:y1, x0:x1] * (1.0 - stain[..., None]) + stain_rgb * stain[..., None]
        self.rough[y0:y1, x0:x1] = np.clip(self.rough[y0:y1, x0:x1] + stain * 0.12, 0.58, 0.96)

    def paint_window(
        self,
        x0: int,
        y0: int,
        x1: int,
        y1: int,
        frame_rgb=(0.24, 0.27, 0.30),
        frame_rough: float = 0.31,
        frame_tag: float = 0.32,
        glass_rgb=(0.11, 0.17, 0.21),
        cols: int = 2,
        transom_frac: float = 0.24,
        outer_w: int = 8,
        mullion_w: int = 5,
        sill_rgb=(0.74, 0.72, 0.68),
        lintel_hood: bool = True,
        wood_lattice: bool = False,
        runoff_strength: float = 0.22,
    ):
        """Recessed architectural window with outer casing, deep reveal shadow, frame, mullions, glass & sill."""
        # 1. Outer lintel hood / shadow above window
        if lintel_hood:
            self.fill_rect(x0 - 8, y0 - 11, x1 + 8, y0 - 1, rgb=sill_rgb, h=0.90, rough=0.45, tag=0.0)
            self.add_ao_grad(x0 - 8, y0 - 1, x1 + 8, y0 + 10, "top", 0.32)

        # 2. Deep masonry reveal recess around window opening
        self.fill_rect(x0 - 4, y0 - 2, x1 + 4, y1 + 2, rgb=(0.24, 0.24, 0.25), h=0.42, rough=0.46, tag=0.0)

        # 3. Outer window frame
        self.fill_rect(x0, y0, x1, y1, rgb=frame_rgb, h=0.52, rough=frame_rough, emit=0.0, tag=frame_tag)

        # 4. Inner glass recess with vertical interior gradient & subtle room depth
        gx0, gy0, gx1, gy1 = x0 + outer_w, y0 + outer_w, x1 - outer_w, y1 - outer_w
        if gx1 > gx0 and gy1 > gy0:
            gh, gw = gy1 - gy0, gx1 - gx0
            ty = np.linspace(0.0, 1.0, gh, dtype=np.float32)[:, None]
            tx = np.linspace(0.0, 1.0, gw, dtype=np.float32)[None, :]
            gbase = np.array(glass_rgb, dtype=np.float32)[None, None, :]
            # Subtle interior room depth: darker ceiling top, softly lit floor/curtain hint below
            depth_grad = 0.72 + 0.42 * ty + 0.08 * np.sin(tx * math.pi)
            # Subtle interior blind/curtain texture baked lightly into glass alpha/emissive
            pane_col = np.clip(gbase * depth_grad[..., None], 0.03, 0.42)
            self.alb[gy0:gy1, gx0:gx1] = pane_col
            self.h[gy0:gy1, gx0:gx1] = 0.16
            self.rough[gy0:gy1, gx0:gx1] = 0.14  # Crisp glossy glass band [0.10..0.21]
            # Night interior emissive gradient: softer at very top/sides, warmer at mid-lower room
            room_emit = np.clip((0.55 + 0.45 * np.sin(ty * math.pi)) * (0.78 + 0.22 * np.sin(tx * math.pi)), 0.0, 1.0)
            self.emit[gy0:gy1, gx0:gx1] = room_emit
            self.tag[gy0:gy1, gx0:gx1] = 0.0

            # Soft recess shadows cast by frame onto glass perimeter
            self.add_ao_grad(gx0, gy0, gx1, gy0 + 12, "top", 0.36)
            self.add_ao_grad(gx0, gy0, gx0 + 8, gy1, "left", 0.22)

            # 5. Transom bar & vertical mullions
            if transom_frac > 0.05:
                ty_bar = int(gy0 + gh * transom_frac)
                self.fill_rect(gx0, ty_bar - mullion_w // 2, gx1, ty_bar + (mullion_w + 1) // 2,
                               rgb=frame_rgb, h=0.46, rough=frame_rough, emit=0.0, tag=frame_tag)
                self.add_ao_grad(gx0, ty_bar + (mullion_w + 1) // 2, gx1, ty_bar + mullion_w + 8, "top", 0.24)
            else:
                ty_bar = gy0

            for c in range(1, cols):
                mx = int(gx0 + gw * (c / cols))
                # Sliding sash overlap slightly recessed
                self.fill_rect(mx - mullion_w // 2, gy0, mx + (mullion_w + 1) // 2, gy1,
                               rgb=frame_rgb, h=0.48, rough=frame_rough, emit=0.0, tag=frame_tag)
                # Tiny aluminum latch highlight near middle of sash
                if not wood_lattice and c == cols // 2:
                    ly = (ty_bar + gy1) // 2
                    self.fill_rect(mx - 2, ly - 6, mx + 2, ly + 6, rgb=(0.72, 0.75, 0.78), h=0.56, rough=0.28, emit=0.0, tag=0.0)

            # Traditional Guilin / Dongxixiang wooden lattice muntins
            if wood_lattice:
                sub_rows = 4
                for r in range(1, sub_rows):
                    ry = int(ty_bar + (gy1 - ty_bar) * (r / sub_rows))
                    self.fill_rect(gx0, ry - 2, gx1, ry + 2, rgb=frame_rgb, h=0.44, rough=frame_rough, emit=0.0, tag=frame_tag)
                for c in range(cols):
                    sx0 = int(gx0 + gw * (c / cols))
                    sx1 = int(gx0 + gw * ((c + 1) / cols))
                    midx = (sx0 + sx1) // 2
                    self.fill_rect(midx - 2, gy0, midx + 2, gy1, rgb=frame_rgb, h=0.42, rough=frame_rough, emit=0.0, tag=frame_tag)
                    # Corner lattice squares (步步锦 corner accents)
                    self.fill_rect(sx0 + 10, ty_bar + 10, sx1 - 10, ty_bar + 13, rgb=frame_rgb, h=0.42, rough=frame_rough, emit=0.0, tag=frame_tag)
                    self.fill_rect(sx0 + 10, gy1 - 13, sx1 - 10, gy1 - 10, rgb=frame_rgb, h=0.42, rough=frame_rough, emit=0.0, tag=frame_tag)

        # 6. Projecting window sill with underside drip shadow + vertical runoff streaks
        self.fill_rect(x0 - 10, y1, x1 + 10, y1 + 11, rgb=sill_rgb, h=0.92, rough=0.45, emit=0.0, tag=0.0)
        self.fill_rect(x0 - 10, y1 + 11, x1 + 10, y1 + 15, rgb=(sill_rgb[0] * 0.58, sill_rgb[1] * 0.58, sill_rgb[2] * 0.58),
                       h=0.66, rough=0.46, emit=0.0, tag=0.0)
        self.add_ao_grad(x0 - 8, y1 + 15, x1 + 8, y1 + 30, "top", 0.25)
        if runoff_strength > 0.01:
            self.paint_sill_runoff(x0 - 8, y1 + 14, x1 + 8, depth=94, strength=runoff_strength)

    def paint_balcony_railing(self, x0: int, y0: int, x1: int, y1: int, bar_rgb=(0.40, 0.45, 0.48), bar_rough=0.31, count=11):
        """Recessed balcony railing with top handrail, vertical pickets and interior drop shadow."""
        # Dark recessed interior behind balustrade: rough=0.47 keeps it out of wallTintMask so micro-bricks never bleed inside!
        self.fill_rect(x0, y0, x1, y1, rgb=(0.11, 0.13, 0.15), h=0.20, rough=0.47, emit=0.06, tag=0.0)
        self.add_ao_grad(x0, y0, x1, y0 + 26, "top", 0.45)
        # Top & bottom horizontal rails
        self.fill_rect(x0 - 2, y0, x1 + 2, y0 + 9, rgb=bar_rgb, h=0.86, rough=bar_rough, emit=0.0, tag=0.0)
        self.fill_rect(x0 - 2, y1 - 8, x1 + 2, y1, rgb=bar_rgb, h=0.84, rough=bar_rough, emit=0.0, tag=0.0)
        # Vertical bars
        for i in range(count):
            t = i / max(1, count - 1)
            bx = int(x0 + 6 + t * (x1 - x0 - 12))
            self.fill_rect(bx - 2, y0 + 8, bx + 3, y1 - 7, rgb=bar_rgb, h=0.82, rough=bar_rough, emit=0.0, tag=0.0)
        # Concrete balcony slab lip underneath
        self.fill_rect(x0 - 8, y1, x1 + 8, y1 + 14, rgb=(0.74, 0.73, 0.70), h=0.94, rough=0.46, emit=0.0, tag=0.0)
        self.add_ao_grad(x0 - 8, y1 + 14, x1 + 8, y1 + 34, "top", 0.30)

    def paint_rolling_shutter(self, x0: int, y0: int, x1: int, y1: int, slat_rgb=(0.48, 0.52, 0.56), closed_bottom: bool = True):
        """Realistic corrugated galvanized/painted steel rolling shutter with side tracks, hood & handle."""
        # Top roller shutter box hood
        self.fill_rect(x0 - 4, y0 - 16, x1 + 4, y0, rgb=(slat_rgb[0] * 0.74, slat_rgb[1] * 0.74, slat_rgb[2] * 0.76),
                       h=0.90, rough=0.32, emit=0.0, tag=0.0)
        # Side steel guide channels
        self.fill_rect(x0 - 5, y0, x0 + 3, y1, rgb=(0.30, 0.33, 0.36), h=0.84, rough=0.30, emit=0.0, tag=0.0)
        self.fill_rect(x1 - 3, y0, x1 + 5, y1, rgb=(0.30, 0.33, 0.36), h=0.84, rough=0.30, emit=0.0, tag=0.0)
        # Corrugated horizontal slats with sinusoidal height + slight dust gradient toward ground
        yy = np.arange(y0, y1, dtype=np.float32)[:, None]
        phase = ((yy - y0) / 8.5) * 2.0 * math.pi
        rib = np.sin(phase)
        rib_bright = 0.84 + 0.22 * rib
        ty = (yy - y0) / max(1.0, float(y1 - y0))
        dust = 1.0 - 0.20 * (ty ** 2.2) if closed_bottom else np.ones_like(ty)
        noise = 0.94 + self.n_low[y0:y1, x0:x1] * 0.12
        base = np.array(slat_rgb, dtype=np.float32)[None, None, :]
        self.alb[y0:y1, x0:x1] = np.clip(base * rib_bright[..., None] * dust[..., None] * noise[..., None], 0.08, 0.92)
        self.h[y0:y1, x0:x1] = np.clip(0.56 + 0.16 * rib, 0.32, 0.78)
        self.rough[y0:y1, x0:x1] = 0.31  # Galvanized metallic band!
        self.emit[y0:y1, x0:x1] = 0.0
        self.tag[y0:y1, x0:x1] = 0.0
        self.add_ao_grad(x0, y0, x1, y0 + 16, "top", 0.36)
        if closed_bottom:
            # Bottom T-bar, recessed handle & padlock clasp
            self.fill_rect(x0, y1 - 12, x1, y1, rgb=(0.32, 0.35, 0.38), h=0.76, rough=0.32, emit=0.0, tag=0.0)
            mx = (x0 + x1) // 2
            self.fill_rect(mx - 16, y1 - 44, mx + 16, y1 - 30, rgb=(0.20, 0.22, 0.24), h=0.34, rough=0.30, emit=0.0, tag=0.0)
            self.fill_rect(mx - 13, y1 - 41, mx + 13, y1 - 33, rgb=(0.66, 0.69, 0.72), h=0.62, rough=0.28, emit=0.0, tag=0.0)

    def paint_shop_window(self, x0: int, y0: int, x1: int, y1: int, frame_rgb=(0.22, 0.24, 0.26), warm_interior=True, wood_door=False):
        """Detailed shopfront glazing with recessed doors, handles, interior shelf/warmth silhouettes."""
        self.fill_rect(x0 - 4, y0 - 4, x1 + 4, y1, rgb=frame_rgb, h=0.62, rough=0.42 if wood_door else 0.30, emit=0.0, tag=0.0)
        gx0, gy0, gx1, gy1 = x0 + 6, y0 + 6, x1 - 6, y1 - 6
        gh, gw = gy1 - gy0, gx1 - gx0
        ty = np.linspace(0.0, 1.0, gh, dtype=np.float32)[:, None]
        tx = np.linspace(0.0, 1.0, gw, dtype=np.float32)[None, :]
        # Interior depth: ceiling warm glow near top-center, shelf/counter mid silhouettes, floor lower
        shelf = 0.72 + 0.28 * np.sin(ty * 15.0) * (ty > 0.32) * (ty < 0.78)
        counter = np.where(ty > 0.76, 0.56, 1.0)
        base = np.array([0.24, 0.19, 0.14] if warm_interior else [0.16, 0.20, 0.23], dtype=np.float32)[None, None, :]
        vign = 0.68 + 0.32 * np.sin(tx * math.pi)
        self.alb[gy0:gy1, gx0:gx1] = np.clip(base * shelf[..., None] * counter[..., None] * vign[..., None], 0.04, 0.46)
        self.h[gy0:gy1, gx0:gx1] = 0.14
        self.rough[gy0:gy1, gx0:gx1] = 0.15
        # Rich night interior illumination with hanging lamp hotspot + dim lower counter
        lamp = np.exp(-((tx - 0.5) / 0.32) ** 2 - ((ty - 0.22) / 0.20) ** 2) * 0.42
        self.emit[gy0:gy1, gx0:gx1] = np.clip((0.52 + 0.30 * (1.0 - ty) + lamp) * counter * vign, 0.0, 1.0)
        self.tag[gy0:gy1, gx0:gx1] = 0.0

        # Vertical glass door mullions + handles
        mx = (gx0 + gx1) // 2
        self.fill_rect(mx - 3, gy0, mx + 3, gy1, rgb=frame_rgb, h=0.56, rough=0.42 if wood_door else 0.30, emit=0.0, tag=0.0)
        # Push/pull steel handles
        hy = gy0 + int(gh * 0.54)
        self.fill_rect(mx - 13, hy - 22, mx - 9, hy + 22, rgb=(0.74, 0.77, 0.80), h=0.68, rough=0.27, emit=0.0, tag=0.0)
        self.fill_rect(mx + 9, hy - 22, mx + 13, hy + 22, rgb=(0.74, 0.77, 0.80), h=0.68, rough=0.27, emit=0.0, tag=0.0)
        if wood_door:
            # Lower solid carved wood kick panels
            ky = gy0 + int(gh * 0.68)
            self.fill_rect(gx0, ky, gx1, gy1, rgb=(frame_rgb[0] * 1.15, frame_rgb[1] * 1.12, frame_rgb[2] * 1.10),
                           h=0.54, rough=0.45, emit=0.0, tag=0.0)
            self.fill_rect(gx0 + 10, ky + 10, mx - 12, gy1 - 10, rgb=(frame_rgb[0] * 0.82, frame_rgb[1] * 0.80, frame_rgb[2] * 0.78),
                           h=0.44, rough=0.46, emit=0.0, tag=0.0)
            self.fill_rect(mx + 12, ky + 10, gx1 - 10, gy1 - 10, rgb=(frame_rgb[0] * 0.82, frame_rgb[1] * 0.80, frame_rgb[2] * 0.78),
                           h=0.44, rough=0.46, emit=0.0, tag=0.0)
            # Upper traditional muntin bar
            self.fill_rect(gx0, gy0 + int(gh * 0.22), gx1, gy0 + int(gh * 0.22) + 5, rgb=frame_rgb, h=0.52, rough=0.44, emit=0.0, tag=0.0)
        else:
            # Upper transom + kick plate
            self.fill_rect(gx0, gy0 + int(gh * 0.18), gx1, gy0 + int(gh * 0.18) + 5, rgb=frame_rgb, h=0.54, rough=0.30, emit=0.0, tag=0.0)
            self.fill_rect(gx0, gy1 - 18, gx1, gy1, rgb=(0.56, 0.59, 0.62), h=0.58, rough=0.30, emit=0.0, tag=0.0)

    def bake_normal(self, strength: float = 4.2) -> np.ndarray:
        """Compute smooth tangent-space normal XY + height B as uint8 (S, S, 3)."""
        h = self.h
        # Wrap horizontally (continuous facade), clamp vertically (floor seam)
        hl = np.roll(h, 1, axis=1)
        hr = np.roll(h, -1, axis=1)
        hu = np.vstack([h[0:1, :], h[:-1, :]])
        hd = np.vstack([h[1:, :], h[-1:, :]])
        dx = (hr - hl) * strength
        dy = (hd - hu) * strength
        nx = -dx
        ny = dy
        nz = np.ones_like(h)
        inv = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz)
        nx = np.clip(nx * inv * 0.5 + 0.5, 0.0, 1.0)
        ny = np.clip(ny * inv * 0.5 + 0.5, 0.0, 1.0)
        hb = np.clip(h, 0.0, 1.0)
        return np.stack([nx, ny, hb], axis=-1)


def build_layers() -> list[LayerCanvas]:
    layers: list[LayerCanvas] = []

    # L00: 老城区条形釉面瓷砖商住楼 (Window left + recessed living balcony right, NO fake painted AC box!)
    c = LayerCanvas(100)
    c.paint_masonry_base((0.89, 0.90, 0.91), rough=0.72, noise_amp=0.032, tile_grid=(24, 56, 0.05, 1.15))
    # Subtle floor slab shadow band at top
    c.add_ao_grad(0, 0, S, 24, "top", 0.16)
    c.paint_window(34, 84, 224, 316, frame_rgb=(0.58, 0.62, 0.66), frame_rough=0.29, frame_tag=0.32,
                   cols=2, transom_frac=0.24, sill_rgb=(0.76, 0.76, 0.74), runoff_strength=0.24)
    # Right recessed balcony: sliding glass balcony doors + lower railing & recessed ceiling (rough=0.47 avoids micro-tile bleed)
    c.fill_rect(268, 42, 482, 466, rgb=(0.24, 0.26, 0.28), h=0.30, rough=0.47, emit=0.0, tag=0.0)
    c.add_ao_grad(268, 42, 482, 76, "top", 0.45)
    c.paint_window(276, 56, 474, 294, frame_rgb=(0.54, 0.58, 0.62), frame_rough=0.29, frame_tag=0.32,
                   cols=3, transom_frac=0.20, sill_rgb=(0.70, 0.70, 0.68), lintel_hood=False, runoff_strength=0.0)
    c.paint_balcony_railing(272, 296, 478, 448, bar_rgb=(0.36, 0.42, 0.46), bar_rough=0.30, count=12)
    c.paint_sill_runoff(268, 462, 482, depth=48, strength=0.24)
    layers.append(c)

    # L01: 老居民楼马赛克 / 红砖过渡 + 经典深酒红瓷砖腰线
    c = LayerCanvas(101)
    c.paint_masonry_base((0.86, 0.86, 0.85), rough=0.74, noise_amp=0.035, tile_grid=(44, 44, 0.05, 1.05))
    # Classic Guilin burgundy ceramic waist band at floor line
    c.fill_rect(0, 0, S, 44, rgb=(0.45, 0.20, 0.19), h=0.78, rough=0.44, emit=0.0, tag=0.0)
    c.fill_rect(0, 44, S, 50, rgb=(0.24, 0.12, 0.12), h=0.62, rough=0.46, emit=0.0, tag=0.0)
    c.add_ao_grad(0, 50, S, 76, "top", 0.22)
    c.paint_window(34, 98, 228, 344, frame_rgb=(0.25, 0.23, 0.22), frame_rough=0.31, frame_tag=0.32,
                   cols=2, transom_frac=0.24, sill_rgb=(0.74, 0.72, 0.69), runoff_strength=0.26)
    c.paint_window(284, 98, 478, 344, frame_rgb=(0.25, 0.23, 0.22), frame_rough=0.31, frame_tag=0.32,
                   cols=2, transom_frac=0.24, sill_rgb=(0.74, 0.72, 0.69), runoff_strength=0.26)
    layers.append(c)

    # L02: 80-90 年代桂林水刷石 / 水泥抹灰步梯老楼 (Window left + hollow concrete block stairwell vent right, NO fake AC!)
    c = LayerCanvas(102)
    c.paint_masonry_base((0.79, 0.77, 0.73), rough=0.88, noise_amp=0.065)
    # Recessed cement beam line & drip shadow
    c.fill_rect(0, 0, S, 18, rgb=(0.64, 0.62, 0.58), h=0.84, rough=0.88, emit=0.0, tag=0.0)
    c.add_ao_grad(0, 18, S, 52, "top", 0.24)
    c.paint_window(40, 92, 232, 336, frame_rgb=(0.42, 0.45, 0.47), frame_rough=0.32, frame_tag=0.32,
                   cols=2, transom_frac=0.26, sill_rgb=(0.68, 0.66, 0.62), runoff_strength=0.30)
    # Classic Guilin concrete breeze-block stairwell ventilation lattice
    bx0, by0, bx1, by1 = 290, 92, 470, 384
    c.fill_rect(bx0 - 6, by0 - 6, bx1 + 6, by1 + 6, rgb=(0.66, 0.64, 0.60), h=0.82, rough=0.88, emit=0.0, tag=0.0)
    c.fill_rect(bx0, by0, bx1, by1, rgb=(0.14, 0.14, 0.14), h=0.08, rough=0.90, emit=0.14, tag=0.0)
    cell_x, cell_y = 20, 22
    for gx in range(bx0, bx1 + 1, cell_x):
        c.fill_rect(gx - 3, by0, gx + 4, by1, rgb=(0.72, 0.70, 0.66), h=0.80, rough=0.88, emit=0.0, tag=0.0)
    for gy in range(by0, by1 + 1, cell_y):
        c.fill_rect(bx0, gy - 3, bx1, gy + 4, rgb=(0.72, 0.70, 0.66), h=0.80, rough=0.88, emit=0.0, tag=0.0)
    c.fill_rect(bx0 - 8, by1 + 4, bx1 + 8, by1 + 14, rgb=(0.64, 0.62, 0.58), h=0.90, rough=0.46, emit=0.0, tag=0.0)
    c.paint_sill_runoff(bx0 - 6, by1 + 14, bx1 + 6, depth=90, strength=0.28)
    layers.append(c)

    # L03: 翻新商业裙房 / 现代外墙涂料与竖向装饰柱线
    c = LayerCanvas(103)
    c.paint_masonry_base((0.91, 0.89, 0.85), rough=0.78, noise_amp=0.03)
    # Subtle recessed architectural stone-look pilasters
    for px0, px1 in ((0, 24), (244, 268), (488, 512)):
        c.fill_rect(px0, 0, px1, S, rgb=(0.82, 0.82, 0.80), h=0.82, rough=0.76, emit=0.0, tag=0.0)
        for ry in range(0, S, 32):
            c.fill_rect(px0, ry, px1, ry + 2, rgb=(0.66, 0.66, 0.65), h=0.68, rough=0.84, emit=0.0, tag=0.0)
    c.fill_rect(0, 0, S, 16, rgb=(0.78, 0.77, 0.74), h=0.85, rough=0.78, emit=0.0, tag=0.0)
    c.add_ao_grad(0, 16, S, 36, "top", 0.16)
    c.paint_window(42, 76, 224, 372, frame_rgb=(0.24, 0.26, 0.29), frame_rough=0.30, frame_tag=0.32,
                   cols=2, transom_frac=0.22, sill_rgb=(0.80, 0.79, 0.76), runoff_strength=0.14)
    c.paint_window(288, 76, 470, 372, frame_rgb=(0.24, 0.26, 0.29), frame_rough=0.30, frame_tag=0.32,
                   cols=2, transom_frac=0.22, sill_rgb=(0.80, 0.79, 0.76), runoff_strength=0.14)
    layers.append(c)

    # L04: 现代干挂石材 + 蓝灰低辐射玻璃幕墙 + 铝合金检修百叶
    c = LayerCanvas(104)
    c.paint_masonry_base((0.84, 0.83, 0.79), rough=0.62, noise_amp=0.035, tile_grid=(4, 5, 0.22, 2.2))
    c.paint_window(16, 56, 496, 356, frame_rgb=(0.30, 0.34, 0.38), frame_rough=0.28, frame_tag=0.0,
                   glass_rgb=(0.10, 0.20, 0.27), cols=4, transom_frac=0.26, outer_w=7, mullion_w=5,
                   sill_rgb=(0.72, 0.72, 0.70), lintel_hood=False, runoff_strength=0.08)
    # Recessed brushed-aluminum mechanical louver band below curtain glass
    lx0, ly0, lx1, ly1 = 22, 382, 490, 476
    c.fill_rect(lx0 - 4, ly0 - 4, lx1 + 4, ly1 + 4, rgb=(0.38, 0.40, 0.42), h=0.66, rough=0.32, emit=0.0, tag=0.0)
    c.fill_rect(lx0, ly0, lx1, ly1, rgb=(0.18, 0.20, 0.22), h=0.22, rough=0.60, emit=0.0, tag=0.0)
    for ly in range(ly0 + 4, ly1 - 2, 10):
        c.fill_rect(lx0 + 2, ly, lx1 - 2, ly + 5, rgb=(0.64, 0.66, 0.68), h=0.72, rough=0.30, emit=0.0, tag=0.0)
    layers.append(c)

    # L05: 东西巷 / 桂北民居青砖灰瓦立面 (Upper plaster/blue-brick + lower blue-brick dado + traditional wood lattice windows!)
    c = LayerCanvas(105)
    c.paint_masonry_base((0.89, 0.87, 0.82), rough=0.86, noise_amp=0.05)
    # Upper grey-brick corbel cornice band
    c.fill_rect(0, 0, S, 36, rgb=(0.42, 0.45, 0.47), h=0.88, rough=0.46, emit=0.0, tag=0.0)
    for cx in range(0, S, 24):
        c.fill_rect(cx, 0, cx + 2, 36, rgb=(0.28, 0.30, 0.32), h=0.70, rough=0.46, emit=0.0, tag=0.0)
    c.add_ao_grad(0, 36, S, 72, "top", 0.24)
    # Lower blue-brick dado wainscot (y=348..512) with stone coping molding
    c.fill_rect(0, 336, S, 348, rgb=(0.56, 0.58, 0.59), h=0.88, rough=0.46, emit=0.0, tag=0.0)
    # Paint Qingzhuan blue-brick running bond into dado
    yy = np.arange(348, S, dtype=np.float32)[:, None]
    xx = np.arange(S, dtype=np.float32)[None, :]
    cw, ch = S / 8.0, 16.0
    ri = ((yy - 348) // ch).astype(np.int64)
    xs = (xx + (ri & 1) * (cw * 0.5)) % S
    ci = (xs // cw).astype(np.int64)
    fx = np.minimum(xs % cw, cw - (xs % cw))
    fy = np.minimum((yy - 348) % ch, ch - ((yy - 348) % ch))
    mortar = np.clip(1.0 - np.minimum(fx / 2.2, fy / 1.8), 0.0, 1.0)
    jit = (((ci * 374761393) ^ (ri * 668265263) ^ 991) & 255) / 255.0
    brick_rgb = np.array([0.44, 0.47, 0.49], dtype=np.float32)[None, None, :] * (0.94 + jit[..., None] * 0.10)
    mort_rgb = np.array([0.56, 0.56, 0.54], dtype=np.float32)[None, None, :]
    c.alb[348:S, :] = brick_rgb * (1.0 - mortar[..., None] * 0.30) + mort_rgb * (mortar[..., None] * 0.30)
    c.h[348:S, :] = 0.74 - mortar * 0.04
    c.rough[348:S, :] = 0.88 + mortar * 0.04
    # Center brick pilaster divider
    c.fill_rect(248, 36, 264, 336, rgb=(0.50, 0.52, 0.54), h=0.82, rough=0.86, emit=0.0, tag=0.0)
    # Authentic carved walnut/redwood Guilin wood lattice windows
    c.paint_window(52, 96, 218, 322, frame_rgb=(0.30, 0.17, 0.11), frame_rough=0.45, frame_tag=0.0,
                   glass_rgb=(0.12, 0.14, 0.15), cols=2, transom_frac=0.22, outer_w=9, mullion_w=5,
                   sill_rgb=(0.56, 0.57, 0.58), wood_lattice=True, runoff_strength=0.20)
    c.paint_window(294, 96, 460, 322, frame_rgb=(0.30, 0.17, 0.11), frame_rough=0.45, frame_tag=0.0,
                   glass_rgb=(0.12, 0.14, 0.15), cols=2, transom_frac=0.22, outer_w=9, mullion_w=5,
                   sill_rgb=(0.56, 0.57, 0.58), wood_lattice=True, runoff_strength=0.20)
    layers.append(c)

    # L06: 单位 / 学校 / 医院公建楼 (Cement plaster + continuous horizontal sunshade ledges + white uPVC/alu windows)
    c = LayerCanvas(106)
    c.paint_masonry_base((0.86, 0.86, 0.83), rough=0.85, noise_amp=0.045)
    # Continuous projecting concrete sunshade eyebrow (top) & sill ledge (bottom)
    c.fill_rect(0, 52, S, 76, rgb=(0.76, 0.76, 0.73), h=0.92, rough=0.46, emit=0.0, tag=0.0)
    c.add_ao_grad(0, 76, S, 102, "top", 0.28)
    c.paint_window(26, 82, 238, 344, frame_rgb=(0.78, 0.80, 0.82), frame_rough=0.40, frame_tag=0.32,
                   cols=3, transom_frac=0.24, sill_rgb=(0.76, 0.76, 0.73), lintel_hood=False, runoff_strength=0.18)
    c.paint_window(274, 82, 486, 344, frame_rgb=(0.78, 0.80, 0.82), frame_rough=0.40, frame_tag=0.32,
                   cols=3, transom_frac=0.24, sill_rgb=(0.76, 0.76, 0.73), lintel_hood=False, runoff_strength=0.18)
    c.fill_rect(0, 344, S, 362, rgb=(0.76, 0.76, 0.73), h=0.90, rough=0.46, emit=0.0, tag=0.0)
    c.paint_sill_runoff(0, 362, S, depth=72, strength=0.16)
    layers.append(c)

    # L07: 现代暖米真石漆住宅 (Stone-coat paint + glass-balustrade balcony + modern AC louver niche)
    c = LayerCanvas(107)
    c.paint_masonry_base((0.89, 0.84, 0.76), rough=0.76, noise_amp=0.032)
    # Horizontal stone-coat score joints
    for sy in (14, 180, 346):
        c.fill_rect(0, sy, S, sy + 3, rgb=(0.68, 0.63, 0.56), h=0.60, rough=0.84, emit=0.0, tag=0.0)
    # Left modern balcony (rough=0.47 keeps interior recess free of outer stone-coat tiling)
    c.fill_rect(22, 46, 272, 466, rgb=(0.26, 0.25, 0.24), h=0.28, rough=0.47, emit=0.0, tag=0.0)
    c.add_ao_grad(22, 46, 272, 74, "top", 0.36)
    c.paint_window(30, 58, 264, 304, frame_rgb=(0.30, 0.28, 0.27), frame_rough=0.29, frame_tag=0.32,
                   cols=3, transom_frac=0.18, sill_rgb=(0.74, 0.70, 0.64), lintel_hood=False, runoff_strength=0.0)
    c.paint_balcony_railing(26, 306, 268, 452, bar_rgb=(0.34, 0.36, 0.39), bar_rough=0.29, count=11)
    # Right bedroom window + recessed aluminum louver AC grille
    c.paint_window(304, 88, 482, 276, frame_rgb=(0.30, 0.28, 0.27), frame_rough=0.29, frame_tag=0.32,
                   cols=2, transom_frac=0.24, sill_rgb=(0.78, 0.73, 0.66), runoff_strength=0.12)
    ax0, ay0, ax1, ay1 = 312, 314, 474, 450
    c.fill_rect(ax0 - 4, ay0 - 4, ax1 + 4, ay1 + 4, rgb=(0.56, 0.52, 0.47), h=0.72, rough=0.36, emit=0.0, tag=0.0)
    c.fill_rect(ax0, ay0, ax1, ay1, rgb=(0.18, 0.17, 0.16), h=0.22, rough=0.78, emit=0.0, tag=0.0)
    for ly in range(ay0 + 5, ay1 - 3, 11):
        c.fill_rect(ax0 + 2, ly, ax1 - 2, ly + 5, rgb=(0.60, 0.54, 0.47), h=0.74, rough=0.32, emit=0.0, tag=0.0)
    layers.append(c)

    # L08: 1F 临街现代玻璃橱窗商铺 (Clean fascia mount band + granite piers + double showcase glazing)
    c = LayerCanvas(108)
    c.paint_masonry_base((0.83, 0.82, 0.79), rough=0.72, noise_amp=0.03, tile_grid=(12, 24, 0.14, 1.5))
    # Clean top fascia mounting zone (y=0..118)
    c.fill_rect(0, 0, S, 114, rgb=(0.80, 0.80, 0.78), h=0.80, rough=0.76, emit=0.0, tag=0.0)
    c.fill_rect(0, 114, S, 122, rgb=(0.50, 0.50, 0.50), h=0.88, rough=0.44, emit=0.0, tag=0.0)
    c.add_ao_grad(0, 122, S, 140, "top", 0.25)
    c.paint_shop_window(24, 130, 240, 488, frame_rgb=(0.22, 0.24, 0.26), warm_interior=True)
    c.paint_shop_window(272, 130, 488, 488, frame_rgb=(0.22, 0.24, 0.26), warm_interior=False)
    # Dark granite ground plinth
    c.fill_rect(0, 488, S, S, rgb=(0.36, 0.37, 0.38), h=0.82, rough=0.46, emit=0.0, tag=0.0)
    layers.append(c)

    # L09: 1F 桂林老街镀锌卷闸门商铺 (Left full corrugated rolling shutter + right half-raised shutter & open glass door)
    c = LayerCanvas(109)
    c.paint_masonry_base((0.82, 0.83, 0.84), rough=0.74, noise_amp=0.04, tile_grid=(20, 48, 0.14, 1.25))
    c.fill_rect(0, 0, S, 116, rgb=(0.76, 0.78, 0.80), h=0.80, rough=0.78, emit=0.0, tag=0.0)
    c.fill_rect(0, 116, S, 124, rgb=(0.48, 0.50, 0.53), h=0.88, rough=0.45, emit=0.0, tag=0.0)
    # Left bay: closed galvanized rolling shutter
    c.paint_rolling_shutter(24, 140, 240, 496, slat_rgb=(0.50, 0.54, 0.59), closed_bottom=True)
    # Right bay: half-open shutter over warm glazed shopfront
    c.paint_shop_window(272, 246, 488, 492, frame_rgb=(0.26, 0.28, 0.30), warm_interior=True)
    c.paint_rolling_shutter(272, 140, 488, 250, slat_rgb=(0.54, 0.57, 0.60), closed_bottom=False)
    c.fill_rect(0, 492, S, S, rgb=(0.38, 0.39, 0.40), h=0.80, rough=0.84, emit=0.0, tag=0.0)
    layers.append(c)

    # L10: 1F 正阳/东西巷深木构骑楼商铺 (Qingzhuan stone piers + dark hardwood folding shop doors)
    c = LayerCanvas(110)
    c.paint_masonry_base((0.81, 0.79, 0.74), rough=0.84, noise_amp=0.045, brick_bond=(8, 28, (0.68, 0.66, 0.62), 0.16))
    c.fill_rect(0, 0, S, 114, rgb=(0.78, 0.76, 0.71), h=0.80, rough=0.82, emit=0.0, tag=0.0)
    c.fill_rect(0, 114, S, 126, rgb=(0.30, 0.19, 0.13), h=0.88, rough=0.45, emit=0.0, tag=0.0)
    c.paint_shop_window(26, 132, 240, 488, frame_rgb=(0.29, 0.17, 0.11), warm_interior=True, wood_door=True)
    c.paint_shop_window(272, 132, 486, 488, frame_rgb=(0.29, 0.17, 0.11), warm_interior=True, wood_door=True)
    c.fill_rect(0, 488, S, S, rgb=(0.44, 0.45, 0.46), h=0.84, rough=0.46, emit=0.0, tag=0.0)
    layers.append(c)

    # L11: 1F 老城区便民小店/粉店 (Strip-tile piers + silver aluminum sliding doors + shutter box + lower kick panel)
    c = LayerCanvas(111)
    c.paint_masonry_base((0.85, 0.83, 0.79), rough=0.76, noise_amp=0.045, tile_grid=(18, 44, 0.15, 1.3))
    c.fill_rect(0, 0, S, 116, rgb=(0.79, 0.77, 0.73), h=0.80, rough=0.80, emit=0.0, tag=0.0)
    # Exposed silver roller shutter boxes above both shop doors
    c.fill_rect(22, 120, 242, 144, rgb=(0.64, 0.66, 0.68), h=0.90, rough=0.31, emit=0.0, tag=0.0)
    c.fill_rect(270, 120, 490, 144, rgb=(0.64, 0.66, 0.68), h=0.90, rough=0.31, emit=0.0, tag=0.0)
    c.paint_shop_window(24, 146, 240, 490, frame_rgb=(0.66, 0.69, 0.72), warm_interior=True)
    c.paint_shop_window(272, 146, 488, 490, frame_rgb=(0.66, 0.69, 0.72), warm_interior=True)
    # Brushed steel/frosted lower splash panels characteristic of Guilin rice-noodle shops
    for x0, x1 in ((32, 232), (280, 480)):
        c.fill_rect(x0, 384, x1, 482, rgb=(0.54, 0.49, 0.44), h=0.46, rough=0.38, emit=0.04, tag=0.0)
        c.fill_rect(x0, 382, x1, 387, rgb=(0.72, 0.74, 0.76), h=0.60, rough=0.29, emit=0.0, tag=0.0)
    c.fill_rect(0, 490, S, S, rgb=(0.40, 0.40, 0.39), h=0.82, rough=0.86, emit=0.0, tag=0.0)
    layers.append(c)

    assert len(layers) == LAYERS
    return layers


def smoothstep_np(edge0: float, edge1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - edge0) / (edge1 - edge0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def bake_periodic_normal(h: np.ndarray, strength: float) -> np.ndarray:
    """Periodic 3x3 Sobel normal XY + height B as float32 (M, M, 3) in [0..1]."""
    tl = np.roll(np.roll(h, 1, axis=0), 1, axis=1)
    t = np.roll(h, 1, axis=0)
    tr = np.roll(np.roll(h, 1, axis=0), -1, axis=1)
    l = np.roll(h, 1, axis=1)
    r = np.roll(h, -1, axis=1)
    bl = np.roll(np.roll(h, -1, axis=0), 1, axis=1)
    b = np.roll(h, -1, axis=0)
    br = np.roll(np.roll(h, -1, axis=0), -1, axis=1)
    dx = (tr + 2.0 * r + br) - (tl + 2.0 * l + bl)
    dy = (bl + 2.0 * b + br) - (tl + 2.0 * t + tr)
    nx = -dx * strength
    ny = dy * strength
    nz = np.ones_like(h)
    inv = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz)
    return np.stack([
        np.clip(nx * inv * 0.5 + 0.5, 0.0, 1.0),
        np.clip(ny * inv * 0.5 + 0.5, 0.0, 1.0),
        np.clip(h, 0.0, 1.0),
    ], axis=-1)


def build_wall_micro_layers(M: int = 256) -> tuple[np.ndarray, np.ndarray]:
    """
    Offline NumPy synthesis of 8 seamless tileable high-density architectural wall micro-PBR layers:
      0: 青砖砌筑 (Guilin blue-grey brick, running bond, lime mortar)
      1: 红砖砌筑 (Weathered kiln red brick, cement mortar & subtle efflorescence)
      2: 水刷石   (High-density washed river-pebble aggregate + recessed panel groove)
      3: 条形瓷砖 (200x50mm glazed ceramic strip tiles)
      4: 马赛克   (24x24 dense square mosaic tiles w/ occasional aged patch)
      5: 水泥抹灰 (Troweled cement plaster w/ sand grit & hairline weathering crack)
      6: 外墙涂料 (Architectural stone-coat / roller paint w/ horizontal panel score)
      7: 干挂石材 (Dry-hung granite/limestone slabs w/ chamfered joints & mica flecks)
    Returns (alb_strip uint8 [8*M, M, 3], nrm_strip uint8 [8*M, M, 3]).
    Albedo encodes multiplicative tint centered at 0.5 (shader decodes tex.rgb * 2.0).
    """
    yy = np.linspace(0.0, 1.0, M, endpoint=False, dtype=np.float32)[:, None]
    xx = np.linspace(0.0, 1.0, M, endpoint=False, dtype=np.float32)[None, :]
    alb_strip = np.zeros((M * 8, M, 3), dtype=np.uint8)
    nrm_strip = np.zeros((M * 8, M, 3), dtype=np.uint8)

    def store(idx: int, mul_rgb: np.ndarray, h: np.ndarray, nrm_strength: float):
        y0, y1 = idx * M, (idx + 1) * M
        alb_strip[y0:y1] = np.clip(mul_rgb * 0.5 * 255.0 + 0.5, 0, 255).astype(np.uint8)
        nrm_strip[y0:y1] = np.clip(bake_periodic_normal(h, nrm_strength) * 255.0 + 0.5, 0, 255).astype(np.uint8)

    # 0 & 1: 青砖 & 红砖 (6 cols x 18 rows running bond)
    for idx, is_red in ((0, False), (1, True)):
        seed = 211 if is_red else 107
        cols, rows = 6, 18
        rf = yy * rows
        row = np.floor(rf).astype(np.int64)
        fy = rf - row
        stagger = (row & 1) * 0.5
        cf = xx * cols + stagger
        col = np.floor(cf).astype(np.int64) % cols
        fx = cf - np.floor(cf)

        wob_x = (fbm2d(M, M, seed + 5, (16, 32)) - 0.5) * 0.022
        wob_y = (fbm2d(M, M, seed + 9, (16, 32)) - 0.5) * 0.055
        jx = np.minimum(fx, 1.0 - fx) + wob_x
        jy = np.minimum(fy, 1.0 - fy) + wob_y
        bmask = smoothstep_np(0.020, 0.054, jx) * smoothstep_np(0.072, 0.165, jy)

        c1 = (((col * 374761393) ^ (row * 668265263) ^ (seed * 1442695041)) & 1023) / 1023.0
        c2 = (((col * 668265263) ^ (row * 1274126177) ^ ((seed + 41) * 374761393)) & 1023) / 1023.0
        grain = fbm2d(M, M, seed + 13, (16, 32, 64))
        pore = fbm2d(M, M, seed + 29, (64,))

        if is_red:
            kiln = 0.78 + c1 * 0.36
            salt = np.where(c2 > 0.88, np.maximum(0.0, grain - 0.44) * 0.34, 0.0)
            br = kiln * (1.18 + (c2 - 0.5) * 0.14) + salt
            bg = kiln * (0.74 + (c2 - 0.5) * 0.10) + salt * 0.95
            bb = kiln * (0.60 + (c2 - 0.5) * 0.08) + salt * 0.90
            m_tone = 0.76 + grain * 0.16
            m_rgb = np.stack([m_tone * 1.02, m_tone * 1.00, m_tone * 0.95], axis=-1)
        else:
            kiln = 0.72 + c1 * 0.38
            cool = (c2 - 0.5) * 0.12
            br = kiln * (0.93 - cool * 0.6)
            bg = kiln * (0.96 - cool * 0.1)
            bb = kiln * (1.04 + cool * 0.7)
            m_tone = 0.96 + grain * 0.18  # Authentic pale lime mortar joints for Guilin Qingzhuan!
            m_rgb = np.stack([m_tone * 1.02, m_tone * 1.00, m_tone * 0.95], axis=-1)

        svar = 0.89 + grain * 0.20 - np.where(pore < 0.18, 0.09, 0.0)
        b_rgb = np.stack([br * svar, bg * svar, bb * svar], axis=-1)
        mul = m_rgb * (1.0 - bmask[..., None]) + b_rgb * bmask[..., None]
        h = 0.16 + (0.48 + (c1 - 0.5) * 0.14 + (grain - 0.5) * 0.18 - np.where(pore < 0.16, 0.10, 0.0)) * bmask
        store(idx, mul, h, 2.7 if is_red else 2.9)

    # 2: 水刷石 (Vectorized periodic Voronoi 32x32 pebbles + recessed divider groove)
    cells = 32
    rng = np.random.default_rng(317)
    px_grid = rng.uniform(0.16, 0.84, (cells, cells)).astype(np.float32)
    py_grid = rng.uniform(0.16, 0.84, (cells, cells)).astype(np.float32)
    id1_grid = rng.random((cells, cells)).astype(np.float32)
    id2_grid = rng.random((cells, cells)).astype(np.float32)
    gx = xx * cells
    gy = yy * cells
    ix = np.floor(gx).astype(np.int32)
    iy = np.floor(gy).astype(np.int32)
    d1 = np.full((M, M), 9.0, dtype=np.float32)
    d2 = np.full((M, M), 9.0, dtype=np.float32)
    id1 = np.zeros((M, M), dtype=np.float32)
    id2 = np.zeros((M, M), dtype=np.float32)
    for oy in (-1, 0, 1):
        ny = (iy + oy) % cells
        for ox in (-1, 0, 1):
            nx = (ix + ox) % cells
            cx = (ix + ox) + px_grid[ny, nx]
            cy = (iy + oy) + py_grid[ny, nx]
            dist = np.hypot(gx - cx, gy - cy)
            better1 = dist < d1
            d2 = np.where(better1, d1, np.minimum(d2, dist))
            id1 = np.where(better1, id1_grid[ny, nx], id1)
            id2 = np.where(better1, id2_grid[ny, nx], id2)
            d1 = np.where(better1, dist, d1)
    pmask = smoothstep_np(0.47, 0.28, d1) * smoothstep_np(0.0, 0.20, d2 - d1)
    dome = np.sqrt(np.maximum(0.0, 1.0 - np.clip(d1 / 0.48, 0.0, 1.0) ** 2))
    fine = fbm2d(M, M, 325, (32, 64))
    sr = np.where(id1 < 0.22, 0.56, np.where(id1 < 0.56, 0.90, np.where(id1 < 0.82, 1.15, 1.00))) * (0.90 + id2 * 0.20)
    sg = np.where(id1 < 0.22, 0.57, np.where(id1 < 0.56, 0.89, np.where(id1 < 0.82, 1.14, 0.92))) * (0.90 + id2 * 0.20)
    sb = np.where(id1 < 0.22, 0.59, np.where(id1 < 0.56, 0.85, np.where(id1 < 0.82, 1.10, 0.78))) * (0.90 + id2 * 0.20)
    mat_c = 0.68 + fine * 0.12
    mul = np.stack([
        mat_c + (sr - mat_c) * pmask,
        mat_c * 0.99 + (sg - mat_c * 0.99) * pmask,
        mat_c * 0.96 + (sb - mat_c * 0.96) * pmask,
    ], axis=-1)
    h = 0.18 + dome * 0.68 * pmask + fine * 0.08
    # Washstone recessed cement panel divider strip
    groove = np.minimum(np.minimum(np.minimum(yy, 1.0 - yy), np.abs(yy - 0.5)), np.minimum(xx, 1.0 - xx))
    gm = smoothstep_np(0.0, 0.015, groove)
    mul = 0.62 * (1.0 - gm[..., None]) + mul * gm[..., None]
    h = 0.12 * (1.0 - gm) + h * gm
    store(2, mul, h, 3.2)

    # 3: 条形釉面瓷砖 (6 cols x 24 rows, 200x50mm)
    cols, rows = 6, 24
    rf = yy * rows
    row = np.floor(rf).astype(np.int64)
    fy = rf - row
    cf = xx * cols + (row & 1) * 0.5
    col = np.floor(cf).astype(np.int64) % cols
    fx = cf - np.floor(cf)
    jx = np.minimum(fx, 1.0 - fx)
    jy = np.minimum(fy, 1.0 - fy)
    tmask = smoothstep_np(0.018, 0.040, jx) * smoothstep_np(0.068, 0.135, jy)
    r1 = (((col * 374761393) ^ (row * 668265263) ^ 41999) & 1023) / 1023.0
    r2 = (((col * 668265263) ^ (row * 1274126177) ^ 99419) & 1023) / 1023.0
    g_n = fbm2d(M, M, 431, (16, 48))
    base = (0.94 + r1 * 0.13) * np.where(r2 > 0.93, 0.87, 1.0)
    grout = 0.60 + g_n * 0.12
    mul = np.stack([
        grout + (base * (1.0 + (r2 - 0.5) * 0.04) - grout) * tmask,
        grout * 0.99 + (base * (1.0 + (r2 - 0.5) * 0.02) - grout * 0.99) * tmask,
        grout * 0.96 + (base * (1.01 - (r2 - 0.5) * 0.03) - grout * 0.96) * tmask,
    ], axis=-1)
    bevel = np.minimum(1.0, jx / 0.06) * np.minimum(1.0, jy / 0.22)
    h = 0.18 + (0.64 + bevel * 0.12 + (g_n - 0.5) * 0.04) * tmask
    store(3, mul, h, 2.4)

    # 4: 马赛克小方砖 (24x24 dense square mosaic)
    n = 24
    rf, cf = yy * n, xx * n
    row, col = np.floor(rf).astype(np.int64), np.floor(cf).astype(np.int64)
    fy, fx = rf - row, cf - col
    jx, jy = np.minimum(fx, 1.0 - fx), np.minimum(fy, 1.0 - fy)
    tmask = smoothstep_np(0.065, 0.140, jx) * smoothstep_np(0.065, 0.140, jy)
    r1 = (((col * 374761393) ^ (row * 668265263) ^ 52333) & 1023) / 1023.0
    r2 = (((col * 668265263) ^ (row * 1274126177) ^ 88523) & 1023) / 1023.0
    missing = r2 > 0.985
    vtone = np.where(missing, 0.66, 0.87 + r1 * 0.23)
    tint = np.where(missing, 0.0, (r2 - 0.5) * 0.10)
    grout = 0.58 + fbm2d(M, M, 541, (32, 64)) * 0.12
    mul = np.stack([
        grout + (vtone * (1.0 + tint) - grout) * tmask,
        grout * 0.99 + (vtone * (1.0 + tint * 0.3) - grout * 0.99) * tmask,
        grout * 0.96 + (vtone * (1.0 - tint * 0.7) - grout * 0.96) * tmask,
    ], axis=-1)
    pillow = 1.0 - ((fx - 0.5) ** 2 + (fy - 0.5) ** 2) * 0.65
    h_tile = np.where(missing, 0.26, 0.66 + pillow * 0.18)
    h = 0.18 + (h_tile - 0.18) * tmask
    store(4, mul, h, 2.6)

    # 5: 水泥抹灰 (Troweled cement plaster + sand grit + hairline weathering crack)
    macro = fbm2d(M, M, 631, (4, 8, 16))
    mid = fbm2d(M, M, 647, (16, 32, 64))
    sand = fbm2d(M, M, 671, (64,))
    arc = np.sin((xx * 3.0 + yy * 2.0 + macro * 1.4) * 2.0 * math.pi) * 0.5 + 0.5
    crack_f = fbm2d(M, M, 709, (6, 12, 24))
    crack = smoothstep_np(0.012, 0.0, np.abs(crack_f - 0.5)) * smoothstep_np(0.35, 0.62, macro)
    tone = 0.87 + macro * 0.18 + (mid - 0.5) * 0.09 + (sand - 0.5) * 0.06 - crack * 0.28
    mul = np.stack([tone * 1.01, tone, tone * 0.97], axis=-1)
    h = 0.46 + (mid - 0.5) * 0.22 + (arc - 0.5) * 0.10 + (sand - 0.5) * 0.15 - crack * 0.35
    store(5, mul, h, 2.3)

    # 6: 外墙涂料 / 真石漆 (Fine stone-coat flecks + horizontal score joints)
    broad = fbm2d(M, M, 739, (6, 12))
    roller = fbm2d(M, M, 757, (32, 64))
    fleck = fbm2d(M, M, 787, (64,))
    gv = np.minimum(np.minimum(yy, 1.0 - yy), np.abs(yy - 0.5))
    gu = np.minimum(xx, 1.0 - xx)
    lmask = np.minimum(smoothstep_np(0.0, 0.011, gv), smoothstep_np(0.0, 0.008, gu))
    fshift = np.where(fleck > 0.84, 0.06, np.where(fleck < 0.14, -0.07, 0.0))
    base = 0.95 + (broad - 0.5) * 0.07 + (roller - 0.5) * 0.06 + fshift
    mul = np.stack([
        0.72 + (base * 1.01 - 0.72) * lmask,
        0.72 + (base - 0.72) * lmask,
        0.72 + (base * 0.98 - 0.72) * lmask,
    ], axis=-1)
    h = 0.22 + (0.42 + (roller - 0.5) * 0.18 + (fleck - 0.5) * 0.14) * lmask
    store(6, mul, h, 2.0)

    # 7: 干挂石材 (3 cols x 4 rows ashlar slabs w/ chamfered joints + granite mica flecks)
    cols, rows = 3, 4
    rf, cf = yy * rows, xx * cols
    row, col = np.floor(rf).astype(np.int64), np.floor(cf).astype(np.int64)
    fy, fx = rf - row, cf - col
    jx, jy = np.minimum(fx, 1.0 - fx), np.minimum(fy, 1.0 - fy)
    seam = np.minimum(smoothstep_np(0.010, 0.028, jx), smoothstep_np(0.012, 0.034, jy))
    c1 = (((col * 374761393) ^ (row * 668265263) ^ 85311) & 1023) / 1023.0
    c2 = (((col * 668265263) ^ (row * 1274126177) ^ 99853) & 1023) / 1023.0
    vein = fbm2d(M, M, 863, (8, 16, 32))
    crystal = fbm2d(M, M, 887, (64,))
    slab = 0.91 + c1 * 0.14 + (vein - 0.5) * 0.10 + np.where(crystal > 0.82, 0.05, np.where(crystal < 0.15, -0.06, 0.0))
    mul = np.stack([
        0.42 + (slab * (1.01 + (c2 - 0.5) * 0.03) - 0.42) * seam,
        0.42 + (slab - 0.42) * seam,
        0.42 + (slab * (0.98 - (c2 - 0.5) * 0.03) - 0.42) * seam,
    ], axis=-1)
    h = 0.14 + (0.68 + (vein - 0.5) * 0.08 + (crystal - 0.5) * 0.06) * seam
    store(7, mul, h, 2.5)

    return alb_strip, nrm_strip


def main():
    layers = build_layers()
    alb_strip = np.zeros((S * LAYERS, S, 3), dtype=np.uint8)
    nrm_strip = np.zeros((S * LAYERS, S, 3), dtype=np.uint8)
    prp_strip = np.zeros((S * LAYERS, S, 3), dtype=np.uint8)

    for i, c in enumerate(layers):
        y0, y1 = i * S, (i + 1) * S
        alb_strip[y0:y1] = np.clip(c.alb * 255.0 + 0.5, 0, 255).astype(np.uint8)
        nrm_strip[y0:y1] = np.clip(c.bake_normal(4.4) * 255.0 + 0.5, 0, 255).astype(np.uint8)
        prp = np.stack([c.rough, c.emit, c.tag], axis=-1)
        prp_strip[y0:y1] = np.clip(prp * 255.0 + 0.5, 0, 255).astype(np.uint8)

    micro_alb, micro_nrm = build_wall_micro_layers(256)

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    Image.fromarray(alb_strip).save(OUT_DIR / "facade-albedo.webp", quality=92, method=6)
    Image.fromarray(nrm_strip).save(OUT_DIR / "facade-normh.png", optimize=True)
    Image.fromarray(prp_strip).save(OUT_DIR / "facade-props.png", optimize=True)
    Image.fromarray(micro_alb).save(OUT_DIR / "wall-micro-alb.webp", quality=92, method=6)
    Image.fromarray(micro_nrm).save(OUT_DIR / "wall-micro-nrm.png", optimize=True)
    print(f"Generated 12-layer facade strips + 8-layer wall micro-PBR strips in {OUT_DIR}")
    for fn in ("facade-albedo.webp", "facade-normh.png", "facade-props.png", "wall-micro-alb.webp", "wall-micro-nrm.png"):
        sz = (OUT_DIR / fn).stat().st_size // 1024
        print(f"  {fn}: {sz} KB")


if __name__ == "__main__":
    main()
