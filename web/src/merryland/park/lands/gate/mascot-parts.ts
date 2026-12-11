/**
 * 正门吉祥物群雕共享零件（照 gatestone_01 实拍）：站位布局、河马头（宽扁嘴筒 + 两鼻孔 + 张口红舌 + 头顶小角）、
 * 描边大眼、手、脚。蓝河马 / 粉河马 / 薄荷绿恐龙三个造型文件都从这里取，坐标都在景石局部系
 * （x 与石心对齐，+z 朝游客，y 为离地高）。
 */
import * as THREE from "three";
import type { Kit } from "../../kits/legacy.ts";
import {
  alignY,
  bump,
  discGeo,
  ellExit,
  faceTo,
  radialAt,
  radialGeo,
  smax,
  smoothstep,
  sweep,
} from "../../kits/plush.ts";
import { GATE_STONE, stoneTopY } from "./stone.ts";

/** 景石中心局部 z（与 build.ts mascotRock 的 SZ 一致）。 */
export const MASCOT_SZ = 1.0;
/** 景石顶面站立高。 */
export const topY = (x: number): number => stoneTopY(GATE_STONE, x);

/**
 * 群雕布局（实拍 74 px/m、景石宽 5 m 反推）：云牌宽 3.4 高 2.0、底在石顶上 ≈ 1.96 m；
 * 蓝河马偏左靠前弓步托牌，粉河马在右前招手，薄荷绿恐龙攀在云牌左沿。
 */
export const LAYOUT = {
  board: {
    x: -0.32,
    y: topY(0) + 2.95,
    z: MASCOT_SZ - 0.62,
    w: 3.4,
    h: 2.0,
    depth: 0.22,
    bevel: 0.06,
    rx: -0.06,
    rz: 0.03,
  },
  blue: { x: -0.72, z: MASCOT_SZ + 0.34 },
  pink: { x: 1.3, z: MASCOT_SZ + 0.14 },
  dino: { x: -2.12, z: MASCOT_SZ - 0.2 },
} as const;
/** 云牌正面（含倒角）离板心的 z。 */
export const BOARD_FRONT = LAYOUT.board.depth / 2 + LAYOUT.board.bevel;

export const INK = 0x1b2440;
export const WHITE = 0xfbfaf4;
export const TOENAIL = 0xf6f1e4;
export const MOUTH = 0x8e1b2a;
export const TONGUE = 0xe8677e;
export const HORN = 0xd8a24a;

/** 细分档：桌面近景精度 / 手机减半。 */
export function seg(D: boolean): {
  head: [number, number];
  tube: [number, number];
  lathe: [number, number];
  ball: [number, number];
  dot: number;
} {
  return D
    ? {
        head: [52, 38],
        tube: [14, 22],
        lathe: [36, 26],
        ball: [16, 11],
        dot: 9,
      }
    : { head: [30, 22], tube: [8, 10], lathe: [18, 13], ball: [10, 7], dot: 6 };
}

let _disc: THREE.BufferGeometry | null = null;
let _discSeg = 0;
/** 共享波点圆片（未上 GPU，不必释放）。 */
export function dotGeo(D: boolean): THREE.BufferGeometry {
  const s = seg(D).dot;
  if (!_disc || _discSeg !== s) {
    _disc = discGeo(s);
    _discSeg = s;
  }
  return _disc;
}

/** 在表面点贴一枚圆片（波点 / 纽扣面）。 */
export function dotAt(
  k: Kit,
  D: boolean,
  c: number,
  p: THREE.Vector3,
  n: THREE.Vector3,
  r: number,
): void {
  const [ry, rx] = faceTo(n);
  k.geo(c, dotGeo(D), p.x, p.y, p.z, ry, rx, 0, r, false);
}

/** 拉长球（手指 / 角 / 睫毛）：从 a 指向 b、半径 r。 */
export function capsule(
  k: Kit,
  c: number,
  a: THREE.Vector3,
  b: THREE.Vector3,
  r: number,
  w = 10,
  h = 7,
): void {
  const d = new THREE.Vector3().subVectors(b, a);
  const len = d.length();
  const m = a.clone().add(b).multiplyScalar(0.5);
  const [ry, rx, rz] = alignY(d);
  k.at(m.x, m.y, m.z, ry, rx, rz).ball(
    c,
    r,
    0,
    0,
    0,
    w,
    h,
    Math.max(1, len / (2 * r)),
  );
}

