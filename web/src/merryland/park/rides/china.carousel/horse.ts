/**
 * 旋转木马御马（12-10 重做，替掉方块马）：沿脊线放样的平滑马体——深胸躯干、拱颈、长脸马头、腾跃四肢（前腿收、后腿蹬）、
 * 飘尾与卷鬃——外加宝鞍、绣毯金边、颈圈宝石、辔头缰绳、羽冠、马镫、杆口金箍。顶点色一匹一套毛色与鞍鞯，
 * 不靠实例染色（金件不被染粉 / 染蓝）。
 *
 * 局部系与旧马一致：+x = 前进方向、y 上、+z = 转盘外侧（「花面」，鬃毛与纹饰偏这边）；躯干中心 y = 0，
 * 鞍面顶 ≈ HORSE_SADDLE_Y，鞍心 x ≈ HORSE_SEAT_X，蹄底 ≈ −0.6；金杆过 x = +0.14（rides.ts 转盘画杆，马沿杆起伏）。
 * 面数：桌面 ≈ 1.2k△ / 匹，移动 ≈ 0.5k△ / 匹（rides.ts 按起伏相合两桶，2 DC）。
 * 纯 three、无宿主依赖：Node 单测直接 import。
 */
import * as THREE from "three";

/** 鞍面顶高（马局部 y）：骑手骨盆落点、镜头 / 座位表按它算。 */
export const HORSE_SADDLE_Y = 0.305;
/** 鞍心（马局部 x，金杆在 +0.14）。 */
export const HORSE_SEAT_X = -0.11;
/** 马镫（马局部，z 取 ±）：骑手脚尖落点。 */
export const HORSE_STIRRUP = { x: -0.06, y: -0.34, z: 0.235 } as const;

export interface HorseLook {
  /** 毛色。 */
  readonly coat: number;
  /** 鬃尾。 */
  readonly mane: number;
  /** 鞍座 / 缰绳。 */
  readonly tack: number;
  /** 绣毯。 */
  readonly cloth: number;
  /** 羽冠。 */
  readonly plume: number;
  /** 颈圈 / 鞍侧宝石。 */
  readonly jewel: number;
}

const GOLD = 0xd9a842;
const GOLD_HI = 0xf0cd78;
const EYE = 0x2a211d;

/** 毛色：雪白金鬃 / 象牙琥珀鬃 / 银灰白鬃 / 金鬃（帕洛米诺）/ 乌骓金鬃 / 雪白朱鬃。 */
const COATS: readonly (readonly [number, number])[] = [
  [0xf8f4ec, GOLD],
  [0xf0e2c4, 0xb9762f],
  [0xd5d7da, 0xf7f3ea],
  [0xe2b474, 0xf6e9cf],
  [0x35302e, GOLD],
  [0xf8f4ec, 0xc8402f],
];
/** 一圈里毛色的出场顺序：白马为主，杂色点缀（相邻不重色）。 */
const COAT_SEQ = [0, 1, 0, 3, 5, 2, 0, 4, 1, 0, 3, 2] as const;
/** 鞍鞯：[鞍座, 绣毯, 羽冠, 宝石]——朱红配孔雀青、宝蓝配朱、胭脂配青、酒红配象牙、松绿配朱。 */
const TACKS: readonly (readonly [number, number, number, number])[] = [
  [0xb8302a, 0x1f6e5e, 0xf6f1e6, 0x2a9a86],
  [0x24467e, 0xb8302a, 0xd8452f, 0xd8452f],
  [0xc45a72, 0x1f6e5e, GOLD_HI, 0x2a9a86],
  [0x6e2236, 0xf1e4c6, 0xf6f1e6, 0x1f6e5e],
  [0x2f7a55, 0xb8302a, 0xd8452f, 0xd8452f],
];

/** 第 i 匹马的装扮（rides.ts 摆马序号；同一序号永远同一套，多人看到的一致）。 */
export function horseLook(i: number): HorseLook {
  const [coat, mane] = COATS[COAT_SEQ[i % COAT_SEQ.length]];
  const [tack, cloth, plume, jewel] = TACKS[(i * 3 + 1) % TACKS.length];
  return { coat, mane, tack, cloth, plume, jewel };
}

