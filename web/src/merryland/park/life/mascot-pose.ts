/**
 * 皮索人偶骨架 · 姿态（由 mascot-rig.ts 拆出）：双骨 IK、日常动作 / 合影招牌 Pose 目标计算。
 */
import * as THREE from "three";
import { TAU, clamp, smooth, sub } from "./mascot-shape.ts";
import type { Face, HandKind } from "./mascot-shape.ts";
import type { MascotPhotoPose, MascotRigState } from "./mascot-rig.ts";

// ── 双骨 IK：肩 → 肘 → 手套中心 ─────────────────────────────────────────

export const _ik = {
  u: new THREE.Vector3(),
  w: new THREE.Vector3(),
  ud: new THREE.Vector3(),
  e: new THREE.Vector3(),
  fd: new THREE.Vector3(),
  bd: new THREE.Vector3(),
  x: new THREE.Vector3(),
  y: new THREE.Vector3(),
  m: new THREE.Matrix4(),
};

/**
 * 求上臂朝向（写 outQ，躯干系）与肘屈角（返回，rad）。约定：静止时上臂 / 前臂沿局部 −y，
 * 肘屈 = 前臂绕局部 x 转 −flex、弯向局部 +z；pole = 肘尖大致朝向；够不着时把目标拉回最大臂展。
 */
export function solveArm(
  S: THREE.Vector3,
  T: THREE.Vector3,
  pole: THREE.Vector3,
  a: number,
  b: number,
  out: THREE.Quaternion,
): number {
  const k = _ik;
  k.u.subVectors(T, S);
  let L = k.u.length();
  if (L < 1e-4) k.u.set(0, -1, 0);
  else k.u.multiplyScalar(1 / L);
  L = clamp(L, Math.abs(a - b) + 1e-3, a + b - 1e-3);
  const cosA = clamp((a * a + L * L - b * b) / (2 * a * L), -1, 1);
  k.w.copy(pole).addScaledVector(k.u, -pole.dot(k.u));
  if (k.w.lengthSq() < 1e-8) k.w.set(0, 0, -1).addScaledVector(k.u, -k.u.z);
  if (k.w.lengthSq() < 1e-8) k.w.set(1, 0, 0);
  k.w.normalize();
  k.ud
    .copy(k.u)
    .multiplyScalar(cosA)
    .addScaledVector(k.w, Math.sqrt(1 - cosA * cosA));
  k.e.copy(S).addScaledVector(k.ud, a);
  k.fd.copy(S).addScaledVector(k.u, L).sub(k.e).normalize();
  k.bd.copy(k.fd).addScaledVector(k.ud, -k.fd.dot(k.ud));
  if (k.bd.lengthSq() < 1e-8) k.bd.copy(k.w).multiplyScalar(-1);
  k.bd.normalize();
  k.y.copy(k.ud).multiplyScalar(-1);
  k.x.crossVectors(k.y, k.bd);
  out.setFromRotationMatrix(k.m.makeBasis(k.x, k.y, k.bd));
  return Math.acos(clamp(k.fd.dot(k.ud), -1, 1));
}

// ── 姿态目标 ────────────────────────────────────────────────────────────

export interface PoseTarget {
  face: Face;
  handL: HandKind;
  /** 手套中心目标（躯干系）+ 肘尖朝向。 */
  readonly tL: THREE.Vector3;
  readonly pL: THREE.Vector3;
  readonly tR: THREE.Vector3;
  readonly pR: THREE.Vector3;
  /** 腿 [rx, ry, rz]（rx < 0 = 向前迈）。 */
  readonly legL: THREE.Vector3;
  readonly legR: THREE.Vector3;
  /** 骨盆 / 躯干 [rx 前倾, ry 扭, rz 侧歪]。 */
  readonly pelvis: THREE.Vector3;
  readonly torso: THREE.Vector3;
  /** 头额外 [yaw, pitch(+ 抬头), roll(+ 向自身右侧歪)]。 */
  readonly head: THREE.Vector3;
  /** true = 忽略宿主 lookYaw（peek 左右张望）。 */
  ownYaw: boolean;
  bob: number;
  jumpY: number;
  squashY: number;
  squashXZ: number;
  capPress: number;
  capLift: number;
  tailHz: number;
  tailAmp: number;
  blush: number;
  /** 双臂拉伸上限（卡通橡皮臂）。 */
  stretchMax: number;
  /** 臂长相对直距余量（> 1 让手肘自然外弓，比心时绕开头盔/大头不穿模）。 */
  armSlack: number;
}