/** 头的造型参数（单位：m，s = 1 时头宽约 0.75 m）。 */
export interface HeadOpt {
  skin: number;
  /** 虹膜色 */
  iris: number;
  /** 角色 */
  horn: number;
  /** 眉毛（蓝河马）/ 睫毛（粉河马） */
  brows?: boolean;
  lashes?: boolean;
  /** 嘴筒宽度系数（恐龙略窄长） */
  muzzleW?: number;
  /** 眼睛大小系数 */
  eye?: number;
  /** 张嘴程度 0..1 */
  open?: number;
  /** 两只小耳朵 */
  ears?: boolean;
  /** 远处（离地高）用的精简段数，约 0.7 倍 */
  lite?: boolean;
}

/** 张口笑嘴型（方向空间）：嘴角半宽 A（弧度）内，上唇线近平、嘴角上翘，下唇圆兜（D 形）。 */
const MOUTH_A = 0.6;
function mouthEdges(az: number, mw: number): [number, number] | null {
  const u = az / (MOUTH_A * mw);
  if (Math.abs(u) >= 1) return null;
  const top = -0.34 + 0.13 * u * u;
  return [top, top - 0.27 * Math.pow(1 - u * u, 0.7)];
}
const elOf = (d: THREE.Vector3) => Math.atan2(d.y, Math.hypot(d.x, d.z));
const dirOf = (az: number, el: number) =>
  new THREE.Vector3(
    Math.cos(el) * Math.sin(az),
    Math.sin(el),
    Math.cos(el) * Math.cos(az),
  );
function mouthMask(d: THREE.Vector3, mw: number): number {
  if (d.z <= 0) return 0;
  const e = mouthEdges(Math.atan2(d.x, d.z), mw);
  if (!e) return 0;
  const el = elOf(d);
  return smoothstep(0, 0.05, Math.min(el - e[1], e[0] - el));
}

/** 不挖嘴的头外形（头心为原点）：颅骨 ∪ 圆胖大嘴筒（含下巴）平滑并 + 两个鼻孔鼓包。 */
function snoutShape(o: HeadOpt): (d: THREE.Vector3) => number {
  const mw = o.muzzleW ?? 1;
  const nl = new THREE.Vector3(-0.11 * mw, 0.12, 0.38).normalize();
  const nr = new THREE.Vector3(0.11 * mw, 0.12, 0.38).normalize();
  return (d) => {
    const cr = craniumShape(d);
    const mu = ellExit(d, 0, -0.07, 0.11, 0.34 * mw, 0.25, 0.28);
    return (
      smax(cr, mu, 0.12) + bump(d, nl, 0.03, 0.14) + bump(d, nr, 0.03, 0.14)
    );
  };
}

/** 河马头外形：嘴筒前下方挖出张口笑（口腔深红内壁与舌另放在凹里）。 */
export function headShape(o: HeadOpt): (d: THREE.Vector3) => number {
  const base = snoutShape(o);
  const mw = o.muzzleW ?? 1;
  const depth = 0.14 * (o.open ?? 1);
  return (d) => base(d) - depth * mouthMask(d, mw);
}

/** 颅骨外形（头发包在它外面）。 */
export const craniumShape = (d: THREE.Vector3): number =>
  ellExit(d, 0, 0.12, -0.06, 0.29, 0.28, 0.27);

/**
 * 河马头：k 为头心局部系（+z 朝脸前）。
 * 嘴：嘴筒前下方按 D 形嘴型挖凹，凹里放深红口腔内壁和粉舌，嘴沿一圈圆唇管盖住挖口边（近景不锯齿）。
 */