// ── 放样小工具 ──────────────────────────────────────────────────────────

type V3 = readonly [number, number, number];

/** 一个截面站：中心、u 向半轴 a（矢状面内，an = 负 u 侧半轴，缺省同 a）、侧向半轴 b、可选本站颜色。 */
interface St {
  readonly p: V3;
  readonly a: number;
  readonly b: number;
  readonly an?: number;
  readonly c?: number;
}

const Z: V3 = [0, 0, 1];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

class Mesher {
  readonly pos: number[] = [];
  readonly col: number[] = [];
  readonly idx: number[] = [];
  private readonly tmp = new THREE.Color();

  vert(p: V3, c: number): number {
    this.tmp.setHex(c);
    this.pos.push(p[0], p[1], p[2]);
    this.col.push(this.tmp.r, this.tmp.g, this.tmp.b);
    return this.pos.length / 3 - 1;
  }

  /** 三角形，按 hint（体内一点）自动定朝外的绕序。 */
  tri(a: number, b: number, c: number, hint: V3): void {
    const P = this.pos;
    const A: V3 = [P[a * 3], P[a * 3 + 1], P[a * 3 + 2]];
    const B: V3 = [P[b * 3], P[b * 3 + 1], P[b * 3 + 2]];
    const C: V3 = [P[c * 3], P[c * 3 + 1], P[c * 3 + 2]];
    const n = cross(sub(B, A), sub(C, A));
    const g = mul(add(add(A, B), C), 1 / 3);
    if (dot(n, sub(g, hint)) >= 0) this.idx.push(a, b, c);
    else this.idx.push(a, c, b);
  }

  /**
   * 放样：相邻站连成管，n = 截面点数；uHint 给定时 u 取它在截面内的投影，否则 u = Z × 切向（矢状面内、指「背 / 上」）。
   * cap0 / cap1 = 端盖外鼓量（null 不封）。
   */
  loft(
    sts: readonly St[],
    n: number,
    color: number,
    o: { uHint?: V3; cap0?: number | null; cap1?: number | null } = {},
  ): void {
    const rings: number[][] = [];
    const centers: V3[] = [];
    const tans: V3[] = [];
    for (let i = 0; i < sts.length; i++) {
      const s = sts[i];
      const prev = sts[Math.max(0, i - 1)].p;
      const next = sts[Math.min(sts.length - 1, i + 1)].p;
      const t = norm(sub(next, prev));
      let u: V3;
      if (o.uHint) u = norm(sub(o.uHint, mul(t, dot(o.uHint, t))));
      else u = norm(cross(Z, t));
      const sd = cross(t, u);
      const ring: number[] = [];
      for (let j = 0; j < n; j++) {
        const th = (j / n) * Math.PI * 2;
        const cs = Math.cos(th);
        const sn = Math.sin(th);
        const a = cs >= 0 ? s.a : (s.an ?? s.a);
        ring.push(
          this.vert(
            add(add(s.p, mul(u, a * cs)), mul(sd, s.b * sn)),
            s.c ?? color,
          ),
        );
      }
      rings.push(ring);
      centers.push(s.p);
      tans.push(t);
    }
    for (let i = 0; i + 1 < rings.length; i++) {
      const hint = mul(add(centers[i], centers[i + 1]), 0.5);
      for (let j = 0; j < n; j++) {
        const j1 = (j + 1) % n;
        this.tri(rings[i][j], rings[i][j1], rings[i + 1][j], hint);
        this.tri(rings[i][j1], rings[i + 1][j1], rings[i + 1][j], hint);
      }
    }
    const cap = (k: number, bulge: number, dir: number) => {
      const s = sts[k];
      const tip = this.vert(add(s.p, mul(tans[k], dir * bulge)), s.c ?? color);
      const hint = add(
        s.p,
        mul(tans[k], -dir * 0.5 * Math.max(0.002, Math.min(s.a, s.b))),
      );
      for (let j = 0; j < n; j++)
        this.tri(tip, rings[k][j], rings[k][(j + 1) % n], hint);
    };
    if (o.cap0 != null) cap(0, o.cap0, -1);
    if (o.cap1 != null) cap(rings.length - 1, o.cap1, 1);
  }

