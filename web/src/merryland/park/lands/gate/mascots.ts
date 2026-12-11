/**
 * 正门吉祥物群雕总装（照 gatestone_01）：深蓝立体云形牌（左橙太阳、中银框 5A 证书牌、右粉星 + 白鸽、底绿波线）
 * + 蓝河马 + 粉河马 + 薄荷绿恐龙。全部进 solid.gate / sign 已有桶，不涨 DC。
 */
import * as THREE from "three";
import { atlasGeo, type Kit } from "../../kits/legacy.ts";
import { slabGeo, sweep } from "../../kits/plush.ts";
import { blueHippo } from "./mascot-blue.ts";
import { dinoClimber } from "./mascot-dino.ts";
import { BOARD_FRONT, INK, LAYOUT, WHITE, seg } from "./mascot-parts.ts";
import { pinkHippo } from "./mascot-pink.ts";

const BOARD = 0x2a4aa6;
const SUN_RAY = 0xffbe2e;
const SUN_RING = 0xf0701c;
const SUN_CORE = 0xffa726;
const STAR = 0xf38bb5;
const WAVE = 0x3fa84a;
const SILVER = 0xc3c7ce;

/** 云形轮廓：圆角主体 ∪ 一圈云瓣（右上大瓣、左下鼓包），自板心按方位采样。 */
function cloudOutline(n: number): THREE.Vector2[] {
  const { w, h } = LAYOUT.board;
  const a = w / 2 - 0.28;
  const b = h / 2 - 0.22;
  const lobes: readonly [number, number, number][] = [
    [-1.22, 0.55, 0.42],
    [-0.48, 0.72, 0.38],
    [0.28, 0.7, 0.4],
    [1.02, 0.6, 0.5],
    [1.42, 0.05, 0.36],
    [1.12, -0.66, 0.34],
    [0.32, -0.78, 0.3],
    [-0.5, -0.78, 0.32],
    [-1.3, -0.5, 0.42],
    [-1.48, 0.08, 0.36],
  ];
  const out: THREE.Vector2[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const dx = Math.cos(t);
    const dy = Math.sin(t);
    let r = Math.pow(
      Math.pow(Math.abs(dx) / a, 4) + Math.pow(Math.abs(dy) / b, 4),
      -0.25,
    );
    for (const [cx, cy, cr] of lobes) {
      const pd = cx * dx + cy * dy;
      const disc = pd * pd - (cx * cx + cy * cy - cr * cr);
      if (disc > 0) r = Math.max(r, pd + Math.sqrt(disc));
    }
    out.push(new THREE.Vector2(dx * r, dy * r));
  }
  return out;
}

/** 五角星轮廓。 */
function starOutline(ro: number, ri: number): THREE.Vector2[] {
  const out: THREE.Vector2[] = [];
  for (let i = 0; i < 10; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? ro : ri;
    out.push(new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r));
  }
  return out;
}

/** 太阳光芒轮廓（圆齿）。 */
function burstOutline(n: number, ro: number, ri: number): THREE.Vector2[] {
  const out: THREE.Vector2[] = [];
  for (let i = 0; i < n * 4; i++) {
    const a = (i / (n * 4)) * Math.PI * 2;
    const r = ri + (ro - ri) * Math.pow(Math.abs(Math.cos((a * n) / 2)), 3);
    out.push(new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r));
  }
  return out;
}

