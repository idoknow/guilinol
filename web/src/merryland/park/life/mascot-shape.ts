/**
 * 皮索人偶骨架 · 造型（L1，由 mascot-rig.ts 拆出）：配色、尺寸、关节几何雕刻器 Sculpt 与各部件 / 表情塑形。
 * 局部系同 mascot-rig.ts：面朝 +z，脚底 y = 0；皮索自身左侧 = 局部 +x。
 */
import * as THREE from "three";

// ── 配色（sRGB） ─────────────────────────────────────────────────────────

// 绒毛：晴空蓝 / 高光亮蓝 / 耳廓深蓝；奶油吻部、樱花腮红、蜜桃耳窝
export const FUR = 0x4ba8f0;
export const FUR_HI = 0x6cc0fa;
export const FUR_RIM = 0x2e82d6;
export const MUZZLE = 0xfff4dc;
export const BLUSH = 0xff85a1;
export const EAR_IN = 0xf9b4c4;
// 海魂牛仔背带裤、白波点、复古鎏金扣、红白 P 徽
export const DENIM = 0x1e438f;
export const DENIM_D = 0x17346f;
export const DENIM_L = 0x2a55a8;
export const DOT = 0xf8fafc;
export const BRASS = 0xe6b44a;
export const BADGE = 0xd93238;
export const WHITE = 0xffffff;
// 藏青棒球帽、金星、米奇式手套、运动鞋
export const CAP = 0x1a3b85;
export const CAP_D = 0x132c66;
export const STAR_GOLD = 0xffc83d;
export const GLOVE = 0xfbfcff;
export const GLOVE_SEAM = 0xb8c4d6;
export const SOLE = 0xf6f7f9;
// 五官
export const INK = 0x1b1d2e;
export const BROW = 0x22365e;
export const MOUTH = 0x6d1a2a;
export const TONGUE = 0xff8fa8;
export const NOSE = 0x15151c;

// ── 尺寸（米，局部系） ──────────────────────────────────────────────────

export type V3 = readonly [number, number, number];

export const PELVIS_Y = 0.6;
/** 左肩在躯干系的位置（右肩 x 取反）；上臂 / 前臂长；腕 → 手套中心。 */
export const SHOULDER: V3 = [0.31, 0.46, 0];
export const UPPER = 0.33;
export const FORE = 0.29;
export const HAND = 0.1;
/** 头部椭球、吻部、脸颊（headPivot 系）。 */
export const HEAD_PIVOT: V3 = [0, 0.56, 0];
export const HEAD_C: V3 = [0, 0.38, 0];
export const HEAD_R: V3 = [0.46, 0.41, 0.43];
export const MUZ_C: V3 = [0, 0.25, 0.32];
export const MUZ_R: V3 = [0.2, 0.15, 0.15];
export const CHEEK_R: V3 = [0.2, 0.17, 0.2];
export const EYE_X = 0.155;
export const EYE_Y = 0.47;
/** 帽子枢轴与常态后倾（rad，负 = 帽檐上翘）。 */
export const CAP_PIVOT: V3 = [0, 0.68, -0.02];
export const CAP_TILT = -0.18;
export const EAR_AT: V3 = [0.36, 0.66, -0.04];
export const LEG_AT: V3 = [0.17, -0.02, 0];
export const TAIL_AT: V3 = [0, 0, -0.3];
export const LOOK_YAW_MAX = 0.55;
export const LOOK_PITCH_MAX = 0.35;

/** 躯干车削轮廓（半径, y 交替，躯干系自下而上）；y ≤ PANTS_TOP 是牛仔裤，以上是绒毛。 */
export const BODY_PROFILE = [
  0, -0.14, 0.2, -0.125, 0.31, -0.06, 0.37, 0.04, 0.39, 0.14, 0.385, 0.24, 0.37,
  0.29, 0.366, 0.3, 0.34, 0.38, 0.3, 0.46, 0.24, 0.52, 0.15, 0.565, 0, 0.58,
];
export const BODY_DEPTH = 0.86;
export const PANTS_TOP = 0.295;

// ── 小工具 ──────────────────────────────────────────────────────────────

export const TAU = Math.PI * 2;
export const clamp = (v: number, lo: number, hi: number) =>
  v < lo ? lo : v > hi ? hi : v;
export const smooth = (t: number) => {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
};
/** 指数阻尼系数：rate 越大跟得越紧。 */
export const follow = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
export const hash = (n: number) => {
  const h = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return h - Math.floor(h);
};

export const _e = new THREE.Euler();
export const _c = new THREE.Color();