  /** 椭球小件（眼、宝石、金箍、马镫）：lon × lat 网格。 */
  blob(c: V3, r: V3, color: number, lon: number, lat: number): void {
    const top = this.vert([c[0], c[1] + r[1], c[2]], color);
    const bot = this.vert([c[0], c[1] - r[1], c[2]], color);
    const rows: number[][] = [];
    for (let i = 1; i < lat; i++) {
      const ph = (i / lat) * Math.PI;
      const row: number[] = [];
      for (let j = 0; j < lon; j++) {
        const th = (j / lon) * Math.PI * 2;
        row.push(
          this.vert(
            [
              c[0] + r[0] * Math.sin(ph) * Math.cos(th),
              c[1] + r[1] * Math.cos(ph),
              c[2] + r[2] * Math.sin(ph) * Math.sin(th),
            ],
            color,
          ),
        );
      }
      rows.push(row);
    }
    for (let j = 0; j < lon; j++) {
      const j1 = (j + 1) % lon;
      this.tri(top, rows[0][j], rows[0][j1], c);
      this.tri(bot, rows[rows.length - 1][j1], rows[rows.length - 1][j], c);
      for (let i = 0; i + 1 < rows.length; i++) {
        this.tri(rows[i][j], rows[i + 1][j], rows[i][j1], c);
        this.tri(rows[i][j1], rows[i + 1][j], rows[i + 1][j1], c);
      }
    }
  }