/** 深蓝立体云牌 + 牌面浮雕（k / sk 为景石局部系）。 */
function cloudBoard(k: Kit, sk: Kit, D: boolean): void {
  const B = LAYOUT.board;
  const kb = k.at(B.x, B.y, B.z, 0, B.rx, B.rz);
  const sb = sk.at(B.x, B.y, B.z, 0, B.rx, B.rz);
  kb.geo(
    BOARD,
    slabGeo(cloudOutline(D ? 180 : 96), B.depth, B.bevel, D ? 3 : 2),
  );
  const F = BOARD_FRONT;
  // 左：橙色太阳（黄橙光芒 + 橙环 + 橙心）
  kb.geo(
    SUN_RAY,
    slabGeo(burstOutline(14, 0.38, 0.29), 0.03, 0, 1),
    -1.12,
    0.22,
    F + 0.015,
  );
  kb.cyl(
    SUN_RING,
    0.25,
    0.25,
    0.04,
    D ? 32 : 18,
    -1.12,
    0.22,
    F + 0.02,
    0,
    Math.PI / 2,
  );
  kb.cyl(
    SUN_CORE,
    0.18,
    0.18,
    0.05,
    D ? 28 : 16,
    -1.12,
    0.22,
    F + 0.025,
    0,
    Math.PI / 2,
  );
  // 中：银框白底 5A 证书牌（银色背板 + 凸框 + 证书面贴花）
  const cx = -0.04;
  const cy = -0.06;
  const CW = 1.3;
  const CH = 0.9;
  kb.box(SILVER, CW + 0.16, CH + 0.16, 0.05, cx, cy, F + 0.025);
  for (const [x, y, w, h] of [
    [cx, cy + CH / 2 + 0.05, CW + 0.16, 0.06],
    [cx, cy - CH / 2 - 0.05, CW + 0.16, 0.06],
    [cx - CW / 2 - 0.05, cy, 0.06, CH + 0.04],
    [cx + CW / 2 + 0.05, cy, 0.06, CH + 0.04],
  ] as const) {
    kb.box(0xdfe2e7, w, h, 0.05, x, y, F + 0.06);
  }
  sb.geo(0xffffff, atlasGeo("aaaaa", CW, CH), cx, cy, F + 0.054);
  // 右上：粉色五角星；其下：白鸽（展翅侧影）
  kb.geo(
    STAR,
    slabGeo(starOutline(0.27, 0.12), 0.05, 0.02, 1),
    1.12,
    0.5,
    F + 0.03,
    0,
    0,
    0.12,
  );
  const [bw, bh] = seg(D).ball;
  const dv = kb.at(1.06, -0.1, F + 0.06, 0, 0, 0.18);
  dv.ball(WHITE, 0.14, 0, 0, 0, bw, bh, 0.62, 1.15, 0.45);
  dv.ball(WHITE, 0.07, 0.15, 0.06, 0.01, bw - 4, bh - 3);
  dv.at(0.2, 0.06, 0.01, 0, 0, -Math.PI / 2).cone(0xf0a020, 0.024, 0.07, 6);
  dv.ball(INK, 0.012, 0.17, 0.08, 0.06, 6, 4);
  dv.at(-0.02, 0.1, 0.03, 0, 0, 0.55).ball(
    WHITE,
    0.15,
    0,
    0,
    0,
    bw - 4,
    bh - 3,
    0.4,
    0.9,
    0.3,
  );
  dv.at(-0.17, -0.02, 0, 0, 0, -0.3).ball(
    WHITE,
    0.08,
    0,
    0,
    0,
    bw - 6,
    bh - 4,
    0.45,
    1.2,
    0.35,
  );
  // 底：一道绿色波浪线
  const wp: THREE.Vector3[] = [];
  for (let i = 0; i <= 16; i++) {
    const x = -1.35 + (i / 16) * 2.6;
    wp.push(
      new THREE.Vector3(
        x,
        -0.7 + Math.sin((i / 16) * Math.PI * 5) * 0.06,
        F + 0.02,
      ),
    );
  }
  kb.geo(
    WAVE,
    sweep(new THREE.CatmullRomCurve3(wp), D ? 64 : 32, D ? 6 : 4, () => 0.032)
      .geo,
  );
}

/** 群雕总装（k = b.solid.gate、sk = b.sign 在景石局部系的画笔）。 */
export function mascotGroup(k: Kit, sk: Kit, D: boolean): void {
  cloudBoard(k, sk, D);
  blueHippo(k, sk, D);
  pinkHippo(k, sk, D);
  dinoClimber(k, sk, D);
}