export function mat(
  x = 0,
  y = 0,
  z = 0,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = sx,
  sz = sx,
): THREE.Matrix4 {
  const q = new THREE.Quaternion().setFromEuler(_e.set(rx, ry, rz, "XYZ"));
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    q,
    new THREE.Vector3(sx, sy, sz),
  );
}
export const sub = (F: THREE.Matrix4, m: THREE.Matrix4) =>
  new THREE.Matrix4().multiplyMatrices(F, m);

/** 曲面贴片坐标系：原点 p，局部 +z 沿法线 n，局部 x 保持水平。 */
export function frame(p: V3, n: V3): THREE.Matrix4 {
  const z = new THREE.Vector3(n[0], n[1], n[2]).normalize();
  const up =
    Math.abs(z.y) > 0.96
      ? new THREE.Vector3(0, 0, -1)
      : new THREE.Vector3(0, 1, 0);
  const x = new THREE.Vector3().crossVectors(up, z).normalize();
  const y = new THREE.Vector3().crossVectors(z, x);
  return new THREE.Matrix4().makeBasis(x, y, z).setPosition(p[0], p[1], p[2]);
}

export interface SurfacePoint {
  readonly p: V3;
  readonly n: V3;
}

/** 椭球 (c, r) 前表面上 (x, y) 处的点与外法线，沿法线外抬 lift。 */
export function onEll(
  c: V3,
  r: V3,
  x: number,
  y: number,
  lift = 0,
): SurfacePoint {
  const dx = x - c[0];
  const dy = y - c[1];
  const dz =
    r[2] * Math.sqrt(Math.max(0, 1 - (dx / r[0]) ** 2 - (dy / r[1]) ** 2));
  const n = new THREE.Vector3(
    dx / r[0] ** 2,
    dy / r[1] ** 2,
    dz / r[2] ** 2,
  ).normalize();
  return {
    p: [x + n.x * lift, y + n.y * lift, c[2] + dz + n.z * lift],
    n: [n.x, n.y, n.z],
  };
}

export function bodyR(y: number): number {
  const P = BODY_PROFILE;
  if (y <= P[1]) return P[0];
  for (let i = 2; i < P.length; i += 2) {
    if (y > P[i + 1]) continue;
    const f = (y - P[i - 1]) / Math.max(1e-6, P[i + 1] - P[i - 1]);
    return P[i - 2] + (P[i] - P[i - 2]) * f;
  }
  return P[P.length - 2];
}

/** 躯干车削面上方位角 θ（自 +z 量起，向 +x 为正）、高 y 处的点与法线，外抬 off。 */
export function onBody(theta: number, y: number, off = 0): SurfacePoint {
  const r = bodyR(y);
  const slope = (bodyR(y + 0.01) - bodyR(y - 0.01)) / 0.02;
  const s = Math.sin(theta);
  const c = Math.cos(theta);
  const n = new THREE.Vector3(s, -slope, c / BODY_DEPTH).normalize();
  return {
    p: [s * r + n.x * off, y + n.y * off, c * r * BODY_DEPTH + n.z * off],
    n: [n.x, n.y, n.z],
  };
}
export const bodyAt = (theta: number, y: number, off: number) => {
  const s = onBody(theta, y, off);
  return frame(s.p, s.n);
};

export type ColorFn = (x: number, y: number, z: number) => number;
export type Paint = number | ColorFn;

/**
 * 关节几何雕刻器：收集若干带颜色的几何（已烘好变换），build() 合成一份非索引 BufferGeometry（position / normal / color），
 * 临时几何全部释放。q = 曲面细分档（移动档压段数）。
 */
