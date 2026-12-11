/**
 * 正门群雕 · 薄荷绿恐龙（照 gatestone_01 云牌左上）：攀在云牌左沿前，圆嘴筒张口笑的大头探出牌外，
 * 一手按在太阳旁、一手扒牌沿，一腿屈膝踩住牌面、一腿沿牌沿垂下；深青短裤白卷边裤口，背上圆钝小背棘，小尾巴。
 * 全部画在云牌局部系里（随牌后仰）：x / y 为牌面坐标（m，板心为原点），z 从牌正面 BOARD_FRONT 起算，不穿牌。
 */
import * as THREE from "three";
import type { Kit } from "../../kits/legacy.ts";
import { frame, lathe, lathePatch, sweep } from "../../kits/plush.ts";
import {
  BOARD_FRONT,
  HORN,
  LAYOUT,
  TOENAIL,
  WHITE,
  basisEuler,
  capsule,
  hand,
  hippoHead,
  seg,
} from "./mascot-parts.ts";

const MINT = 0x8fdcc0;
const SHORTS = 0x3f9f8e;
const SPIKE = 0x72c6ad;

const V = THREE.Vector3;
/** 牌面坐标 → 云牌局部点（dz 为离牌正面的距离）。 */
const bv = (x: number, y: number, dz: number) => new V(x, y, BOARD_FRONT + dz);

/** 恐龙身体轮廓 [半径, 高]（梨形，底为胯）。 */
const BODY: readonly (readonly [number, number])[] = [
  [0, 0],
  [0.2, 0.04],
  [0.28, 0.15],
  [0.3, 0.3],
  [0.28, 0.46],
  [0.23, 0.6],
  [0.14, 0.7],
  [0, 0.75],
];

/** 恐龙离地 3 m 以上，肢体管比近景河马省段（端头都埋进身体 / 手 / 脚，不封口）。 */
function tube(
  k: Kit,
  D: boolean,
  c: number,
  pts: readonly THREE.Vector3[],
  r0: number,
  r1: number,
  n = 10,
): void {
  const curve = new THREE.CatmullRomCurve3([...pts], false, "centripetal");
  k.geo(
    c,
    sweep(
      curve,
      D ? n : Math.max(1, Math.ceil(n / 2)),
      D ? 12 : 6,
      (t) => r0 + (r1 - r0) * t,
    ).geo,
  );
}