export const POSE_SCALARS = {
  face: "normal" as Face,
  handL: "open" as HandKind,
  ownYaw: false,
  bob: 0,
  jumpY: 0,
  squashY: 1,
  squashXZ: 1,
  capPress: 0,
  capLift: 0,
  tailHz: 2,
  tailAmp: 0.25,
  blush: 1,
  stretchMax: 1.12,
  armSlack: 1.02,
};

export function newPose(): PoseTarget {
  const v = () => new THREE.Vector3();
  return {
    ...POSE_SCALARS,
    tL: v(),
    pL: v(),
    tR: v(),
    pR: v(),
    legL: v(),
    legR: v(),
    pelvis: v(),
    torso: v(),
    head: v(),
  };
}

/** 双手镜像目标：左手套中心 (x, y, z) + 肘尖朝向 (px, py, pz)，右手 x 取反。 */
export function mirror(
  P: PoseTarget,
  x: number,
  y: number,
  z: number,
  px: number,
  py: number,
  pz: number,
): void {
  P.tL.set(x, y, z);
  P.tR.set(-x, y, z);
  P.pL.set(px, py, pz);
  P.pR.set(-px, py, pz);
}

/** 表情 + 尾巴摇摆频率 / 幅度。 */
export function mood(
  P: PoseTarget,
  face: Face,
  hz: number,
  amp = P.tailAmp,
): void {
  P.face = face;
  P.tailHz = hz;
  P.tailAmp = amp;
}

/** 手叉腰（e = +1 左手）。 */
export function handOnHip(P: PoseTarget, e: number): void {
  const t = e > 0 ? P.tL : P.tR;
  const p = e > 0 ? P.pL : P.pR;
  t.set(e * 0.41, 0.15, 0.05);
  p.set(e, 0.15, -0.7);
}

/** 跳跃循环（周期 2.4 s）：蓄力 0.25 s → 腾空 0.58 s（+0.42 m）→ 落地缓冲。返回腾空进度（−1 = 不在空中）。 */
export function jumpCycle(P: PoseTarget, ph: number): number {
  if (ph < 0.25) {
    const k = smooth(ph / 0.25);
    P.squashY = 1 - 0.12 * k;
    P.squashXZ = 1 + 0.08 * k;
    mirror(P, 0.42, -0.05, -0.2, 0.3, 0, -1);
    P.pelvis.x = 0.12 * k;
    return -1;
  }
  if (ph < 0.83) {
    // 大字腾空：双臂高举、双腿八字外撇、帽子滞空弹起
    const f = (ph - 0.25) / 0.58;
    P.jumpY = 0.42 * 4 * f * (1 - f);
    P.squashY = 1 + 0.08 * (1 - smooth(f * 2));
    P.squashXZ = 1 - 0.04 * (1 - smooth(f * 2));
    mirror(P, 0.74, 1.12, 0.06, 1, -0.4, 0);
    P.legL.set(0.18, 0.32, 0.34);
    P.legR.set(0.18, -0.32, -0.34);
    P.capLift = 0.04;
    return f;
  }
  const land = Math.sin(clamp((ph - 0.83) / 0.18, 0, 1) * Math.PI);
  P.squashY = 1 - 0.1 * land;
  P.squashXZ = 1 + 0.07 * land;
  mirror(P, 0.5, 0.35, 0.2, 0.3, 0, -1);
  return -1;
}