export class Sculpt {
  private readonly parts: { g: THREE.BufferGeometry; c: Paint }[] = [];
  readonly q: number;
  constructor(q: number) {
    this.q = q;
  }
  seg(n: number, min = 3): number {
    return Math.max(min, Math.round(n * this.q));
  }
  add(g: THREE.BufferGeometry, c: Paint, m?: THREE.Matrix4): this {
    if (m) g.applyMatrix4(m);
    this.parts.push({ g, c });
    return this;
  }
  /** 椭球：中心 + 三向半径 + XYZ 欧拉；F = 外层坐标系（贴片 frame 等）。 */
  ell(
    c: Paint,
    at: V3,
    r: V3,
    w: number,
    h: number,
    F?: THREE.Matrix4,
    rot: V3 = [0, 0, 0],
  ): this {
    const m = mat(
      at[0],
      at[1],
      at[2],
      rot[0],
      rot[1],
      rot[2],
      r[0],
      r[1],
      r[2],
    );
    return this.add(
      new THREE.SphereGeometry(1, this.seg(w, 5), this.seg(h, 4)),
      c,
      F ? sub(F, m) : m,
    );
  }
  /** 两点之间的胶囊。 */
  capsule(c: Paint, a: V3, b: V3, r: number, radial = 8, cap = 2): this {
    const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = d.length();
    if (len < 1e-5) return this;
    const g = new THREE.CapsuleGeometry(
      r,
      len,
      this.seg(cap, 1),
      this.seg(radial, 4),
    );
    const q = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      d.normalize(),
    );
    const mid = new THREE.Vector3(
      (a[0] + b[0]) / 2,
      (a[1] + b[1]) / 2,
      (a[2] + b[2]) / 2,
    );
    return this.add(
      g,
      c,
      new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1)),
    );
  }
  /** 圆环 / 圆弧（默认在 xy 平面、轴 +z）。 */
  torus(
    c: Paint,
    R: number,
    tube: number,
    radial: number,
    tubular: number,
    arc: number,
    m: THREE.Matrix4,
  ): this {
    return this.add(
      new THREE.TorusGeometry(
        R,
        tube,
        this.seg(radial, 3),
        this.seg(tubular, 4),
        arc,
      ),
      c,
      m,
    );
  }
  build(): THREE.BufferGeometry {
    let count = 0;
    const flat = this.parts.map((p) => {
      const g = p.g.index ? p.g.toNonIndexed() : p.g;
      if (!g.attributes.normal) g.computeVertexNormals();
      count += g.attributes.position.count;
      return { g, src: p.g, c: p.c };
    });
    const pos = new Float32Array(count * 3);
    const nor = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    let o = 0;
    for (const f of flat) {
      const P = f.g.attributes.position;
      const N = f.g.attributes.normal;
      if (typeof f.c === "number") _c.setHex(f.c);
      for (let i = 0; i < P.count; i++) {
        pos[o] = P.getX(i);
        pos[o + 1] = P.getY(i);
        pos[o + 2] = P.getZ(i);
        nor[o] = N.getX(i);
        nor[o + 1] = N.getY(i);
        nor[o + 2] = N.getZ(i);
        if (typeof f.c === "function")
          _c.setHex(f.c(pos[o], pos[o + 1], pos[o + 2]));
        col[o] = _c.r;
        col[o + 1] = _c.g;
        col[o + 2] = _c.b;
        o += 3;
      }
      if (f.g !== f.src) f.g.dispose();
      f.src.dispose();
    }
    this.parts.length = 0;
    const out = new THREE.BufferGeometry();
    out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    out.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
    out.setAttribute("color", new THREE.BufferAttribute(col, 3));
    out.computeBoundingSphere();
    return out;
  }
}

// ── 形状 ────────────────────────────────────────────────────────────────

export function starGeo(
  outer: number,
  inner: number,
  depth: number,
): THREE.BufferGeometry {
  const s = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? outer : inner;
    if (i === 0) s.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else s.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  s.closePath();
  return new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: false,
    curveSegments: 1,
  }).translate(0, 0, -depth / 2);
}

export function heartGeo(size: number, depth: number): THREE.BufferGeometry {
  const k = size / 0.055;
  const s = new THREE.Shape();
  s.moveTo(0, -0.05 * k);
  s.bezierCurveTo(
    -0.01 * k,
    -0.035 * k,
    -0.055 * k,
    -0.01 * k,
    -0.055 * k,
    0.015 * k,
  );
  s.bezierCurveTo(
    -0.055 * k,
    0.04 * k,
    -0.03 * k,
    0.052 * k,
    -0.016 * k,
    0.05 * k,
  );
  s.bezierCurveTo(-0.006 * k, 0.048 * k, 0, 0.04 * k, 0, 0.032 * k);
  s.bezierCurveTo(0, 0.04 * k, 0.006 * k, 0.048 * k, 0.016 * k, 0.05 * k);
  s.bezierCurveTo(
    0.03 * k,
    0.052 * k,
    0.055 * k,
    0.04 * k,
    0.055 * k,
    0.015 * k,
  );
  s.bezierCurveTo(0.055 * k, -0.01 * k, 0.01 * k, -0.035 * k, 0, -0.05 * k);
  const bevel = {
    bevelEnabled: true,
    bevelThickness: depth * 0.35,
    bevelSize: size * 0.08,
    bevelSegments: 1,
  };
  return new THREE.ExtrudeGeometry(s, {
    depth,
    curveSegments: 4,
    ...bevel,
  }).translate(0, 0, -depth / 2);
}