export function hippoHead(k: Kit, D: boolean, o: HeadOpt): void {
  const S = seg(D);
  const shape = headShape(o);
  const base = snoutShape(o);
  const mw = o.muzzleW ?? 1;
  // 挖口内壁按嘴型染口腔深红（顶点色 × 白部件色）
  const q = o.lite && D ? 0.7 : 1;
  const hw = Math.round(S.head[0] * q);
  const hh = Math.round(S.head[1] * q);
  k.geo(
    0xffffff,
    radialGeo(hw, hh, shape, (d) => (mouthMask(d, mw) > 0.3 ? MOUTH : o.skin)),
  );
  const [bw, bh] = q < 1 ? [S.ball[0] - 4, S.ball[1] - 3] : S.ball;
  // 口腔内壁 + 舌（落在挖凹与原表面之间）
  k.ball(MOUTH, 0.24 * mw, 0, -0.14, 0.2, bw, bh, 0.46, 1, 0.62);
  k.ball(TONGUE, 0.12 * mw, 0, -0.2, 0.23, bw, bh, 0.34, 1, 0.75);
  // 唇：沿嘴型边界一圈圆管（上唇 → 嘴角 → 下唇）
  const lip: THREE.Vector3[] = [];
  const n = 14;
  const A = MOUTH_A * mw * 0.985;
  for (let i = 0; i <= n; i++) {
    const az = -A + (2 * A * i) / n;
    const e = mouthEdges(az, mw);
    if (e) lip.push(dirOf(az, e[0]));
  }
  for (let i = n - 1; i >= 1; i--) {
    const az = -A + (2 * A * i) / n;
    const e = mouthEdges(az, mw);
    if (e) lip.push(dirOf(az, e[1]));
  }
  const lipPts = lip.map((d) => d.multiplyScalar(base(d) - 0.012));
  const lipCurve = new THREE.CatmullRomCurve3(lipPts, true, "centripetal");
  k.geo(
    o.skin,
    sweep(lipCurve, Math.round((D ? 56 : 30) * q), D ? 7 : 5, () => 0.024).geo,
  );
  // 鼻孔：嘴筒顶前两个深色椭圆窝
  for (const sx of [-1, 1]) {
    const s = radialAt(
      base,
      new THREE.Vector3(0.11 * sx * mw, 0.12, 0.38),
      -0.012,
    );
    const [ry, rx] = faceTo(s.n);
    k.at(s.p.x, s.p.y, s.p.z, ry, rx, sx * 0.5).ball(
      0x3a2236,
      0.032,
      0,
      0,
      0,
      bw - 4,
      bh - 3,
      0.62,
      1,
      0.5,
    );
  }
  // 大眼：深色描边 + 白眼 + 虹膜 + 瞳 + 高光
  const es = o.eye ?? 1;
  for (const sx of [-1, 1]) {
    const s = radialAt(
      craniumShape,
      new THREE.Vector3(0.15 * sx, 0.3, 0.3),
      -0.03 * es,
    );
    const n = s.n
      .clone()
      .add(new THREE.Vector3(0, -0.05, 0.75))
      .normalize();
    const [ry, rx] = faceTo(n);
    const e = k.at(s.p.x, s.p.y, s.p.z, ry, rx, sx * -0.12, es);
    e.ball(INK, 0.106, 0, 0, -0.004, bw, bh, 1.2, 1, 0.5);
    e.ball(WHITE, 0.096, 0, 0, 0, bw, bh, 1.2, 1, 0.56);
    e.ball(o.iris, 0.062, -0.012 * sx, -0.01, 0.042, bw, bh, 1.14, 1, 0.3);
    e.ball(
      0x0d1424,
      0.034,
      -0.014 * sx,
      -0.01,
      0.054,
      bw - 4,
      bh - 3,
      1.18,
      1,
      0.3,
    );
    e.ball(0xffffff, 0.016, 0.012, 0.035, 0.064, 8, 6);
    if (o.brows) {
      const c = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.075 * sx, 0.13, 0.01),
        new THREE.Vector3(0.005 * sx, 0.165, 0.02),
        new THREE.Vector3(-0.07 * sx, 0.15, 0.0),
      ]);
      e.geo(
        INK,
        sweep(c, 8, 6, (t) => 0.016 * (1 - 0.45 * Math.abs(t - 0.4))).geo,
      );
    }
    if (o.lashes) {
      for (let i = 0; i < 3; i++) {
        const a = (0.35 + i * 0.32) * Math.PI;
        const bx = Math.cos(a) * 0.09 * -sx;
        const by = Math.sin(a) * 0.11;
        capsule(
          e,
          INK,
          new THREE.Vector3(bx, by, 0.02),
          new THREE.Vector3(bx * 1.55, by * 1.38 + 0.02, 0.0),
          0.009,
          6,
          4,
        );
      }
    }
  }
  // 头顶两只小角（黄褐圆头短角）
  for (const sx of [-1, 1]) {
    const s = radialAt(
      craniumShape,
      new THREE.Vector3(0.12 * sx, 1, -0.05),
      -0.02,
    );
    const dir = s.n
      .clone()
      .add(new THREE.Vector3(0.15 * sx, 0.8, 0))
      .normalize();
    const tip = s.p.clone().addScaledVector(dir, 0.09);
    capsule(k, o.horn, s.p, tip, 0.04, bw - 4, bh - 3);
    k.ball(o.horn, 0.045, tip.x, tip.y, tip.z, bw - 4, bh - 3);
  }
  if (o.ears) {
    for (const sx of [-1, 1]) {
      const s = radialAt(
        craniumShape,
        new THREE.Vector3(0.85 * sx, 0.55, -0.35),
        -0.01,
      );
      const [ry, rx] = faceTo(
        s.n
          .clone()
          .add(new THREE.Vector3(0, 0.2, 0.5))
          .normalize(),
      );
      const ek = k.at(s.p.x, s.p.y, s.p.z, ry, rx);
      ek.ball(o.skin, 0.06, 0, 0, 0, bw - 4, bh - 3, 1.3, 1, 0.55);
      ek.ball(0xe58a9a, 0.04, 0, 0, 0.02, bw - 6, bh - 4, 1.2, 1, 0.4);
    }
  }
}

