/**
 * 正门群雕 · 粉河马（照 gatestone_01 实拍）：淡粉河马脸张口笑 + 金黄中分长发 + 两只金色尖角，
 * 淡薰衣草底白点 A 字背带裙（橙扣），游客左侧手屈肘举到头高招手、右侧手平伸张开，身后粉尾巴向右伸出，
 * 短粗腿大圆脚四白趾甲。整体微转向左边的蓝河马。坐标为景石局部系（+z 朝游客，y 离地高）。
 */
import * as THREE from "three";
import type { Kit } from "../../kits/legacy.ts";
import {
  bump,
  faceTo,
  lathe,
  radialGeo,
  smax,
  smoothstep,
  sweep,
} from "../../kits/plush.ts";
import {
  LAYOUT,
  WHITE,
  craniumShape,
  dotAt,
  foot,
  hand,
  hippoHead,
  seg,
  topY,
} from "./mascot-parts.ts";

const SKIN = 0xf2bccf;
const DRESS = 0xb9b1cb;
const STRAP = 0xf2dbe5;
const BUTTON = 0xf39a1e;
const HAIR = 0xebab3e;
const HAIR_D = 0xc98a24;
const HORN = 0xf2b52a;
const IRIS = 0x6f98c4;

/** 粉河马整体朝向（绕 y，负 = 转向 -x 的蓝河马）。 */
const RY = -0.3;
/** 头心（身体局部）与缩放。 */
const HEAD = {
  x: 0.02,
  y: 2.2,
  z: 0.05,
  ry: 0.12,
  rx: -0.04,
  rz: -0.14,
  s: 1.05,
} as const;

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const _ca = new THREE.Color();
const _cb = new THREE.Color();
const lerpHex = (a: number, b: number, t: number) =>
  _ca.setHex(a).lerp(_cb.setHex(b), t).getHex();

/** hippoHead 自带的头顶小角方向：头发在这里蓬起盖住它（粉河马的角另做，穿出头发）。 */
const CROWN = [-1, 1].map((sx) =>
  new THREE.Vector3(0.12 * sx, 1, -0.05).normalize(),
);

/** 发型（头心局部，与 hippoHead 同系）：颅骨外一层厚发 + 两侧 / 后背垂到肩的波浪长发；脸部方向收进头内。 */
function hairR(d: THREE.Vector3): number {
  const az = Math.atan2(d.x, d.z);
  const aaz = Math.abs(az);
  const el = Math.asin(Math.max(-1, Math.min(1, d.y)));
  const shell =
    craniumShape(d) +
    0.075 +
    0.006 * Math.sin(az * 8 + el * 2) +
    bump(d, CROWN[0], 0.07, 0.24) +
    bump(d, CROWN[1], 0.07, 0.24);
  // 垂发：绕头竖轴的顺直长帘，往下略外扩（Rh = R0 + k·下垂深）；两侧齐肩、后背垂到肩胛
  const hz = Math.hypot(d.x, d.z);
  const R0 =
    0.37 + 0.014 * Math.sin(az * 6 + 0.6) + 0.02 * smoothstep(1.2, 2.8, aaz);
  const den = d.y < 0 ? hz + 0.12 * d.y : hz;
  let hang = den > 0.02 ? R0 / den : 9;
  const yb =
    -0.48 - 0.16 * smoothstep(1.3, 2.6, aaz) - 0.025 * Math.cos(az * 7);
  if (d.y < -1e-3) hang = Math.min(hang, yb / d.y);
  hang *= 1 + 0.012 * Math.sin(el * 7 + az * 5);
  const outer = smax(shell, hang * (1 - smoothstep(0.15, 0.55, el)), 0.07);
  // 脸部：额前中分刘海（中缝发际略高、刘海下沿小波浪）→ 两侧鬓发在嘴筒后方垂下框住脸
  const fringe =
    1.05 + 0.2 * Math.exp(-((az / 0.14) ** 2)) + 0.03 * Math.sin(aaz * 22);
  const edge = mix(fringe, -0.8, smoothstep(0.66, 1.0, aaz));
  const face =
    (1 - smoothstep(edge - 0.08, edge + 0.04, el)) *
    (1 - smoothstep(1.1, 1.3, aaz));
  return mix(outer, 0.12, face);
}

