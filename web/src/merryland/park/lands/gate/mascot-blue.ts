/**
 * 正门群雕 · 蓝河马（照 gatestone_01）：浅天蓝皮肤、宽扁嘴筒张口笑、头顶黄褐小角、带眉大眼；
 * 深蓝白点背带裤 + 白背带橙扣 + 胸前粉色盾形围兜（深藏青 P），白卷边裤口、蓝色大脚白趾甲；
 * 宽弓步蹲（游客左腿向左伸直、右腿屈膝），身体略向右倾，双臂上举成 V 托云牌底沿，身后左侧一截短尾。
 * 坐标：景石局部系（+z 朝游客，y 离地高）。
 */
import * as THREE from "three";
import { atlasGeo, type Kit } from "../../kits/legacy.ts";
import {
  faceTo,
  frame,
  lathe,
  lathePatch,
  slabGeo,
  sweep,
  type Sweep,
} from "../../kits/plush.ts";
import {
  BOARD_FRONT,
  HORN,
  LAYOUT,
  WHITE,
  dotAt,
  foot,
  hand,
  hippoHead,
  seg,
  topY,
} from "./mascot-parts.ts";

const SKIN = 0x8ccdf0;
const PANTS = 0x1d4fb8;
const BIB = 0xe8508e;
const BUTTON = 0xf39a1e;

/** 梨形身体轮廓 [半径, 高]（身底 = 石顶上 0.48 m，肩 ≈ 0.8）。 */
const BODY: readonly (readonly [number, number])[] = [
  [0, 0],
  [0.3, 0.04],
  [0.47, 0.15],
  [0.54, 0.32],
  [0.52, 0.5],
  [0.45, 0.66],
  [0.34, 0.8],
  [0.2, 0.9],
  [0, 0.95],
];

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** 无端帽变半径管（端头都埋进身体 / 手 / 脚里）。 */
function tube(
  k: Kit,
  D: boolean,
  c: number,
  pts: readonly THREE.Vector3[],
  rad: (t: number) => number,
  n?: number,
  rs?: number,
): Sweep {
  const S = seg(D);
  const sw = sweep(
    new THREE.CatmullRomCurve3([...pts], false, "centripetal"),
    n ?? (D ? 16 : S.tube[1]),
    rs ?? S.tube[0],
    rad,
  );
  k.geo(c, sw.geo);
  return sw;
}

/** 盾形围兜轮廓（上平下尖，宽 w 高 h，原点居中）。 */
function shieldOutline(w: number, h: number, n: number): THREE.Vector2[] {
  const hw = w / 2;
  const top = h / 2;
  const side = -h * 0.08;
  const pts: THREE.Vector2[] = [];
  const rc = 0.035;
  // 逆时针：右上圆角 → 左上圆角 → 左侧 → 下尖 → 右侧
  for (let i = 0; i <= 4; i++) {
    const a = (i / 4) * (Math.PI / 2);
    pts.push(
      new THREE.Vector2(
        hw - rc + Math.cos(a) * rc,
        top - rc + Math.sin(a) * rc,
      ),
    );
  }
  for (let i = 0; i <= 4; i++) {
    const a = Math.PI / 2 + (i / 4) * (Math.PI / 2);
    pts.push(
      new THREE.Vector2(
        -hw + rc + Math.cos(a) * rc,
        top - rc + Math.sin(a) * rc,
      ),
    );
  }
  pts.push(new THREE.Vector2(-hw, side));
  // 下半：两段向下收拢的弧，尖头略圆
  for (let i = 1; i < n; i++) {
    const t = i / n;
    const x = -hw * (1 - t);
    const y = side - (h / 2 + side) * Math.sin((t * Math.PI) / 2) - 0.0;
    pts.push(new THREE.Vector2(x * (1 - 0.15 * t), y));
  }
  pts.push(new THREE.Vector2(0, -h / 2));
  for (let i = n - 1; i >= 1; i--) {
    const t = i / n;
    const x = hw * (1 - t);
    const y = side - (h / 2 + side) * Math.sin((t * Math.PI) / 2);
    pts.push(new THREE.Vector2(x * (1 - 0.15 * t), y));
  }
  pts.push(new THREE.Vector2(hw, side));
  return pts;
}