  /** 贴面网格（绣毯）：grid[行][列] 点，hint(点) = 体内参考点。 */
  sheet(
    grid: readonly (readonly V3[])[],
    color: number,
    hint: (p: V3) => V3,
  ): void {
    const ids = grid.map((row) => row.map((p) => this.vert(p, color)));
    for (let i = 0; i + 1 < ids.length; i++) {
      for (let j = 0; j + 1 < ids[i].length; j++) {
        const h = hint(grid[i][j]);
        this.tri(ids[i][j], ids[i + 1][j], ids[i][j + 1], h);
        this.tri(ids[i][j + 1], ids[i + 1][j], ids[i + 1][j + 1], h);
      }
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    return g;
  }
}

// ── 马体比例（局部米） ───────────────────────────────────────────────────

/** 躯干站：[x, 背线, 腹线, 半宽]。胸深、腰略收、臀圆，鞍位（x −0.3…0.06）背线略凹。 */
const TORSO: readonly (readonly [number, number, number, number])[] = [
  [0.63, 0.06, -0.05, 0.06],
  [0.56, 0.17, -0.15, 0.135],
  [0.43, 0.215, -0.215, 0.168],
  [0.25, 0.215, -0.245, 0.175],
  [0.05, 0.198, -0.25, 0.17],
  [-0.15, 0.205, -0.24, 0.168],
  [-0.35, 0.245, -0.21, 0.178],
  [-0.51, 0.25, -0.15, 0.172],
  [-0.62, 0.18, -0.07, 0.14],
  [-0.68, 0.075, 0.0, 0.06],
];

/** 躯干在 x 处的截面（线性插值）：中心高、竖半轴、侧半轴。 */
function torsoAt(x: number): { cy: number; a: number; b: number } {
  const T = TORSO;
  let i = 0;
  while (i < T.length - 2 && x < T[i + 1][0]) i++;
  const [x0, t0, b0, w0] = T[i];
  const [x1, t1, b1, w1] = T[i + 1];
  const u = Math.min(1, Math.max(0, (x0 - x) / (x0 - x1)));
  const top = t0 + (t1 - t0) * u;
  const bot = b0 + (b1 - b0) * u;
  return { cy: (top + bot) / 2, a: (top - bot) / 2, b: w0 + (w1 - w0) * u };
}

/** 躯干表面点：θ 从背脊（0）经外侧（π/2，+z）到腹（π），负 θ 走内侧；k = 外扩倍数。 */
function torsoPt(x: number, th: number, k = 1, off = 0): V3 {
  const s = torsoAt(x);
  return [
    x,
    s.cy + (s.a * k + off) * Math.cos(th),
    (s.b * k + off) * Math.sin(th),
  ];
}

/** 颈：胸内 → 项（头顶后），前探上扬的拱颈。[x, y, 前后半轴, 侧半轴]。 */
const NECK: readonly (readonly [number, number, number, number])[] = [
  [0.42, 0.09, 0.17, 0.128],
  [0.55, 0.25, 0.145, 0.11],
  [0.66, 0.39, 0.12, 0.094],
  [0.74, 0.5, 0.1, 0.082],
  [0.78, 0.585, 0.09, 0.076],
];
/** 头：项 → 吻，长脸微收下颌。[x, y, 额向半轴, 侧半轴, 颌向半轴]。 */
const HEAD: readonly (readonly [number, number, number, number, number])[] = [
  [0.78, 0.635, 0.09, 0.08, 0.095],
  [0.865, 0.615, 0.097, 0.09, 0.13],
  [0.96, 0.55, 0.086, 0.08, 0.108],
  [1.045, 0.465, 0.073, 0.068, 0.084],
  [1.105, 0.39, 0.066, 0.062, 0.07],
  [1.13, 0.35, 0.045, 0.045, 0.048],
];

/** 腿关节链 [x, y, 半径]（最后两站是蹄）。前腿收（腾跃）、后腿蹬；hi = 抬高的那条。 */
function legChain(
  front: boolean,
  hi: boolean,
): (readonly [number, number, number])[] {
  if (front) {
    return hi
      ? [
          [0.4, -0.02, 0.078],
          [0.45, -0.19, 0.062],
          [0.64, -0.26, 0.048],
          [0.56, -0.41, 0.036],
          [0.6, -0.47, 0.044],
          [0.635, -0.52, 0.05],
        ]
      : [
          [0.38, -0.02, 0.078],
          [0.42, -0.2, 0.062],
          [0.58, -0.33, 0.048],
          [0.5, -0.48, 0.036],
          [0.53, -0.54, 0.044],
          [0.555, -0.59, 0.05],
        ];
  }
  return hi
    ? [
        [-0.45, 0.0, 0.1],
        [-0.36, -0.23, 0.07],
        [-0.56, -0.36, 0.048],
        [-0.7, -0.48, 0.036],
        [-0.75, -0.53, 0.044],
        [-0.79, -0.575, 0.05],
      ]
    : [
        [-0.47, 0.0, 0.1],
        [-0.4, -0.25, 0.07],
        [-0.6, -0.38, 0.048],
        [-0.68, -0.52, 0.036],
        [-0.71, -0.57, 0.044],
        [-0.735, -0.61, 0.05],
      ];
}

/**
 * 一匹马的几何（带 position / normal / color，索引网格；Kit.geo 合批时与部件色 0xffffff 相乘不变色）。
 * seed = 摆马序号：决定哪条前 / 后腿抬高、尾巴甩向，同号永远同形。
 */
export function horseGeometry(
  look: HorseLook,
  desktop: boolean,
  seed = 0,
): THREE.BufferGeometry {
  const m = new Mesher();
  const D = desktop;
  const flip = seed % 2 === 1;
  const { coat, mane } = look;

  // 躯干（截面平行 yz：切向固定 +x，表面函数 torsoPt 与之严格一致，绣毯 / 颈圈按它贴）
  const tIdx = D ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] : [0, 2, 4, 6, 8, 9];
  m.loft(
    tIdx.map((i) => {
      const [x] = TORSO[i];
      const s = torsoAt(x);
      return { p: [x, s.cy, 0] as V3, a: s.a, b: s.b };
    }),
    D ? 10 : 7,
    coat,
    { uHint: [0, 1, 0], cap0: 0.03, cap1: 0.03 },
  );