/** 立体 P 字（字高约 0.07 m，面朝 +z）。 */
export function letterP(depth: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.022, -0.035);
  s.lineTo(-0.022, 0.035);
  s.lineTo(0.004, 0.035);
  s.absarc(0.004, 0.0175, 0.0175, Math.PI / 2, -Math.PI / 2, true);
  s.lineTo(-0.007, 0);
  s.lineTo(-0.007, -0.035);
  s.closePath();
  const hole = new THREE.Path();
  hole.moveTo(-0.007, 0.009);
  hole.lineTo(0.004, 0.009);
  hole.absarc(0.004, 0.0175, 0.0085, -Math.PI / 2, Math.PI / 2, false);
  hole.lineTo(-0.007, 0.026);
  hole.closePath();
  s.holes.push(hole);
  return new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: false,
    curveSegments: 5,
  });
}

/** 开心张嘴（上平下半椭圆，顶边 y = 0，面朝 +z）。 */
export function openMouthGeo(
  w: number,
  h: number,
  depth: number,
): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-w / 2, 0);
  s.absellipse(0, 0, w / 2, h, Math.PI, TAU, false, 0);
  s.closePath();
  return new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: false,
    curveSegments: 8,
  });
}

/** 躯干车削面上的一块贴片（背带裤胸兜 / 口袋）：θ0..θ1 × y0..y1，外抬 off。 */
export function bodyPatch(
  t0: number,
  t1: number,
  y0: number,
  y1: number,
  off: number,
  nt: number,
  ny: number,
) {
  const pos: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nt; i++)
      pos.push(
        ...onBody(t0 + ((t1 - t0) * i) / nt, y0 + ((y1 - y0) * j) / ny, off).p,
      );
  }
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nt; i++) {
      const a = j * (nt + 1) + i;
      idx.push(a, a + 1, a + nt + 1, a + 1, a + nt + 2, a + nt + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ── 部件雕刻 ────────────────────────────────────────────────────────────

/** 白波点（躯干车削面方位角 θ, 高 y, 外抬 off 三元组平铺）。 */
export const BODY_DOTS = [
  -0.42, 0.29, 0.016, 0.42, 0.29, 0.016, -0.4, 0.45, 0.016, 0.4, 0.45, 0.016, 0,
  0.06, 0.003, -0.55, -0.02, 0.003, 0.55, -0.02, 0.003, -0.95, 0.15, 0.003,
  0.95, 0.15, 0.003, -1.6, 0.03, 0.003, 1.6, 0.03, 0.003, -2.3, 0.17, 0.003,
  2.3, 0.17, 0.003, -2.85, 0, 0.003, 2.85, 0, 0.003, 3.14, 0.15, 0.003,
];

/** 背带裤躯干：车削身形（裤 / 绒毛分色）+ 胸兜 + 口袋 + 背带 + 4 金扣 + 白波点 + 红白 P 徽 + 领口罗纹。 */
export function sculptTorso(S: Sculpt): void {
  const P = BODY_PROFILE;
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i < P.length; i += 2)
    pts.push(new THREE.Vector2(Math.max(P[i], 1e-4), P[i + 1]));
  const lathe = new THREE.LatheGeometry(pts, S.seg(18, 10)).scale(
    1,
    1,
    BODY_DEPTH,
  );
  S.add(lathe, (_x, y) => (y <= PANTS_TOP ? DENIM : FUR));
  // 胸兜 + 兜口暗边 + 口袋（白缝线兜口）
  S.add(bodyPatch(-0.56, 0.56, 0.22, 0.5, 0.012, S.seg(8, 4), 4), DENIM);
  S.add(bodyPatch(-0.56, 0.56, 0.485, 0.505, 0.016, S.seg(8, 4), 1), DENIM_D);
  S.add(bodyPatch(-0.26, 0.26, 0.245, 0.335, 0.022, 4, 2), DENIM_L);
  S.add(bodyPatch(-0.26, 0.26, 0.325, 0.338, 0.026, 4, 1), DOT);
  for (const e of [-1, 1]) {
    // 背带：胸兜上角 → 过肩 → 背后裤腰；鎏金扣：前胸两角 + 两侧胯
    const pts3 = [
      onBody(e * 0.44, 0.49, 0.02),
      onBody(e * 0.82, 0.535, 0.03),
      onBody(e * 1.6, 0.525, 0.03),
      onBody(e * 2.35, 0.47, 0.025),
      onBody(e * 2.65, 0.29, 0.02),
    ].map((s) => new THREE.Vector3(...s.p));
    S.add(
      new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3(pts3),
        S.seg(10, 6),
        0.021,
        4,
        false,
      ),
      DENIM,
    );
    S.ell(
      BRASS,
      [0, 0, 0],
      [0.032, 0.032, 0.014],
      8,
      5,
      bodyAt(e * 0.44, 0.485, 0.03),
    );
    S.ell(
      BRASS,
      [0, 0, 0],
      [0.032, 0.032, 0.014],
      8,
      5,
      bodyAt(e * 1.42, 0.22, 0.012),
    );
  }
  const D = BODY_DOTS;
  for (let i = 0; i < D.length; i += 3) {
    S.ell(
      DOT,
      [0, 0, 0],
      [0.03, 0.03, 0.007],
      6,
      3,
      bodyAt(D[i], D[i + 1], D[i + 2]),
    );
  }
  // 红白 P 徽：红底圆章 + 白边圈 + 立体白 P
  const F = bodyAt(0, 0.415, 0.016);
  S.add(
    new THREE.CylinderGeometry(0.062, 0.062, 0.016, S.seg(16, 10)).rotateX(
      Math.PI / 2,
    ),
    BADGE,
    F,
  );
  S.torus(WHITE, 0.062, 0.008, 3, 16, TAU, sub(F, mat(0, 0, 0.004)));
  S.add(letterP(0.01), WHITE, sub(F, mat(0.003, 0, 0.007)));
  // 领口罗纹：环面在 xy 平面，转平后原 y 轴 = 世界 z，按身体厚度压扁
  S.torus(
    WHITE,
    0.215,
    0.028,
    4,
    16,
    TAU,
    mat(0, 0.525, 0, Math.PI / 2, 0, 0, 1, BODY_DEPTH, 1),
  );
  S.torus(
    FUR_RIM,
    0.228,
    0.01,
    3,
    16,
    TAU,
    mat(0, 0.502, 0, Math.PI / 2, 0, 0, 1, BODY_DEPTH, 1),
  );
}

