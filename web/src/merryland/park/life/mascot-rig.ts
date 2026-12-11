/**
 * 笑满天官方吉祥物「皮索（PIXEL）」高精卡通人偶骨架（IDOK-644）：层级关节 + 四套表情 + 五套合影招牌 Pose +
 * 日常彩蛋动作 + 星星 / 爱心 / 彩纸粒子。
 *
 * - 园区正门 / 中国城巡游（life/mascot.ts）与全园偶遇互动（extras/eggs/mascot.ts）共用；宿主每帧调 update()，不自起动画循环。
 * - 造型：身高约 2.05 m、头身比约 1 : 2.15 的大头萌系人偶；晴空蓝绒毛、奶油白吻部、海魂牛仔背带裤（白波点 + 鎏金扣 +
 *   红白 P 徽）、藏青棒球帽、米奇式白手套（蓝白罗纹护腕）、蓝白撞色圆头大运动鞋、蓬松小圆尾。
 * - 渲染：每个关节一个 Mesh，全部共用 ToonSet.make('mld-mascot-rig') 顶点色卡通材质（墨线 + 免洗墙 + NPC 近镜让镜 +
 *   夜间提亮）；该材质归 ToonSet 所有，dispose() 只释放本骨架自建的几何与粒子材质。
 * - 局部系：面朝 +z，脚底 y = 0；皮索自身左侧 = 局部 +x。
 * - 随机：全部用按名字播种的确定性哈希（眨眼 / 耳颤 / 粒子散布），不用全局随机数，可录制回放。
 */
import * as THREE from "three";
import type { MldTier } from "../core/types.ts";
import type { ToonSet } from "../style/toon.ts";
import {
  BLUSH,
  CAP_PIVOT,
  CAP_TILT,
  CHEEK_R,
  EAR_AT,
  EYE_Y,
  FORE,
  FUR,
  HAND,
  HEAD_PIVOT,
  LEG_AT,
  LOOK_PITCH_MAX,
  LOOK_YAW_MAX,
  PELVIS_Y,
  SHOULDER,
  Sculpt,
  TAIL_AT,
  TAU,
  UPPER,
  clamp,
  follow,
  frame,
  hash,
  heartGeo,
  onEll,
  sculptCap,
  sculptEar,
  sculptFace,
  sculptFore,
  sculptHand,
  sculptHead,
  sculptLeg,
  sculptTail,
  sculptTorso,
  sculptUpper,
  smooth,
  starGeo,
} from "./mascot-shape.ts";
import type { Face, HandKind, V3 } from "./mascot-shape.ts";
import { FX_KINDS, makePool, spawnPool, stepPool } from "./mascot-fx.ts";
import type { FxKind, FxPool } from "./mascot-fx.ts";
import { computePose, newPose, photoPose, solveArm } from "./mascot-pose.ts";

export type MascotPhotoPose = "peace" | "heart" | "jump" | "cool" | "hug";
export const MASCOT_PHOTO_POSES: readonly MascotPhotoPose[] = [
  "peace",
  "heart",
  "jump",
  "cool",
  "hug",
];

export const MASCOT_PHOTO_POSE_LABEL: Readonly<
  Record<MascotPhotoPose, string>
> = {
  peace: "元气比耶",
  heart: "头顶比心",
  jump: "腾空抓拍",
  cool: "压帽耍酷",
  hug: "贴贴招手",
};

export type MascotAnimState =
  | "idle"
  | "walk"
  | "greet"
  | "five"
  | "ready"
  | "photo"
  | "bye"
  | "spin"
  | "hop"
  | "peek"
  | "balloon";