export function computePose(P: PoseTarget, st: MascotRigState): void {
  Object.assign(P, POSE_SCALARS);
  for (const v of [P.legL, P.legR, P.pelvis, P.torso, P.head]) v.set(0, 0, 0);
  const t = st.clock;
  const mt = Math.max(0, st.modeT);
  const w = clamp(st.walkAmp, 0, 1);
  // 默认：双臂自然下垂（肘微屈、肘尖朝后）+ 呼吸 + 轻微摇摆
  mirror(P, 0.43, -0.2 + Math.sin(t * 2.1) * 0.012, 0.1, 0.3, 0, -1);
  P.pelvis.z = 0.025 * Math.sin(t * 1.1);
  P.head.z = 0.04 * Math.sin(t * 0.9);
  switch (st.mode) {
    case "idle":
    case "walk":
      if (w > 0.01) {
        const s = Math.sin(st.stride);
        P.tL.z -= 0.22 * w * s;
        P.tR.z += 0.22 * w * s;
        P.legL.x = -0.5 * w * s;
        P.legR.x = 0.5 * w * s;
        P.bob = 0.045 * w * Math.abs(Math.cos(st.stride)) - 0.02 * w;
        P.pelvis.set(0.05 * w, 0.1 * w * s, 0.05 * w * s);
        P.torso.y = -0.08 * w * s;
        P.head.z -= 0.03 * w * s;
        mood(P, "normal", 2 + 2.5 * w, 0.3 + 0.1 * w);
      }
      break;
    case "greet":
    case "bye":
      // greet = 右手挥；bye = 双手交替挥 + 微后仰
      P.tR.set(-0.52 + 0.1 * Math.sin(mt * 9), 0.98, 0.2);
      P.pR.set(-1, -0.6, -0.2);
      if (st.mode === "bye") {
        P.tL.set(0.52 - 0.1 * Math.sin(mt * 9 + 1.2), 0.98, 0.2);
        P.pL.set(1, -0.6, -0.2);
        P.pelvis.x = -0.04;
      }
      P.head.z = 0.12 * Math.sin(mt * 2.2);
      P.pelvis.z = 0.05 * Math.sin(mt * 4.5);
      mood(P, "happy", 5, 0.45);
      break;
    case "five":
      // 0.22 s 高举右手蓄力 → 前拍清晰击掌 + 左手欢呼 → 原地小跳庆祝
      if (mt < 0.22) {
        P.tR.set(-0.34, 0.96 + 0.08 * smooth(mt / 0.22), 0.36);
        P.pR.set(-1, -0.35, -0.35);
        P.tL.set(0.46, 0.86, 0.16);
        P.pL.set(1, -0.4, -0.2);
        P.pelvis.y = 0.1 * smooth(mt / 0.22);
        P.face = "happy";
      } else if (mt < 0.68) {
        P.tR.set(-0.18, 1.06, 0.64);
        P.pR.set(-1, -0.45, 0);
        P.tL.set(0.5, 0.94, 0.18);
        P.pL.set(1, -0.4, -0.2);
        P.pelvis.x = 0.08;
        P.face = "happy";
      } else {
        const c = mt - 0.68;
        P.jumpY = 0.12 * Math.abs(Math.sin(c * 7)) * clamp(1 - c / 1.8, 0, 1);
        mirror(P, 0.55, 1 + 0.06 * Math.sin(c * 14), 0.12, 1, -0.5, 0);
        P.tR.y = 1 + 0.06 * Math.sin(c * 14 + 1);
        mood(P, "happy", 6, 0.5);
      }
      break;
    case "ready":
      mirror(P, 0.07, 0.12, 0.4, 1, -0.3, -0.3);
      P.bob = 0.015 * Math.sin(t * 4);
      P.head.z = 0.1;
      P.tailHz = 3.5;
      break;
    case "photo":
      photoPose(P, st.photoPose ?? "peace", mt, t);
      break;
    case "spin":
      // 原地转圈（转角由骨架按 modeT 计算）+ 双臂打开 + 笑眯眼
      mirror(P, 0.82, 0.58, 0.02, 0.3, -1, -0.3);
      P.legL.z = 0.1;
      P.legR.z = -0.1;
      P.bob = 0.03 * Math.abs(Math.sin(mt * 5));
      mood(P, "happy", 5, 0.5);
      break;
    case "hop": {
      // 两次小跳，跳到最高点拍手
      const ph = mt % 0.5;
      P.jumpY = 0.14 * Math.sin((ph / 0.5) * Math.PI);
      mirror(
        P,
        0.06 + 0.22 * (0.5 + 0.5 * Math.cos((ph / 0.5) * TAU)),
        0.62,
        0.38,
        1,
        -0.6,
        -0.2,
      );
      const land = clamp(
        Math.max(0, 1 - ph / 0.08) + Math.max(0, (ph - 0.42) / 0.08),
        0,
        1,
      );
      P.squashY = 1 - 0.06 * land;
      P.squashXZ = 1 + 0.04 * land;
      mood(P, "happy", 6, 0.5);
      break;
    }
    case "peek":
      // 右手搭帽檐远眺，左手叉腰，左右张望
      P.tR.set(-0.14, 1.1, 0.5);
      P.pR.set(-1, -0.2, 0);
      handOnHip(P, 1);
      P.ownYaw = true;
      P.head.set(0.45 * Math.sin(mt * 1.7), 0.06, 0);
      P.pelvis.set(0.08, 0.15 * Math.sin(mt * 1.7 - 0.4), 0);
      P.stretchMax = 1.2;
      break;
    case "balloon":
      // 仰头星星眼 + 胸前拍手蹦跶
      mirror(
        P,
        0.05 + 0.12 * (0.5 + 0.5 * Math.cos(t * 12)),
        0.55,
        0.36,
        1,
        -0.6,
        -0.2,
      );
      P.jumpY = 0.05 * Math.abs(Math.sin(t * 6));
      P.pelvis.x = -0.06;
      mood(P, "star", 6, 0.55);
      break;
  }
}