/** 蓬松小圆尾（尾巴关节系）。 */
export function sculptTail(S: Sculpt): void {
  S.ell(FUR_HI, [0, 0, -0.055], [0.088, 0.085, 0.08], 9, 7);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU + 0.3;
    S.ell(
      i % 2 ? FUR : FUR_HI,
      [Math.cos(a) * 0.06, Math.sin(a) * 0.06, -0.075],
      [0.05, 0.05, 0.045],
      6,
      4,
    );
  }
}

/** 头部主体（headPivot 系）：高细分圆头 + 微鼓脸颊 + 奶油吻部 + 亮黑圆鼻（高光点）+ 帽沿下露出的后颈小卷毛。 */
export function sculptHead(S: Sculpt): void {
  S.ell(FUR, HEAD_C, HEAD_R, 22, 15);
  for (const e of [-1, 1]) S.ell(FUR, [e * 0.24, 0.27, 0.22], CHEEK_R, 10, 7);
  S.ell(MUZZLE, MUZ_C, MUZ_R, 14, 10);
  const n = onEll(MUZ_C, MUZ_R, 0, 0.33, 0.012);
  const F = frame(n.p, n.n);
  S.ell(NOSE, [0, 0, 0], [0.07, 0.05, 0.042], 10, 7, F);
  S.ell(WHITE, [0.022, 0.02, 0.036], [0.016, 0.012, 0.008], 5, 3, F);
  for (const [x, y, s] of [
    [-0.07, 0.48, 0.05],
    [0.06, 0.49, 0.046],
    [0, 0.52, 0.042],
  ] as const) {
    const dz =
      HEAD_R[2] *
      Math.sqrt(
        Math.max(
          0,
          1 - (x / HEAD_R[0]) ** 2 - ((y - HEAD_C[1]) / HEAD_R[1]) ** 2,
        ),
      );
    S.ell(FUR_HI, [x, y, -dz - 0.006], [s, s, s * 0.7], 6, 4);
  }
}

/** 一只耳朵（耳关节系，耳根在原点、朝 +z）：深蓝外廓 + 蜜桃粉耳窝。 */
export function sculptEar(S: Sculpt): void {
  S.ell(FUR_RIM, [0, 0.1, 0], [0.135, 0.128, 0.06], 12, 8);
  S.ell(EAR_IN, [0, 0.095, 0.044], [0.085, 0.078, 0.024], 9, 6);
}