/** 腿：hip → mid → ankle，深蓝白点裤管 + 白卷边裤口 + 蓝脚踝 + 大脚。 */
function leg(
  k: Kit,
  D: boolean,
  pts: readonly THREE.Vector3[],
  footYaw: number,
  dots: number,
): void {
  const S = seg(D);
  const r0 = 0.2;
  const r1 = 0.155;
  const rad = (t: number) => r0 + (r1 - r0) * t;
  const sw = tube(k, D, PANTS, pts, rad);
  // 白点（绕裤管错落）
  for (let i = 0; i < dots; i++) {
    const t = 0.12 + (i / dots) * 0.62;
    const a = i * 2.4 + 0.6;
    const s = sw.at(t, a, 0.004);
    dotAt(k, D, WHITE, s.p, s.n, 0.042);
  }
  // 卷边裤口：沿裤管末段鼓一圈白边
  const c = (t: number) => sw.point(t);
  const end = c(1);
  const dir = end.clone().sub(c(0.94)).normalize();
  const cuffPts = [c(0.8), c(0.9), end, end.clone().addScaledVector(dir, 0.03)];
  tube(
    k,
    D,
    WHITE,
    cuffPts,
    (u) =>
      rad(0.8 + 0.2 * Math.min(1, u)) +
      0.034 * Math.pow(Math.sin(Math.PI * Math.min(1, u * 0.92 + 0.04)), 0.5),
    D ? 10 : 6,
  );
  // 脚踝 + 大脚（脚心落在石面）
  const ankle = end.clone().addScaledVector(dir, 0.04);
  k.ball(
    SKIN,
    r1 * 0.95,
    ankle.x,
    ankle.y,
    ankle.z,
    S.ball[0] - 6,
    S.ball[1] - 4,
  );
  const fx = ankle.x + Math.sin(footYaw) * 0.06;
  const fz = ankle.z + Math.cos(footYaw) * 0.06;
  foot(k, D, SKIN, V(fx, topY(fx) - 0.005, fz), footYaw, 3, 1.12);
}