/** 五套合影招牌 Pose。 */
export function photoPose(
  P: PoseTarget,
  pose: MascotPhotoPose,
  mt: number,
  t: number,
): void {
  switch (pose) {
    case "peace":
      // 左手高举斜外侧比耶（前臂轻晃），右手叉腰，头向右歪 0.24 rad，右脚向后踮起
      P.handL = "v";
      P.tL.set(0.56, 1.12 + 0.03 * Math.sin(t * 5), 0.14);
      P.pL.set(1, -0.2, 0);
      handOnHip(P, -1);
      P.head.z = 0.24;
      P.legR.set(0.55, 0, -0.05);
      P.pelvis.set(0.02, 0.08, -0.04);
      mood(P, "happy", 4);
      break;
    case "heart":
      // 双臂柔弧向两侧外展绕开圆头与帽冠，双手在帽顶上方轻触围出紧凑圆润爱心（零穿头穿帽、9:16 票根不切肘）
      mirror(P, 0.11, 1.54, 0.24, 1.35, 0.22, 0.3);
      P.armSlack = 1.24;
      P.stretchMax = 1.88;
      P.pelvis.z = 0.05 * Math.sin(t * 2.2);
      P.head.z = -0.07 * Math.sin(t * 2.2);
      P.blush = 1.25;
      mood(P, "happy", 4);
      break;
    case "jump":
      mood(P, jumpCycle(P, mt % 2.4) >= 0 ? "star" : "happy", 6, 0.5);
      P.stretchMax = 1.15;
      break;
    case "cool":
      // 右手按帽檐（帽子前压），左手指向镜头，身体潇洒微侧、单膝微曲，Wink
      P.tR.set(-0.25, 1.16, 0.43);
      P.pR.set(-1, -0.3, -0.3);
      P.handL = "point";
      P.tL.set(0.3, 0.62 + 0.015 * Math.sin(t * 3), 0.62);
      P.pL.set(1, -0.5, 0);
      P.pelvis.set(0, 0.25, 0.06);
      P.head.set(-0.18, 0, -0.1);
      P.legL.set(-0.15, 0.1, 0.08);
      P.capPress = 0.3;
      P.stretchMax = 1.22;
      mood(P, "wink", 2);
      break;
    case "hug":
      // 身体前倾、歪头，双臂向前下方敞开挥动，小尾巴高速摇
      mirror(P, 0.52, 0.22 + 0.06 * Math.sin(t * 5), 0.42, 1, -0.5, -0.3);
      P.tR.y = 0.22 + 0.06 * Math.sin(t * 5 + 1.4);
      P.pelvis.x = 0.14;
      P.head.set(0, -0.06, 0.14);
      mood(P, "happy", 7, 0.55);
      break;
  }
}