/** 棒球帽（帽关节系）：帽冠 + 3 道白缝线 + 白滚边 + 顶扣 + 弧形硬挺帽檐（两侧下弯）+ 金星帽徽。 */
export function sculptCap(S: Sculpt): void {
  const R: V3 = [0.435, 0.245, 0.445];
  const cy = -0.06;
  const crown = mat(0, cy, 0, 0, 0, 0, R[0], R[1], R[2]);
  S.add(
    new THREE.SphereGeometry(
      1,
      S.seg(18, 10),
      S.seg(7, 4),
      0,
      TAU,
      0,
      Math.PI / 2,
    ),
    CAP,
    crown,
  );
  for (let i = 0; i < 3; i++) {
    const seam = new THREE.TorusGeometry(
      1.012,
      0.022,
      3,
      S.seg(10, 6),
      Math.PI,
    );
    S.add(seam.rotateY((i * Math.PI) / 3 + Math.PI / 2), WHITE, crown);
  }
  S.torus(
    WHITE,
    0.428,
    0.011,
    3,
    18,
    TAU,
    mat(0, cy + 0.004, 0, Math.PI / 2, 0, 0, 1, R[2] / R[0], 1),
  );
  S.ell(CAP_D, [0, cy + R[1] + 0.006, 0], [0.032, 0.02, 0.032], 6, 4);
  // 帽檐：前半圆盘拉长，两侧下弯、前缘微下压（平直切边藏进帽冠）
  const brim = new THREE.CylinderGeometry(
    0.36,
    0.36,
    0.024,
    S.seg(14, 8),
    1,
    false,
    -Math.PI / 2,
    Math.PI,
  );
  brim.scale(1, 1, 1.39).translate(0, cy + 0.005, 0.2);
  const bp = brim.attributes.position;
  for (let i = 0; i < bp.count; i++) {
    bp.setY(
      i,
      bp.getY(i) - 0.3 * bp.getX(i) ** 2 - 0.05 * Math.max(0, bp.getZ(i) - 0.4),
    );
  }
  brim.computeVertexNormals();
  S.add(brim, CAP);
  // 帽前金星
  const a = 0.62;
  const F = frame(
    [0, cy + R[1] * Math.sin(a), R[2] * Math.cos(a)],
    [0, Math.sin(a) / R[1], Math.cos(a) / R[2]],
  );
  S.add(starGeo(0.055, 0.024, 0.014), STAR_GOLD, sub(F, mat(0, 0, 0.006)));
}

/** 上臂（肩关节系，沿 −y 长 UPPER；底端微收，配肘部独立圆球关节避免大屈肘拉伸出交叉角）。 */
export function sculptUpper(S: Sculpt): void {
  S.capsule(FUR, [0, 0.01, 0], [0, -UPPER + 0.045, 0], 0.074, 9, 2);
}

/** 前臂 + 蓝白罗纹护腕（肘关节系，沿 −y 长 FORE；顶端微收进肘球内，杜绝屈肘反向刺出）。 */
export function sculptFore(S: Sculpt): void {
  S.capsule(FUR, [0, -0.04, 0], [0, -FORE + 0.02, 0], 0.068, 9, 2);
  for (const [y, c] of [
    [0.06, WHITE],
    [0.035, FUR_RIM],
    [0.01, WHITE],
  ] as const) {
    S.torus(c, 0.07, 0.017, 3, 10, TAU, mat(0, y - FORE, 0, Math.PI / 2));
  }
}

export type HandKind = "open" | "v" | "point";

/**
 * 手套（手关节系，沿 −y 伸出；手心朝 −side·x，拇指朝 +z）。side = +1 左手。
 * open = 圆鼓米奇式大手套；v = 比耶；point = 食指指向镜头。
 */
export function sculptHand(S: Sculpt, side: number, kind: HandKind): void {
  if (kind === "open") {
    S.ell(GLOVE, [0, -0.095, 0], [0.068, 0.11, 0.098], 10, 7);
    for (const dz of [-0.045, 0, 0.045])
      S.ell(GLOVE, [0, -0.185, dz], [0.04, 0.046, 0.036], 6, 4);
    S.ell(
      GLOVE,
      [0, -0.07, 0.096],
      [0.04, 0.062, 0.042],
      6,
      5,
      undefined,
      [0.6, 0, 0],
    );
  } else {
    S.ell(GLOVE, [0, -0.085, 0], [0.07, 0.088, 0.09], 10, 7);
    if (kind === "v") {
      for (const s of [-1, 1])
        S.capsule(
          GLOVE,
          [0, -0.13, s * 0.022],
          [side * 0.012, -0.25, s * 0.06],
          0.031,
          7,
        );
      S.ell(
        GLOVE,
        [0, -0.06, 0.088],
        [0.036, 0.05, 0.036],
        6,
        4,
        undefined,
        [0.9, 0, 0],
      );
    } else {
      S.capsule(GLOVE, [0, -0.13, 0.03], [0, -0.26, 0.035], 0.031, 7);
      S.capsule(GLOVE, [0, -0.07, 0.08], [0, -0.03, 0.125], 0.03, 7);
    }
  }
  // 手背两道缝线
  const x = side * 0.067;
  for (const dz of [-0.028, 0.028])
    S.capsule(GLOVE_SEAM, [x, -0.05, dz], [x, -0.12, dz], 0.006, 4, 1);
}