  // 颈 + 头
  const nIdx = D ? [0, 1, 2, 3, 4] : [0, 2, 4];
  m.loft(
    nIdx.map((i) => ({
      p: [NECK[i][0], NECK[i][1], 0] as V3,
      a: NECK[i][2],
      b: NECK[i][3],
    })),
    D ? 8 : 6,
    coat,
    { cap0: null, cap1: 0.02 },
  );
  const hIdx = D ? [0, 1, 2, 3, 4, 5] : [0, 1, 3, 5];
  m.loft(
    hIdx.map((i) => ({
      p: [HEAD[i][0], HEAD[i][1], 0] as V3,
      a: HEAD[i][2],
      b: HEAD[i][3],
      an: HEAD[i][4],
    })),
    D ? 8 : 6,
    coat,
    { cap0: 0.02, cap1: 0.025 },
  );
  // 双耳（前竖微外撇）
  for (const e of [-1, 1]) {
    m.loft(
      [
        { p: [0.765, 0.695, e * 0.048], a: 0.034, b: 0.023 },
        { p: [0.78, 0.765, e * 0.056], a: 0.026, b: 0.017 },
        { p: [0.805, 0.825, e * 0.063], a: 0.004, b: 0.004 },
      ],
      4,
      coat,
      { uHint: [1, 0, 0], cap0: null, cap1: null },
    );
  }
  // 眼（深色杏核）
  for (const e of [-1, 1])
    m.blob([0.923, 0.623, e * 0.08], [0.026, 0.021, 0.012], EYE, D ? 6 : 4, 2);

  // 四肢：关节链 → 管（蹄两站上金 / 深色），前后各一条抬高；flip 换左右
  const legN = D ? 5 : 4;
  for (const front of [true, false]) {
    for (const side of [1, -1]) {
      const hi = (side === 1) !== flip;
      const z = (front ? 0.095 : 0.1) * side;
      const ch = legChain(front, hi);
      const use = D ? ch : [ch[0], ch[2], ch[3], ch[5]];
      m.loft(
        use.map((q, i) => ({
          p: [q[0], q[1], z] as V3,
          a: q[2],
          b: q[2] * 0.92,
          c: i >= use.length - (D ? 2 : 1) ? GOLD : undefined,
        })),
        legN,
        coat,
        { cap0: null, cap1: 0.012 },
      );
    }
  }

  // 尾：根部上翘后飘落，甩向随 seed
  const tz = flip ? -0.04 : 0.04;
  const tail: St[] = [
    { p: [-0.64, 0.13, 0], a: 0.05, b: 0.04 },
    { p: [-0.75, 0.17, tz * 0.3], a: 0.065, b: 0.05 },
    { p: [-0.86, 0.1, tz * 0.7], a: 0.075, b: 0.045 },
    { p: [-0.92, -0.05, tz], a: 0.07, b: 0.04 },
    { p: [-0.93, -0.22, tz * 1.2], a: 0.055, b: 0.032 },
    { p: [-0.885, -0.36, tz * 1.5], a: 0.012, b: 0.01 },
  ];
  m.loft(D ? tail : [tail[0], tail[2], tail[4], tail[5]], D ? 6 : 4, mane, {
    cap0: null,
    cap1: null,
  });