function hairCol(d: THREE.Vector3): number {
  const az = Math.atan2(d.x, d.z);
  const el = Math.asin(Math.max(-1, Math.min(1, d.y)));
  const v = 0.5 + 0.5 * Math.sin(az * 15 + el * 2 + Math.sin(az * 3) * 1.2);
  return lerpHex(HAIR, HAIR_D, smoothstep(0.55, 1, v) * 0.6);
}

/** 圆管肢体（端头可选球盖）。 */
function tube(
  k: Kit,
  D: boolean,
  c: number,
  pts: readonly THREE.Vector3[],
  r0: number,
  r1: number,
  cap0: boolean,
  cap1: boolean,
  fine = 1,
): void {
  const curve = new THREE.CatmullRomCurve3([...pts], false, "centripetal");
  k.geo(
    c,
    sweep(
      curve,
      Math.max(4, Math.round((D ? 12 : 6) * fine)),
      Math.max(6, Math.round((D ? 11 : 7) * fine)),
      (t) => r0 + (r1 - r0) * t,
    ).geo,
  );
  const [bw, bh] = D ? [10, 7] : [7, 5];
  const a = pts[0];
  const b = pts[pts.length - 1];
  if (cap0) k.ball(c, r0, a.x, a.y, a.z, bw, bh);
  if (cap1) k.ball(c, r1, b.x, b.y, b.z, bw, bh);
}