/** 一条腿（髋关节系，脚底在 y = −0.58）：牛仔短裤管 + 蓝腿 + 蓝白撞色圆头大运动鞋。 */
export function sculptLeg(S: Sculpt, side: number): void {
  S.add(
    new THREE.CylinderGeometry(0.138, 0.128, 0.2, S.seg(14, 8), 1, true),
    DENIM,
    mat(0, -0.06, 0),
  );
  S.torus(DENIM_D, 0.128, 0.017, 3, 14, TAU, mat(0, -0.16, 0, Math.PI / 2));
  for (const [t, y] of [
    [side * 1.9, -0.08],
    [side * 0.6, -0.02],
  ]) {
    const F = frame(
      [Math.sin(t) * 0.135, y, Math.cos(t) * 0.135],
      [Math.sin(t), 0.04, Math.cos(t)],
    );
    S.ell(DOT, [0, 0, 0], [0.026, 0.026, 0.006], 6, 3, F);
  }
  S.capsule(FUR, [0, -0.12, 0], [0, -0.42, 0], 0.082, 9, 2);
  // 鞋：加厚白胶底 + 蓝鞋面 + 白鞋头（微上翘）+ 红白鞋带条纹 + 白鞋口
  S.ell(SOLE, [0, -0.535, 0.05], [0.124, 0.046, 0.2], 12, 6);
  S.ell(FUR_RIM, [0, -0.47, 0.025], [0.114, 0.09, 0.165], 12, 7);
  S.ell(
    WHITE,
    [0, -0.492, 0.15],
    [0.1, 0.07, 0.095],
    10,
    6,
    undefined,
    [-0.3, 0, 0],
  );
  S.capsule(BADGE, [-0.07, -0.405, 0.055], [0.07, -0.405, 0.055], 0.014, 5, 1);
  S.capsule(WHITE, [-0.072, -0.42, 0.1], [0.072, -0.42, 0.1], 0.014, 5, 1);
  S.torus(WHITE, 0.092, 0.02, 3, 12, TAU, mat(0, -0.4, -0.01, Math.PI / 2));
}

// ── 表情 ────────────────────────────────────────────────────────────────

export type Face = "normal" | "happy" | "wink" | "star";

/** 头部 / 吻部表面贴片坐标系（headPivot 系）。 */
export const headAt = (x: number, y: number, lift = 0) => {
  const s = onEll(HEAD_C, HEAD_R, x, y, lift);
  return frame(s.p, s.n);
};
export const muzAt = (x: number, y: number, lift = 0) => {
  const s = onEll(MUZ_C, MUZ_R, x, y, lift);
  return frame(s.p, s.n);
};

/** 一只亮眼：双层眼白 + 深瞳 + 双白色高光；star = 金色星星瞳。 */
export function eye(S: Sculpt, e: number, star: boolean): void {
  const F = headAt(e * EYE_X, EYE_Y, 0.002);
  S.ell(0xe9eef6, [0, 0, 0], [0.088, 0.114, 0.032], 10, 7, F);
  S.ell(WHITE, [0, 0.004, 0.006], [0.082, 0.106, 0.032], 12, 9, F);
  if (star) {
    S.add(
      starGeo(0.06, 0.027, 0.014),
      STAR_GOLD,
      sub(F, mat(0, -0.004, 0.036)),
    );
    S.ell(WHITE, [0.016, 0.03, 0.046], [0.014, 0.014, 0.006], 5, 3, F);
    return;
  }
  S.ell(INK, [-e * 0.004, -0.01, 0.026], [0.058, 0.074, 0.02], 10, 7, F);
  S.ell(WHITE, [0.02, 0.026, 0.044], [0.021, 0.021, 0.007], 6, 4, F);
  S.ell(WHITE, [-0.016, -0.032, 0.042], [0.01, 0.01, 0.005], 5, 3, F);
}