  // 卷鬃：沿颈脊一绺绺向外（+z）垂卷，内侧少几绺；额前一撮额发
  const crest = (f: number): { p: V3; dir: V3 } => {
    const k = Math.min(NECK.length - 2, Math.floor(f * (NECK.length - 1)));
    const u = f * (NECK.length - 1) - k;
    const A = NECK[k];
    const B = NECK[k + 1];
    const c: V3 = [A[0] + (B[0] - A[0]) * u, A[1] + (B[1] - A[1]) * u, 0];
    const t = norm([B[0] - A[0], B[1] - A[1], 0]);
    const back = norm(cross(Z, t));
    const a = A[2] + (B[2] - A[2]) * u;
    return { p: add(c, mul(back, a * 0.92)), dir: t };
  };
  const locks = D ? [0.12, 0.3, 0.48, 0.66, 0.84] : [0.3, 0.72];
  for (const side of D ? [1, -1] : [1]) {
    for (let li = 0; li < locks.length; li++) {
      if (side < 0 && li % 2 === 0) continue;
      const { p, dir } = crest(locks[li]);
      const s = side > 0 ? 1 : 0.8;
      const P0 = add(p, [0, 0.015, 0]);
      const P1 = add(P0, [-0.06 * s, -0.03, side * 0.05 * s]);
      const P2 = add(P1, [-0.04 * s, -0.1 * s, side * 0.035 * s]);
      const P3 = add(P2, [0.03 * s, -0.06 * s, side * 0.008]);
      const sts: St[] = [
        { p: P0, a: 0.06 * s, b: 0.022 },
        { p: P1, a: 0.068 * s, b: 0.026 },
        { p: P2, a: 0.048 * s, b: 0.02 },
        { p: P3, a: 0.008, b: 0.006 },
      ];
      m.loft(D ? sts : [sts[0], sts[1], sts[3]], D ? 4 : 3, mane, {
        uHint: dir,
        cap0: 0.01,
        cap1: null,
      });
    }
  }
  if (D) {
    m.loft(
      [
        { p: [0.77, 0.715, 0], a: 0.03, b: 0.02 },
        { p: [0.84, 0.705, 0.012], a: 0.035, b: 0.018 },
        { p: [0.89, 0.665, 0.02], a: 0.006, b: 0.006 },
      ],
      4,
      mane,
      { uHint: [0, 0, 1], cap0: 0.01, cap1: null },
    );
  }

  // 宝鞍：鞍座（前低后翘的鞍尾）+ 鞍桥金头
  const saddle: St[] = [
    { p: [0.08, 0.245, 0], a: 0.04, b: 0.12 },
    { p: [0.03, 0.235, 0], a: 0.065, b: 0.182 },
    { p: [-0.1, 0.235, 0], a: 0.07, b: 0.192 },
    { p: [-0.22, 0.245, 0], a: 0.07, b: 0.19 },
    { p: [-0.3, 0.28, 0], a: 0.07, b: 0.168 },
    { p: [-0.335, 0.33, 0], a: 0.04, b: 0.1 },
  ];
  m.loft(
    D ? saddle : [saddle[0], saddle[2], saddle[4], saddle[5]],
    D ? 8 : 6,
    look.tack,
    { uHint: [0, 1, 0], cap0: 0.02, cap1: 0.02 },
  );
  m.blob([0.085, 0.31, 0], [0.035, 0.045, 0.045], GOLD, D ? 6 : 4, D ? 3 : 2);

  // 绣毯：贴躯干外扩，两侧下垂；下缘金边 + 尖角流苏
  const cols = D
    ? [0.07, -0.02, -0.11, -0.2, -0.29, -0.36]
    : [0.07, -0.14, -0.36];
  const rowsTh = D ? [0.5, 0.95, 1.36] : [0.5, 1.36];
  const hint = (q: V3): V3 => [q[0], torsoAt(q[0]).cy, 0];
  for (const side of [1, -1]) {
    m.sheet(
      rowsTh.map((th) => cols.map((x) => torsoPt(x, side * th, 1, 0.012))),
      look.cloth,
      hint,
    );
    const trim = cols.map(
      (x, j) =>
        [
          torsoPt(x, side * 1.36, 1, 0.014),
          torsoPt(x, side * (j % 2 ? 1.5 : 1.66), 1, 0.014),
        ] as const,
    );
    m.sheet([trim.map((t) => t[0]), trim.map((t) => t[1])], GOLD, hint);
  }

  // 颈圈（胸前金带 + 宝石垂饰）：颈根放样一圈鼓带
  {
    const A = NECK[0];
    const B = NECK[1];
    const f = 0.42;
    const c: V3 = [A[0] + (B[0] - A[0]) * f, A[1] + (B[1] - A[1]) * f, 0];
    const t = norm([B[0] - A[0], B[1] - A[1], 0]);
    const a = A[2] + (B[2] - A[2]) * f;
    const b = A[3] + (B[3] - A[3]) * f;
    m.loft(
      [
        { p: add(c, mul(t, -0.035)), a: a * 1.01, b: b * 1.01 },
        { p: c, a: a * 1.07 + 0.008, b: b * 1.07 + 0.008 },
        { p: add(c, mul(t, 0.035)), a: a * 1.01, b: b * 1.01 },
      ],
      D ? 10 : 6,
      GOLD,
      { cap0: null, cap1: null },
    );
    const front = add(c, mul(norm(cross(Z, t)), -(a * 1.07 + 0.02)));
    m.blob(
      add(front, [0, -0.04, 0]),
      [0.026, 0.034, 0.02],
      look.jewel,
      D ? 6 : 4,
      D ? 3 : 2,
    );
  }