export interface MascotRigState {
  /** 当前动作状态 */
  readonly mode: MascotAnimState;
  /** 当前状态已经过时间（秒） */
  readonly modeT: number;
  /** 园区时钟（秒） */
  readonly clock: number;
  /** 步态相位（弧度） */
  readonly stride: number;
  /** 走路强度 0..1 */
  readonly walkAmp: number;
  /** 合影招牌动作（mode === 'photo' 时生效） */
  readonly photoPose?: MascotPhotoPose;
  /** 头部相对身体的注视偏移 yaw（弧度，自动限幅 ±0.55 rad） */
  readonly lookYaw?: number;
  /** 头部俯仰（弧度，正值 = 抬头；看玩家或抬头看气球，限幅 ±0.35 rad） */
  readonly lookPitch?: number;
  /** 与相机 / 玩家的水平距离（米）：超过 MASCOT_FAR_M 换远景合并网格（1 DC、肢体定格、根照常走），不给 = 一直近景 */
  readonly viewM?: number;
}

export interface MascotRigHandle {
  readonly root: THREE.Group;
  readonly triangles: number;
  /** 放置并推进全部关节动画 + 表情 + 彩蛋星星/爱心粒子。 */
  update(
    dt: number,
    x: number,
    y: number,
    z: number,
    yaw: number,
    state: MascotRigState,
  ): void;
  /** 触发一阵星星/爱心粒子迸发（击掌、切 pose、拍票根、看到气球时调用）。 */
  burstFx(kind: "stars" | "hearts" | "confetti"): void;
  /** 同步夜间轻微提亮（0..1，夜晚人偶脸不黑）。 */
  setNight(night: number): void;
  dispose(): { geometries: number; materials: number };
}

// ── 骨架 ────────────────────────────────────────────────────────────────

interface Arm {
  readonly e: number;
  readonly arm: THREE.Group;
  readonly upper: THREE.Mesh;
  readonly forearm: THREE.Group;
  readonly fore: THREE.Mesh;
  readonly hand: THREE.Group;
  readonly variants: Partial<Record<HandKind, THREE.Mesh>>;
  /** 肩在躯干系的位置。 */
  readonly S: THREE.Vector3;
  readonly q: THREE.Quaternion;
  flex: number;
  stretch: number;
}

/**
 * 远景 LOD（12-09 手机性能）：近景约 18 个部件各 1 DC；超距把当前可见部件按根局部系合成一张网格（1 DC），
 * 肢体定格、根位置 / 朝向照常跟随（人物不消失，只牺牲远处肢体动画）。滞回 FAR_HYST_M 防边界来回切。
 */
const MASCOT_FAR_M = { desktop: 60, mobile: 26 } as const;
const FAR_HYST_M = 4;