/** 水平圆环（裙摆滚边 / 胸口上沿）。 */
function ring(
  k: Kit,
  c: number,
  r: number,
  tubeR: number,
  y: number,
  rs: number,
  ts: number,
): void {
  const g = new THREE.TorusGeometry(r, tubeR, rs, ts);
  g.deleteAttribute("uv");
  k.geo(c, g, 0, y, 0, 0, Math.PI / 2);
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export function pinkHippo(k: Kit, _sk: Kit, D: boolean): void {
  const { x: PX, z: PZ } = LAYOUT.pink;
  const G = topY(PX);
  const bk = k.at(PX, G, PZ, RY);
  const S = seg(D);
  const [bw, bh] = S.ball;
  // 身体（粉皮，梨形；胸口以上露在背带间）
  const body = lathe(
    [
      [0, 0.42],
      [0.3, 0.46],
      [0.4, 0.6],
      [0.42, 0.85],
      [0.4, 1.1],
      [0.39, 1.3],
      [0.4, 1.45],
      [0.38, 1.62],
      [0.3, 1.78],
      [0.16, 1.9],
      [0, 1.96],
    ],
    D ? 12 : 8,
    D ? 14 : 10,
  );
  bk.geo(SKIN, body.geo);
  // A 字背带裙：外扩下摆 + 滚边，胸口平口
  const dress = lathe(
    [
      [0.52, 0.5],
      [0.53, 0.66],
      [0.5, 0.84],
      [0.44, 1.02],
      [0.418, 1.16],
      [0.44, 1.3],
      [0.452, 1.42],
      [0.412, 1.57],
    ],
    D ? 12 : 7,
    D ? 30 : 16,
  );
  bk.geo(DRESS, dress.geo);
  ring(bk, DRESS, 0.522, 0.022, 0.5, D ? 5 : 4, D ? 32 : 16);
  ring(bk, DRESS, 0.414, 0.017, 1.57, 4, D ? 26 : 14);
  const nDots = D ? 50 : 18;
  for (let i = 0; i < nDots; i++) {
    const s = dress.at(0.07 + (0.86 * (i + 0.5)) / nDots, i * 2.39996, 0.004);
    dotAt(bk, D, WHITE, s.p, s.n, 0.03);
  }
  // 背带过肩 + 胸前橙扣
  for (const sx of [-1, 1]) {
    const tb = (h: number) => body.tOf(h);
    const pts = [
      dress.at(0.97, sx * 0.4, 0.012).p,
      body.at(tb(1.68), sx * 0.5, 0.028).p,
      body.at(tb(1.8), sx * 0.9, 0.028).p,
      body.at(tb(1.86), sx * 1.6, 0.028).p,
      body.at(tb(1.78), sx * 2.3, 0.028).p,
      dress.at(0.97, sx * 2.75, 0.012).p,
    ];
    bk.geo(
      STRAP,
      sweep(
        new THREE.CatmullRomCurve3(pts, false, "centripetal"),
        D ? 12 : 7,
        D ? 6 : 4,
        () => 0.028,
      ).geo,
    );
    const b = dress.at(0.92, sx * 0.4, 0.035);
    const [ry, rx] = faceTo(b.n);
    bk.at(b.p.x, b.p.y, b.p.z, ry, rx).ball(
      BUTTON,
      0.05,
      0,
      0,
      0,
      bw - 4,
      bh - 3,
      1,
      1,
      0.6,
    );
  }
  // 手臂：游客左侧（-x）屈肘举到头高招手，右侧（+x）平伸张开
  tube(
    bk,
    D,
    SKIN,
    [
      V(-0.3, 1.66, 0),
      V(-0.6, 1.54, 0.06),
      V(-0.78, 1.66, 0.1),
      V(-0.84, 2.06, 0.14),
    ],
    0.105,
    0.088,
    false,
    true,
  );
  hand(
    bk,
    D,
    SKIN,
    V(-0.84, 2.06, 0.14),
    V(-0.12, 1, 0.05),
    V(0, 0, -1),
    true,
    1.35,
  );
  tube(
    bk,
    D,
    SKIN,
    [
      V(0.3, 1.66, 0),
      V(0.6, 1.7, 0.04),
      V(0.86, 1.78, 0.08),
      V(1.04, 1.87, 0.12),
    ],
    0.105,
    0.088,
    false,
    true,
  );
  hand(
    bk,
    D,
    SKIN,
    V(1.04, 1.87, 0.12),
    V(0.9, 0.42, 0.08),
    V(-0.1, 0.12, 1),
    true,
    1.35,
  );
  // 短粗腿 + 大圆脚（四白趾甲，脚尖略外八）
  for (const sx of [-1, 1]) {
    tube(
      bk,
      D,
      SKIN,
      [
        V(sx * 0.19, 0.66, 0),
        V(sx * 0.22, 0.4, 0.03),
        V(sx * 0.25, 0.16, 0.07),
      ],
      0.155,
      0.14,
      false,
      false,
    );
    const fx = sx * 0.27;
    const fz = 0.12;
    const wx = PX + fx * Math.cos(RY) + fz * Math.sin(RY);
    foot(bk, D, SKIN, V(fx, topY(wx) - G, fz), sx * 0.3, 4, 1.32);
  }
  // 尾巴：从裙后伸向右后，尾尖微翘
  tube(
    bk,
    D,
    SKIN,
    [
      V(0.18, 0.76, -0.28),
      V(0.5, 0.64, -0.46),
      V(0.86, 0.6, -0.52),
      V(1.14, 0.7, -0.48),
    ],
    0.18,
    0.05,
    false,
    true,
  );
  // 头：河马脸（睫毛、张口）+ 金黄中分长发 + 两只金色尖角
  const hk = bk.at(HEAD.x, HEAD.y, HEAD.z, HEAD.ry, HEAD.rx, HEAD.rz, HEAD.s);
  hippoHead(hk, D, {
    skin: SKIN,
    iris: IRIS,
    horn: HAIR,
    lashes: true,
    eye: 1.05,
    open: 1,
  });
  hk.geo(0xffffff, radialGeo(D ? 38 : 20, D ? 26 : 12, hairR, hairCol));
  for (const sx of [-1, 1]) {
    const dir = V(sx * 0.42, 0.88, -0.08).normalize();
    const base = dir.clone().multiplyScalar(hairR(dir) - 0.05);
    const up = V(sx * 0.1, 1, 0).normalize();
    const mid = base
      .clone()
      .addScaledVector(dir, 0.11)
      .addScaledVector(up, 0.03);
    const tip = base
      .clone()
      .addScaledVector(dir, 0.19)
      .addScaledVector(up, 0.08);
    tube(hk, D, HORN, [base, mid, tip], 0.072, 0.022, false, true, 0.7);
  }
}