  // 辔头：鼻革 + 额带两圈；面颊金花
  {
    const band = (k: number, f: number, w: number, cc: number) => {
      const A = HEAD[k];
      const B = HEAD[k + 1];
      const c: V3 = [A[0] + (B[0] - A[0]) * f, A[1] + (B[1] - A[1]) * f, 0];
      const t = norm([B[0] - A[0], B[1] - A[1], 0]);
      const a = A[2] + (B[2] - A[2]) * f;
      const b = A[3] + (B[3] - A[3]) * f;
      const an = A[4] + (B[4] - A[4]) * f;
      m.loft(
        [
          {
            p: add(c, mul(t, -w / 2)),
            a: a + 0.003,
            b: b + 0.003,
            an: an + 0.003,
          },
          { p: c, a: a + 0.014, b: b + 0.014, an: an + 0.014 },
          {
            p: add(c, mul(t, w / 2)),
            a: a + 0.003,
            b: b + 0.003,
            an: an + 0.003,
          },
        ],
        D ? 8 : 6,
        cc,
        { cap0: null, cap1: null },
      );
    };
    band(3, 0.55, 0.035, look.tack);
    if (D) {
      band(0, 0.5, 0.03, look.tack);
      for (const e of [-1, 1])
        m.blob([0.86, 0.59, e * 0.097], [0.03, 0.03, 0.01], GOLD_HI, 6, 2);
    }
  }

  // 羽冠：两耳之间金座 + 向后飘的羽
  m.blob([0.765, 0.725, 0], [0.03, 0.02, 0.03], GOLD, D ? 6 : 4, 2);
  const plume: St[] = [
    { p: [0.763, 0.735, 0], a: 0.026, b: 0.018 },
    { p: [0.745, 0.845, 0], a: 0.05, b: 0.028 },
    { p: [0.695, 0.925, 0], a: 0.045, b: 0.024 },
    { p: [0.62, 0.965, 0], a: 0.006, b: 0.005 },
  ];
  m.loft(D ? plume : [plume[0], plume[1], plume[3]], D ? 6 : 4, look.plume, {
    cap0: null,
    cap1: null,
  });

  // 马镫 + 镫带；杆口金箍（背上、腹下）
  for (const e of [-1, 1]) {
    const S = HORSE_STIRRUP;
    if (D) {
      m.loft(
        [
          { p: [S.x, 0.24, e * 0.192], a: 0.012, b: 0.005 },
          { p: [S.x, S.y + 0.03, e * S.z], a: 0.012, b: 0.005 },
        ],
        4,
        look.tack,
        { uHint: [1, 0, 0], cap0: null, cap1: null },
      );
    }
    m.blob([S.x, S.y, e * S.z], [0.045, 0.028, 0.022], GOLD, D ? 5 : 4, 2);
  }
  const pt = torsoAt(0.14);
  m.blob(
    [0.14, pt.cy + pt.a + 0.004, 0],
    [0.055, 0.022, 0.055],
    GOLD_HI,
    D ? 8 : 5,
    2,
  );
  m.blob(
    [0.14, pt.cy - pt.a - 0.004, 0],
    [0.05, 0.02, 0.05],
    GOLD_HI,
    D ? 8 : 5,
    2,
  );

  // 花面（外侧 +z）鞍侧金花宝石
  if (D) {
    const q = torsoPt(-0.12, 1.02, 1, 0.022);
    m.blob(q, [0.05, 0.05, 0.012], GOLD_HI, 8, 2);
    m.blob(add(q, [0, 0, 0.008]), [0.026, 0.026, 0.012], look.jewel, 6, 2);
  }
  return m.build();
}