/** 人中短线（鼻底 → 嘴）。 */
export function philtrum(S: Sculpt): void {
  S.capsule(
    MOUTH,
    onEll(MUZ_C, MUZ_R, 0, 0.29, 0.004).p,
    onEll(MUZ_C, MUZ_R, 0, 0.25, 0.004).p,
    0.009,
    5,
    1,
  );
}

/** 贴片系 F 里的弧线：半径 R、圆心角 arc、up = ∩ 否则 ∪，圆心偏移 (0, dy)。 */
export function arcAt(
  S: Sculpt,
  F: THREE.Matrix4,
  c: number,
  R: number,
  arc: number,
  up: boolean,
  tilt = 0,
  dy = 0,
): void {
  const rz = (up ? 0 : Math.PI) + (Math.PI - arc) / 2 + tilt;
  S.torus(
    c,
    R,
    c === INK ? 0.017 : 0.0125,
    4,
    12,
    arc,
    sub(F, mat(0, dy, 0.004, 0, 0, rz)),
  );
}

/** 两道弯眉（左 / 右高度与倾斜）。 */
export function brows(
  S: Sculpt,
  yL: number,
  yR: number,
  tiltL = 0,
  tiltR = 0,
): void {
  arcAt(
    S,
    headAt(0.16, yL, 0.004),
    BROW,
    0.056,
    Math.PI * 0.62,
    true,
    tiltL,
    -0.03,
  );
  arcAt(
    S,
    headAt(-0.16, yR, 0.004),
    BROW,
    0.056,
    Math.PI * 0.62,
    true,
    -tiltR,
    -0.03,
  );
}

/** 表情：part = 'eyes'（常态 / 星星眼的可眨眼眼睛）或 'mouth'（其余五官）。 */
export function sculptFace(
  S: Sculpt,
  face: Face,
  part: "eyes" | "mouth",
): void {
  if (part === "eyes") {
    for (const e of [-1, 1]) eye(S, e, face === "star");
    return;
  }
  if (face === "normal") {
    // 弯弯眉 + 弧形甜笑小嘴
    brows(S, 0.615, 0.615);
    arcAt(
      S,
      muzAt(0, 0.19, 0.002),
      MOUTH,
      0.062,
      Math.PI * 0.78,
      false,
      0,
      0.062,
    );
    philtrum(S);
  } else if (face === "happy") {
    // ^ ^ 月牙笑眼 + 开心大张口（白牙 + 粉舌）
    for (const e of [-1, 1]) {
      arcAt(
        S,
        headAt(e * EYE_X, EYE_Y - 0.01, 0.004),
        INK,
        0.064,
        Math.PI * 0.86,
        true,
        0,
        -0.03,
      );
    }
    brows(S, 0.645, 0.645);
    const M = muzAt(0, 0.2, -0.002);
    S.add(
      openMouthGeo(0.15, 0.092, 0.016),
      MOUTH,
      sub(M, mat(0, 0.04, -0.004)),
    );
    S.ell(TONGUE, [0, -0.02, 0.012], [0.046, 0.026, 0.01], 10, 6, M);
    S.ell(WHITE, [0, 0.032, 0.012], [0.058, 0.012, 0.006], 10, 4, M);
  } else if (face === "wink") {
    // 左眼亮晶晶、右眼俏皮月牙 Wink + 歪嘴坏笑（带小酒窝）
    eye(S, 1, false);
    arcAt(
      S,
      headAt(-EYE_X, EYE_Y - 0.015, 0.004),
      INK,
      0.06,
      Math.PI * 0.8,
      true,
      -0.25,
      -0.03,
    );
    brows(S, 0.66, 0.6, 0.15, -0.2);
    const M = muzAt(0.025, 0.2, 0.002);
    arcAt(S, M, MOUTH, 0.052, Math.PI * 0.72, false, 0.3, 0.052);
    S.ell(MOUTH, [0.075, 0.06, 0.004], [0.012, 0.012, 0.006], 6, 4, M);
    philtrum(S);
  } else {
    // 惊喜高眉 + O 形萌嘴（星星瞳在 eyes 网格）
    brows(S, 0.66, 0.66);
    const M = muzAt(0, 0.185, 0.002);
    S.ell(MOUTH, [0, 0, 0], [0.032, 0.04, 0.01], 10, 7, M);
    S.torus(
      0x3a1c24,
      0.036,
      0.012,
      4,
      14,
      TAU,
      sub(M, mat(0, 0, 0.006, 0, 0, 0, 1, 1.2, 1)),
    );
  }
}