export function blueHippo(k: Kit, sk: Kit, D: boolean): void {
  const S = seg(D);
  const P = LAYOUT.blue;
  const bx = P.x + 0.08;
  const bz = P.z;
  const G = topY(bx);
  const by = G + 0.48;
  const ry = 0.12;
  const rz = -0.1;
  const Mb = frame(bx, by, bz, ry, 0, rz);
  const W = (x: number, y: number, z: number) => V(x, y, z).applyMatrix4(Mb);
  const kb = k.at(bx, by, bz, ry, 0, rz);

  // ── 身体 + 背带裤 ──
  const L = lathe(BODY, S.lathe[1], S.lathe[0]);
  L.geo.dispose();
  const tWaist = L.tOf(0.56);
  // 皮肤只做裤腰以上（以下全被裤身盖住，省面）
  kb.geo(
    SKIN,
    lathePatch(
      L,
      tWaist - 0.04,
      1,
      -Math.PI,
      Math.PI,
      0,
      D ? 12 : 6,
      S.lathe[0],
    ),
  );
  kb.geo(
    PANTS,
    lathePatch(L, 0, tWaist, -Math.PI, Math.PI, 0.018, D ? 12 : 6, S.lathe[0]),
  );
  // 裤身白点（前胸围兜处让开）
  const rows = D ? 4 : 2;
  const per = D ? 9 : 6;
  for (let r = 0; r < rows; r++) {
    const h = 0.12 + (r / (rows - 1 || 1)) * 0.38;
    for (let i = 0; i < per; i++) {
      const th = ((i + (r % 2) * 0.5) / per) * Math.PI * 2 - Math.PI;
      if (Math.abs(th) < 0.42 && h > 0.28) continue;
      const s = L.at(L.tOf(h), th + Math.sin(i * 3.7 + r) * 0.12, 0.022);
      dotAt(kb, D, WHITE, s.p, s.n, 0.045);
    }
  }
  // 粉色盾形围兜 + 深藏青 P
  const shH = 0.48;
  const sc = L.at(L.tOf(shH), 0, 0.03);
  const [sry, srx] = faceTo(sc.n);
  kb.geo(
    BIB,
    slabGeo(shieldOutline(0.36, 0.34, D ? 8 : 4), 0.03, 0.012, D ? 2 : 1),
    sc.p.x,
    sc.p.y,
    sc.p.z,
    sry,
    srx,
  );
  const skb = sk.at(bx, by, bz, ry, 0, rz);
  const pp = sc.p.clone().addScaledVector(sc.n, 0.033);
  skb.geo(
    0xffffff,
    atlasGeo("pBadge", 0.24),
    pp.x,
    pp.y + 0.01,
    pp.z,
    sry,
    srx,
  );
  // 白背带：盾顶两角上肩，没入头下；橙色大扣
  for (const sx of [-1, 1]) {
    const path: [number, number][] = [
      [0.3, 0.63],
      [0.36, 0.72],
      [0.46, 0.81],
      [0.66, 0.9],
    ];
    const pts = path.map(([th, h]) => L.at(L.tOf(h), th * sx, 0.026).p);
    tube(kb, D, WHITE, pts, () => 0.03, D ? 10 : 5, D ? 8 : 5);
    const b = L.at(L.tOf(0.62), 0.3 * sx, 0.05);
    const [bry, brx] = faceTo(b.n);
    kb.at(b.p.x, b.p.y, b.p.z, bry, brx).ball(
      BUTTON,
      0.052,
      0,
      0,
      0,
      S.ball[0] - 6,
      S.ball[1] - 4,
      1,
      1,
      0.62,
    );
  }

  // ── 头：坐在肩上，微侧向右、略仰 ──
  const hc = W(0.04, 0.95, 0.12);
  hippoHead(k.at(hc.x, hc.y, hc.z, 0.14, -0.06, -0.08, 1.15), D, {
    skin: SKIN,
    iris: 0x2f6fd0,
    horn: HORN,
    brows: true,
    ears: true,
  });

  // ── 腿：游客左腿向左伸直，右腿屈膝 ──
  const hipL = W(-0.24, 0.14, 0.02);
  const hipR = W(0.24, 0.12, 0.04);
  const axL = bx - 1.12;
  leg(
    k,
    D,
    [
      hipL,
      V(hipL.x - 0.46, topY(axL) + 0.42, bz + 0.1),
      V(axL, topY(axL) + 0.2, bz + 0.2),
    ],
    -1.1,
    D ? 9 : 4,
  );
  const axR = bx + 0.5;
  leg(
    k,
    D,
    [
      hipR,
      V(bx + 0.48, G + 0.58, bz + 0.3),
      V(axR, topY(axR) + 0.2, bz + 0.24),
    ],
    0.35,
    D ? 8 : 4,
  );

  // ── 双臂上举托云牌底沿（手贴牌底沿正面，掌心朝牌）──
  const B = LAYOUT.board;
  const Mbd = frame(B.x, B.y, B.z, 0, B.rx, B.rz);
  const onBoard = (x: number, y: number) =>
    V(x - B.x, y, BOARD_FRONT + 0.05).applyMatrix4(Mbd);
  const arm = (sx: number, target: THREE.Vector3, elbowOut: number) => {
    const sh = W(0.3 * sx, 0.74, 0.02);
    const wrist = target.clone();
    const mid = sh.clone().lerp(wrist, 0.5);
    mid.x += elbowOut * sx;
    mid.z += 0.12;
    tube(k, D, SKIN, [sh, mid, wrist], (t) => 0.13 - 0.03 * t);
    const dir = wrist
      .clone()
      .sub(mid)
      .normalize()
      .add(V(0, 1.2, 0))
      .normalize();
    hand(k, D, SKIN, wrist, dir, V(0, 0.15, -1).normalize(), false, 1.12);
  };
  arm(-1, onBoard(-1.25, -0.74 - 0.16), 0.16);
  arm(1, onBoard(0.1, -1.07 - 0.16), 0.3);

  // ── 短尾：身后左侧，尖头微翘 ──
  const t0 = W(-0.28, 0.16, -0.36);
  tube(
    k,
    D,
    SKIN,
    [t0, W(-0.58, 0.16, -0.52), W(-0.84, 0.28, -0.56)],
    (t) => 0.1 - 0.05 * t,
    D ? 12 : 6,
  );
  const tip = W(-0.84, 0.28, -0.56);
  k.ball(SKIN, 0.05, tip.x, tip.y, tip.z, S.ball[0] - 6, S.ball[1] - 4);
}