/** 任意朝向的大圆脚：up = 脚背朝向，toe = 脚尖朝向，p 为脚底心。 */
function footAt(
  k: Kit,
  D: boolean,
  p: THREE.Vector3,
  up: THREE.Vector3,
  toe: THREE.Vector3,
  size: number,
): void {
  const [bw, bh] = seg(D).ball;
  const [ry, rx, rz] = basisEuler(up, toe);
  const f = k.at(p.x, p.y, p.z, ry, rx, rz, size);
  f.ball(MINT, 0.2, 0, 0.09, 0.03, bw - 2, bh - 2, 0.5, 0.85, 1.15);
  for (let i = 0; i < 3; i++) {
    const a = (i - 1) * 0.42;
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

/** 腿：短裤腿（到 cut）+ 白卷边裤口 + 薄荷绿小腿。 */
function leg(
  k: Kit,
  D: boolean,
  hip: THREE.Vector3,
  knee: THREE.Vector3,
  ankle: THREE.Vector3,
  cut: number,
): void {
  const end = hip.clone().lerp(knee, cut);
  const dir = knee.clone().sub(hip).normalize();
  tube(k, D, SHORTS, [hip, end], 0.155, 0.15, 3);
  tube(
    k,
    D,
    WHITE,
    [
      end.clone().addScaledVector(dir, -0.045),
      end.clone().addScaledVector(dir, 0.04),
    ],
    0.168,
    0.165,
    1,
  );
  tube(k, D, MINT, [end, knee, ankle], 0.13, 0.105, 9);
}

export function dinoClimber(k: Kit, _sk: Kit, D: boolean): void {
  const B = LAYOUT.board;
  const kb = k.at(B.x, B.y, B.z, 0, B.rx, B.rz);
  const [lw, lh] = D ? [28, 18] : [14, 9];
  // 身体：胯在牌左下沿前，上身斜向左上贴着牌左沿（前面转向游客偏右）
  const body = lathe(BODY, lh, lw);
  const base = bv(-1.5, -0.52, 0.34);
  const RY = 0.3;
  const RZ = 0.5;
  const M = frame(base.x, base.y, base.z, RY, 0, RZ);
  const kd = kb.at(base.x, base.y, base.z, RY, 0, RZ);
  kd.geo(MINT, body.geo);
  // 短裤补丁顶点对齐身体网格行（否则低模下补丁弦与身体弦交错，出锯齿）
  const row = (h: number) => Math.round(body.tOf(h) * lh);
  const w1 = row(0.3);
  kd.geo(SHORTS, lathePatch(body, 0, w1 / lh, 0, Math.PI * 2, 0.014, w1, lw));
  const P = (h: number, th: number, off = 0) =>
    body.at(body.tOf(h), th, off).p.applyMatrix4(M);
  // 背棘：左后背一列圆钝小包
  for (let i = 0; i < 4; i++) {
    const s = body.at(body.tOf(0.24 + i * 0.12), -2.05, 0);
    const out = s.p.clone().addScaledVector(s.n, 0.075 - i * 0.008);
    capsule(
      kd,
      SPIKE,
      s.p.clone().addScaledVector(s.n, -0.02),
      out,
      0.052 - i * 0.004,
      D ? 10 : 6,
      D ? 7 : 4,
    );
  }
  // 头：探到牌左外侧，脸转向游客偏右
  const kh = kb.at(-1.97, 0.44, BOARD_FRONT + 0.3, 0.32, -0.05, 0.14, 1.08);
  hippoHead(kh, D, {
    skin: MINT,
    iris: 0x3d6fb0,
    horn: HORN,
    muzzleW: 0.85,
    eye: 1.05,
    open: 1,
    lite: true,
  });
  // 右手：越过胸前按在太阳左上，张开五指、掌心贴牌
  const shR = P(0.55, 1.3, -0.06);
  const wR = bv(-1.44, 0.4, 0.09);
  tube(
    kb,
    D,
    MINT,
    [
      shR,
      shR
        .clone()
        .lerp(wR, 0.5)
        .add(new V(0, -0.03, 0.16)),
      wR,
    ],
    0.105,
    0.085,
  );
  hand(kb, D, MINT, wR, new V(0.5, 0.86, 0.05), new V(0, 0, -1), true, 1.25);
  // 左手：贴着牌左沿绕到牌背抱住（正面只见上臂；手机档省掉牌背的手）
  const shL = P(0.55, -1.3, -0.06);
  const wL = bv(-1.7, 0.06, -0.44);
  tube(
    kb,
    D,
    MINT,
    [shL, bv(-1.94, 0.08, 0), bv(-1.92, 0.06, -0.24), wL],
    0.105,
    0.08,
  );
  if (D) hand(kb, D, MINT, wL, new V(0.9, 0.3, 0), new V(0, 0, 1), false, 0.9);
  else kb.ball(MINT, 0.1, wL.x, wL.y, wL.z, 8, 6);
  // 屈膝腿：膝盖抬到胯前，脚掌踩在牌面上（脚尖朝右上）
  const toeB = new V(0.3, 1, 0).normalize();
  const footB = bv(-1.1, -0.36, 0.03);
  const ankleB = footB
    .clone()
    .add(new V(0, 0, 0.16))
    .addScaledVector(toeB, -0.06);
  leg(kb, D, P(0.1, 0.9, -0.08), bv(-1.3, -0.44, 0.56), ankleB, 0.84);
  footAt(kb, D, footB, new V(0, 0, 1), toeB, 1.05);
  // 垂腿：沿牌左沿垂下，脚尖朝前下
  const kneeH = bv(-1.66, -0.74, 0.42);
  const ankleH = bv(-1.68, -0.96, 0.4);
  leg(kb, D, P(0.08, -0.5, -0.08), kneeH, ankleH, 0.5);
  const toeH = new V(0.05, -0.55, 0.85).normalize();
  const upH = new V(0, 0.85, 0.55).normalize();
  footAt(
    kb,
    D,
    ankleH.clone().addScaledVector(upH, -0.11).addScaledVector(toeH, 0.03),
    upH,
    toeH,
    1,
  );
  // 小尾巴：从左后胯伸出，尖端上翘
  const root = P(0.12, -2.4, -0.04);
  const tip = bv(-2.1, -0.36, 0.14);
  const tc = new THREE.CatmullRomCurve3(
    [root, bv(-1.97, -0.52, 0.2), tip],
    false,
    "centripetal",
  );
  kb.geo(MINT, sweep(tc, D ? 10 : 5, D ? 12 : 6, (t) => 0.11 - 0.075 * t).geo);
  kb.ball(MINT, 0.035, tip.x, tip.y, tip.z, D ? 10 : 6, D ? 7 : 4);
}