export function createMascotRig(
  toon: ToonSet,
  opts?: { tier?: MldTier; name?: string },
): MascotRigHandle {
  const desktop = (opts?.tier ?? toon.tier) === "desktop";
  const q = desktop ? 1 : 0.6;
  const material = toon.make({
    key: "mld-mascot-rig",
    ink: true,
    noMoodWash: true,
    clear: true,
    clearMode: "npc",
    night: true,
  });
  const name = opts?.name ?? "mld-mascot-rig";
  let seed = 7;
  for (let i = 0; i < name.length; i++)
    seed = (seed * 31 + name.charCodeAt(i)) % 100003;

  /** 常驻可见（计三角面）的网格；备选表情 / 手势不计。 */
  let triangles = 0;
  const mesh = (
    parent: THREE.Object3D,
    label: string,
    build: (S: Sculpt) => void,
    base = true,
    shadow = true,
  ) => {
    const S = new Sculpt(q);
    build(S);
    const m = new THREE.Mesh(S.build(), material);
    m.name = `${name}:${label}`;
    m.castShadow = desktop && shadow;
    m.receiveShadow = true;
    parent.add(m);
    if (base) triangles += m.geometry.attributes.position.count / 3;
    return m;
  };
  const group = (parent: THREE.Object3D, label: string, at: V3 = [0, 0, 0]) => {
    const g = new THREE.Group();
    g.name = `${name}:${label}`;
    g.position.set(at[0], at[1], at[2]);
    parent.add(g);
    return g;
  };

  // 层级：root → pelvis → torso → (tail, headPivot → head / ears / cap / faces, armL/R → forearm → hand)；
  //       pelvis → legL/R；root → fxGroup
  const root = new THREE.Group();
  root.name = name;
  const pelvis = group(root, "pelvis", [0, PELVIS_Y, 0]);
  const torso = group(pelvis, "torso");
  mesh(torso, "torso", sculptTorso);
  const tail = group(torso, "tail", TAIL_AT);
  mesh(tail, "tail", sculptTail);
  const headPivot = group(torso, "headPivot", HEAD_PIVOT);
  headPivot.rotation.order = "YXZ";
  mesh(headPivot, "head", sculptHead);
  const ears = [1, -1].map((e) => {
    const ear = group(headPivot, e > 0 ? "earL" : "earR", [
      e * EAR_AT[0],
      EAR_AT[1],
      EAR_AT[2],
    ]);
    ear.rotation.set(0, e * 0.22, -e * 0.42);
    mesh(ear, "ear", sculptEar);
    return ear;
  });
  const cap = group(headPivot, "cap", CAP_PIVOT);
  cap.rotation.x = CAP_TILT;
  mesh(cap, "cap", sculptCap);

  // 表情子组（visible 切换零开销）；常态 / 星星眼的眼睛网格以眼心为原点，眨眼时纵向压扁
  const faces = {} as Record<Face, THREE.Group>;
  let blinkEyes: THREE.Mesh | null = null;
  for (const f of ["normal", "happy", "wink", "star"] as const) {
    const fg = group(headPivot, `face-${f}`);
    const base = f === "normal";
    if (f === "normal" || f === "star") {
      const eyes = mesh(
        fg,
        `${f}-eyes`,
        (S) => sculptFace(S, f, "eyes"),
        base,
        false,
      );
      eyes.geometry.translate(0, -EYE_Y, 0).computeBoundingSphere();
      eyes.position.y = EYE_Y;
      if (base) blinkEyes = eyes;
    }
    mesh(fg, `${f}-face`, (S) => sculptFace(S, f, "mouth"), base, false);
    fg.visible = base;
    faces[f] = fg;
  }
  // 腮红：两片各绕自身圆心 CPU 缩放（比心时 1.25×）
  const blushAt = [-1, 1].map((e) =>
    onEll([e * 0.24, 0.27, 0.22], CHEEK_R, e * 0.27, 0.3, 0.004),
  );
  const blush = mesh(
    headPivot,
    "blush",
    (S) => {
      for (const s of blushAt)
        S.ell(BLUSH, [0, 0, 0], [0.066, 0.042, 0.01], 10, 5, frame(s.p, s.n));
    },
    true,
    false,
  );
  const blushPos = blush.geometry.attributes.position as THREE.BufferAttribute;
  const blushBase = Float32Array.from(blushPos.array as Float32Array);

  // 手臂：arm（肩，IK 四元数）→ upper 网格（拉伸 y）；forearm（肘屈）→ fore 网格；hand → 手套（左手三种手势）
  const arms: Arm[] = [1, -1].map((e) => {
    const arm = group(torso, e > 0 ? "armL" : "armR", [
      e * SHOULDER[0],
      SHOULDER[1],
      SHOULDER[2],
    ]);
    const upper = mesh(arm, "upper", sculptUpper);
    const forearm = group(arm, e > 0 ? "forearmL" : "forearmR", [0, -UPPER, 0]);
    mesh(forearm, "elbow", (S) =>
      S.ell(FUR, [0, 0, 0], [0.074, 0.074, 0.074], 9, 6),
    );
    const fore = mesh(forearm, "fore", sculptFore);
    const hand = group(forearm, e > 0 ? "handL" : "handR", [0, -FORE, 0]);
    const variants: Arm["variants"] = {
      open: mesh(hand, "hand-open", (S) => sculptHand(S, e, "open")),
    };
    if (e > 0) {
      for (const k of ["v", "point"] as const) {
        const m = mesh(hand, `hand-${k}`, (S) => sculptHand(S, e, k), false);
        m.visible = false;
        variants[k] = m;
      }
    }
    const S = arm.position.clone();
    return {
      e,
      arm,
      upper,
      forearm,
      fore,
      hand,
      variants,
      S,
      q: new THREE.Quaternion(),
      flex: 0.3,
      stretch: 1,
    };
  });
  const legs = [1, -1].map((e) => {
    const leg = group(pelvis, e > 0 ? "legL" : "legR", [
      e * LEG_AT[0],
      LEG_AT[1],
      LEG_AT[2],
    ]);
    leg.rotation.order = "XZY";
    mesh(leg, "leg", (S) => sculptLeg(S, e));
    return leg;
  });

  // 粒子组：8 金星 + 6 粉心 + 10 彩纸，各一个 InstancedMesh（自建无光照材质，dispose 时释放）
  const fxGroup = group(root, "fxGroup");
  const fxMaterial = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    side: THREE.DoubleSide,
  });
  fxMaterial.name = "mld-mascot-fx";
  const pools: Record<FxKind, FxPool> = {
    stars: makePool("stars", starGeo(0.07, 0.03, 0.02), fxMaterial, 8),
    hearts: makePool("hearts", heartGeo(0.06, 0.02), fxMaterial, 6),
    confetti: makePool(
      "confetti",
      new THREE.PlaneGeometry(0.055, 0.032),
      fxMaterial,
      10,
    ),
  };
  for (const k of FX_KINDS) fxGroup.add(pools[k].mesh);

  // ── 运行时状态（全部阻尼跟随 PoseTarget） ──
  const P = newPose();
  const tgtQ = new THREE.Quaternion();
  const legRot = [new THREE.Vector3(), new THREE.Vector3()];
  const pelvisRot = new THREE.Vector3();
  const torsoRot = new THREE.Vector3();
  const live = {
    first: true,
    disposed: false,
    face: "normal" as Face,
    handL: "open" as HandKind,
    blush: 1,
  };
  const prev = {
    mode: null as MascotAnimState | null,
    pose: undefined as MascotPhotoPose | undefined,
    jumpPh: 0,
  };
  const body = { spin: 0, spinBase: 0, y: 0, vy: 0, sqY: 1, sqXZ: 1 };
  const head = { yaw: 0, pitch: 0, roll: 0 };
  const capS = { press: 0, lift: 0, y: 0, v: 0 };
  const tailS = { phase: 0, hz: 2, amp: 0.25 };
  const clock = {
    blink: 0,
    blinks: 0,
    nextBlink: 2 + hash(seed) * 1.5,
    heart: 0,
  };
  const earT = { t: 0, n: 0, next: 2.6 + hash(seed + 5) * 1.2 };

  const setFace = (f: Face) => {
    if (f === live.face) return;
    faces[live.face].visible = false;
    faces[f].visible = true;
    live.face = f;
  };
  const setHandL = (h: HandKind) => {
    if (h === live.handL) return;
    for (const [k, m] of Object.entries(arms[0].variants))
      if (m) m.visible = k === h;
    live.handL = h;
  };
  /** 腮红两片各绕自身圆心缩放（前半顶点 = 右颊，后半 = 左颊）。 */
  const applyBlush = (s: number) => {
    const A = blushPos.array as Float32Array;
    for (let i = 0; i < A.length; i += 3) {
      const c = blushAt[i < A.length / 2 ? 0 : 1].p;
      for (let j = 0; j < 3; j++)
        A[i + j] = c[j] + (blushBase[i + j] - c[j]) * s;
    }
    blushPos.needsUpdate = true;
  };
  const burst = (kind: FxKind) => {
    if (!live.disposed) spawnPool(pools[kind], seed);
  };

  /** 推进全部关节：d = 限幅后的帧时长。 */
  const step = (
    d: number,
    x: number,
    y: number,
    z: number,
    yaw: number,
    st: MascotRigState,
  ) => {
    const snap = live.first;
    live.first = false;
    computePose(P, st);
    const mt = Math.max(0, st.modeT);
    const isPhoto = st.mode === "photo";

    // 模式切换：旋转基准对齐整圈、计时器复位
    if (st.mode !== prev.mode || st.photoPose !== prev.pose) {
      if (st.mode === "spin") body.spinBase = Math.round(body.spin / TAU) * TAU;
      clock.heart = 0.9;
      prev.jumpPh = 0;
      prev.mode = st.mode;
      prev.pose = st.photoPose;
    }
    // 旋转：spin 每 2 s 一整圈（1.2 s 转完），其余时间回落到最近整圈
    if (st.mode === "spin")
      body.spin =
        body.spinBase + TAU * (Math.floor(mt / 2) + smooth((mt % 2) / 1.2));
    else
      body.spin +=
        (Math.round(body.spin / TAU) * TAU - body.spin) *
        (snap ? 1 : follow(6, d));
    // 腾空瞬间自动迸发金星；比心间歇冒粉心
    if (isPhoto && st.photoPose === "jump") {
      if (prev.jumpPh < 0.25 && mt % 2.4 >= 0.25) burst("stars");
      prev.jumpPh = mt % 2.4;
    }
    if (isPhoto && st.photoPose === "heart") {
      clock.heart -= d;
      if (clock.heart <= 0) {
        burst("hearts");
        clock.heart = 1.6;
      }
    }

    const kFast = snap ? 1 : follow(14, d);
    const kMid = snap ? 1 : follow(9, d);
    const kSlow = snap ? 1 : follow(5, d);
    const kSquash = snap ? 1 : follow(30, d);

    // 根：位置 / 朝向 / 跳跃 / 挤压拉伸
    const rootY = P.jumpY + P.bob;
    const vy = d > 0 ? (rootY - body.y) / d : 0;
    const ay = d > 0 ? clamp((vy - body.vy) / d, -40, 40) : 0;
    body.y = rootY;
    body.vy = vy;
    body.sqY += (P.squashY - body.sqY) * kSquash;
    body.sqXZ += (P.squashXZ - body.sqXZ) * kSquash;
    root.position.set(x, y + rootY, z);
    root.rotation.set(0, yaw + body.spin, 0);
    root.scale.set(body.sqXZ, body.sqY, body.sqXZ);

    // 骨盆 / 躯干（呼吸起伏）/ 腿
    pelvisRot.lerp(P.pelvis, kMid);
    torsoRot.lerp(P.torso, kMid);
    pelvis.rotation.setFromVector3(pelvisRot);
    pelvis.position.y = PELVIS_Y + 0.006 * Math.sin(st.clock * 2.1);
    torso.rotation.setFromVector3(torsoRot);
    torso.scale.setScalar(1 + 0.008 * Math.sin(st.clock * 2.1));
    for (let i = 0; i < 2; i++)
      legs[i].rotation.setFromVector3(
        legRot[i].lerp(i === 0 ? P.legL : P.legR, kFast),
      );

    // 手臂：IK 目标 → 上臂四元数 / 肘屈 / 拉伸（够不着时卡通橡皮臂伸长），全部阻尼
    for (const a of arms) {
      const T = a.e > 0 ? P.tL : P.tR;
      const need = (T.distanceTo(a.S) * P.armSlack - HAND) / (UPPER + FORE);
      a.stretch += (clamp(need, 1, P.stretchMax) - a.stretch) * kMid;
      const flex = solveArm(
        a.S,
        T,
        a.e > 0 ? P.pL : P.pR,
        UPPER * a.stretch,
        FORE * a.stretch + HAND,
        tgtQ,
      );
      if (snap) a.q.copy(tgtQ);
      else a.q.slerp(tgtQ, kFast);
      a.flex += (flex - a.flex) * kFast;
      a.arm.quaternion.copy(a.q);
      a.upper.scale.set(1, a.stretch, 1);
      a.forearm.position.y = -UPPER * a.stretch;
      a.forearm.rotation.set(-a.flex, 0, 0);
      a.fore.scale.set(1, a.stretch, 1);
      a.hand.position.y = -FORE * a.stretch;
    }
    setHandL(P.handL);

    // 头：注视（限幅）+ 姿态偏置；气球彩蛋强制仰头
    const lookYaw = clamp(st.lookYaw ?? 0, -LOOK_YAW_MAX, LOOK_YAW_MAX);
    const yawT = P.ownYaw ? P.head.x : lookYaw + P.head.x;
    let pitchT =
      clamp(st.lookPitch ?? 0, -LOOK_PITCH_MAX, LOOK_PITCH_MAX) + P.head.y;
    if (st.mode === "balloon") pitchT = Math.max(pitchT, 0.28);
    head.yaw += (clamp(yawT, -0.7, 0.7) - head.yaw) * kSlow;
    head.pitch += (clamp(pitchT, -0.4, 0.4) - head.pitch) * kSlow;
    head.roll += (P.head.z - head.roll) * kMid;
    headPivot.rotation.set(-head.pitch, head.yaw, head.roll);

    // 帽子：耍酷下压 + 跳跃滞空弹起（阻尼滞后 + 加速度弹簧）
    capS.press += (P.capPress - capS.press) * kMid;
    capS.lift += (P.capLift - capS.lift) * (snap ? 1 : follow(7, d));
    capS.v += (-capS.y * 260 - capS.v * 14 - ay * 0.004) * d;
    capS.y = clamp(capS.y + capS.v * d, -0.03, 0.05);
    cap.position.y = CAP_PIVOT[1] + capS.lift + capS.y;
    cap.rotation.x = CAP_TILT + capS.press - capS.y * 2;

    // 耳朵：随机微颤 + 随上下速度扇动
    earT.t += d;
    let twitch = 0;
    if (earT.t >= earT.next) {
      const u = (earT.t - earT.next) / 0.32;
      if (u < 1) twitch = Math.sin(u * Math.PI * 3) * (1 - u) * 0.2;
      else {
        earT.n++;
        earT.t = 0;
        earT.next = 2.6 + hash(seed + earT.n * 3.3) * 1.2;
      }
    }
    const flop = clamp(-vy * 0.08, -0.25, 0.25);
    ears[0].rotation.z = -(0.42 + flop + twitch);
    ears[1].rotation.z = 0.42 + flop + twitch * 0.6;

    // 尾巴
    tailS.hz += (P.tailHz - tailS.hz) * kSlow;
    tailS.amp += (P.tailAmp - tailS.amp) * kSlow;
    tailS.phase = (tailS.phase + d * TAU * tailS.hz) % TAU;
    tail.rotation.set(
      0.15 * Math.sin(tailS.phase * 0.5),
      tailS.amp * Math.sin(tailS.phase),
      0,
    );

    // 表情 + 自然眨眼（仅常态脸，每 3.2–4.5 s 一次、0.12 s）+ 腮红
    setFace(P.face);
    let lid = 1;
    if (live.face === "normal") clock.blink += d;
    if (live.face === "normal" && clock.blink >= clock.nextBlink) {
      const u = (clock.blink - clock.nextBlink) / 0.12;
      if (u < 1) lid = 1 - 0.9 * Math.sin(u * Math.PI);
      else {
        clock.blinks++;
        clock.blink = 0;
        clock.nextBlink = 3.2 + hash(seed * 0.37 + clock.blinks * 1.7) * 1.3;
      }
    }
    if (blinkEyes) blinkEyes.scale.y = lid;
    const bl = live.blush + (P.blush - live.blush) * kMid;
    if (Math.abs(bl - live.blush) > 1e-4) {
      live.blush = bl;
      applyBlush(bl);
    }

    for (const k of FX_KINDS) stepPool(pools[k], d);
  };

  // ── 远景合并网格（懒建：第一次超距时按当时姿态合并可见部件） ──
  const farM = MASCOT_FAR_M[desktop ? "desktop" : "mobile"];
  let farMesh: THREE.Mesh | null = null;
  let isFar = false;
  const buildFar = (): THREE.Mesh => {
    root.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
    const parts: { g: THREE.BufferGeometry; m: THREE.Matrix4 }[] = [];
    let count = 0;
    const walk = (o: THREE.Object3D) => {
      if (!o.visible || o === fxGroup) return;
      if (o instanceof THREE.Mesh && !(o instanceof THREE.InstancedMesh)) {
        parts.push({
          g: o.geometry,
          m: new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld),
        });
        count += o.geometry.attributes.position.count;
      }
      for (const c of o.children) walk(c);
    };
    walk(pelvis);
    const pos = new Float32Array(count * 3);
    const nor = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const v = new THREE.Vector3();
    const nm = new THREE.Matrix3();
    let o = 0;
    for (const { g, m } of parts) {
      const P = g.attributes.position;
      const N = g.attributes.normal;
      const C = g.attributes.color;
      nm.getNormalMatrix(m);
      for (let i = 0; i < P.count; i++, o++) {
        v.fromBufferAttribute(P, i)
          .applyMatrix4(m)
          .toArray(pos, o * 3);
        v.fromBufferAttribute(N, i)
          .applyMatrix3(nm)
          .normalize()
          .toArray(nor, o * 3);
        if (C) col.set([C.getX(i), C.getY(i), C.getZ(i)], o * 3);
        else col.fill(1, o * 3, o * 3 + 3);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = `${name}:far`;
    mesh.castShadow = desktop;
    mesh.receiveShadow = true;
    mesh.visible = false;
    root.add(mesh);
    return mesh;
  };

  return {
    root,
    triangles,
    update(dt, x, y, z, yaw, st) {
      if (live.disposed) return;
      const dd = Number.isFinite(dt) ? clamp(dt, 0, 0.1) : 0;
      const vm = st.viewM;
      const far =
        vm !== undefined &&
        Number.isFinite(vm) &&
        vm > (isFar ? farM - FAR_HYST_M : farM);
      if (!far) {
        if (isFar) {
          isFar = false;
          pelvis.visible = true;
          if (farMesh) farMesh.visible = false;
        }
        step(dd, x, y, z, yaw, st);
        return;
      }
      if (!farMesh) {
        // 先按当前状态摆一次姿态再合并（从没 update 过时也是正常站姿）
        step(dd, x, y, z, yaw, st);
        farMesh = buildFar();
      }
      if (!isFar) {
        isFar = true;
        pelvis.visible = false;
        farMesh.visible = true;
      }
      root.position.set(x, y, z);
      root.rotation.set(0, yaw, 0);
      root.scale.set(1, 1, 1);
    },
    burstFx(kind) {
      burst(kind);
    },
    setNight(night) {
      material.emissiveIntensity =
        0.2 * (Number.isFinite(night) ? clamp(night, 0, 1) : 0);
    },
    dispose() {
      if (live.disposed) return { geometries: 0, materials: 0 };
      live.disposed = true;
      root.removeFromParent();
      const seen = new Set<THREE.BufferGeometry>();
      root.traverse((o) => {
        if (!(o instanceof THREE.Mesh) || seen.has(o.geometry)) return;
        seen.add(o.geometry);
        o.geometry.dispose();
        if (o instanceof THREE.InstancedMesh) o.dispose();
      });
      fxMaterial.dispose();
      return { geometries: seen.size, materials: 1 };
    },
  };
}