/** 以 y 轴沿 dir、z 轴朝 face 的正交基欧拉（YXZ）。 */
export function basisEuler(
  dir: THREE.Vector3,
  face: THREE.Vector3,
): [number, number, number] {
  const y = dir.clone().normalize();
  const x = new THREE.Vector3().crossVectors(y, face).normalize();
  const z = new THREE.Vector3().crossVectors(x, y).normalize();
  const m = new THREE.Matrix4().makeBasis(x, y, z);
  const e = new THREE.Euler().setFromRotationMatrix(m, "YXZ");
  return [e.y, e.x, e.z];
}

/**
 * 手：wrist 起沿 dir 长出圆掌，掌心朝 palm；open = 张开五指（招手），否则四指并拢托物。
 * size = 1 时掌宽约 0.2 m。
 */
export function hand(
  k: Kit,
  D: boolean,
  c: number,
  wrist: THREE.Vector3,
  dir: THREE.Vector3,
  palm: THREE.Vector3,
  open: boolean,
  size = 1,
): void {
  const [bw, bh] = seg(D).ball;
  const [ry, rx, rz] = basisEuler(dir, palm);
  const h = k.at(wrist.x, wrist.y, wrist.z, ry, rx, rz, size);
  h.ball(c, 0.1, 0, 0.08, 0, bw, bh, 0.95, 1, 0.62);
  const spread = open ? 0.36 : 0.16;
  for (let i = 0; i < 4; i++) {
    const a = (i - 1.5) * spread;
    const base = new THREE.Vector3(Math.sin(a) * 0.07, 0.15, 0);
    const tip = base
      .clone()
      .add(
        new THREE.Vector3(
          Math.sin(a) * 0.08,
          Math.cos(a) * (open ? 0.1 : 0.08) - (i === 0 || i === 3 ? 0.02 : 0),
          open ? 0 : -0.03,
        ),
      );
    capsule(h, c, base, tip, 0.033, bw - 6, bh - 4);
  }
  // 拇指（掌心侧斜出）
  capsule(
    h,
    c,
    new THREE.Vector3(-0.08, 0.06, 0.02),
    new THREE.Vector3(-0.16, open ? 0.13 : 0.1, 0.05),
    0.035,
    bw - 6,
    bh - 4,
  );
}

/** 大圆脚 + 白趾甲：p 为脚心着地点，yaw 为脚尖朝向（绕 y，0 = +z）。 */
export function foot(
  k: Kit,
  D: boolean,
  c: number,
  p: THREE.Vector3,
  yaw: number,
  toes = 3,
  size = 1,
): void {
  const [bw, bh] = seg(D).ball;
  const f = k.at(p.x, p.y, p.z, yaw, 0, 0, size);
  f.ball(c, 0.2, 0, 0.09, 0.03, bw, bh, 0.5, 0.85, 1.15);
  for (let i = 0; i < toes; i++) {
    const a = (i - (toes - 1) / 2) * (toes > 3 ? 0.32 : 0.42);
    f.ball(
      TOENAIL,
      0.045,
      Math.sin(a) * 0.17,
      0.06,
      0.03 + Math.cos(a) * 0.2,
      bw - 6,
      bh - 4,
      0.7,
      1,
      0.55,
    );
  }
}

/** 变半径肢体管（两端用球封口）。返回扫掠对象供挂波点 / 裤口。 */
export function limb(
  k: Kit,
  D: boolean,
  c: number,
  pts: readonly THREE.Vector3[],
  r0: number,
  r1: number,
  cap = true,
): ReturnType<typeof sweep> {
  const S = seg(D);
  const curve = new THREE.CatmullRomCurve3([...pts], false, "centripetal");
  const sw = sweep(curve, S.tube[1], S.tube[0], (t) => r0 + (r1 - r0) * t);
  k.geo(c, sw.geo);
  if (cap) {
    const a = pts[0];
    const b = pts[pts.length - 1];
    k.ball(c, r0, a.x, a.y, a.z, S.ball[0], S.ball[1]);
    k.ball(c, r1, b.x, b.y, b.z, S.ball[0], S.ball[1]);
  }
  return sw;
}
