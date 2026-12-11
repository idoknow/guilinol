/**
 * 旋转木马 · 骑手本人（12-10）：借出玩家 GLOL 角色（ParkPlayer.lendFigure，同破浪过山车 rider.ts），
 * 跨坐在御马鞍上随马起伏，五个姿势（扶杆 / 挥手 / 欢呼 / 展翅 / 比心）可换；抓拍从台外固定摄影位出票根。
 *
 * - 上马：flow 上座过渡里人走到马旁（玩家位置 = 状态机摆的位姿），近马 0.9 m 内一跳跨上鞍、坐姿（主城 sit 片段）；
 *   坐稳后骨盆对到鞍心、两脚 IK 踩马镫（膝往前外弯）、两手 IK 握金杆或摆姿势。下马反过来。
 * - 乘坐相机归 flow（环绕首选，C 切第一视角）：第一视角时眼位在头里，角色隐藏；抓拍倒数到快门后强制可见。
 * - 让镜焦点：park.ts 的相机 → 玩家视锥网点按「脚点 + 0.9 m 胸口」算，骑在马上时换成鞍上胸口（clearAt），自己那匹马不被抖掉。
 * - 抓拍机位：按快门时刻的转盘位姿，在骑手前外侧 3/4 方位、白石栏内（r ≈ 8.8）找一处不被朱红柱 / 别的马挡的平视位。
 *
 * 不起动画循环：插件 step 里推（乘坐相机 cam.frame 之后）。坐骑几何同 lands/china/rides.ts carousel()（马心 r、方位、起伏同式）。
 */
import * as THREE from "three";
import { MLD_PARK_Y, MLD_SITES } from "../../../contract.ts";
import type { TicketFrame } from "../../../photo/ticket-api.ts";
import { reachArm } from "../../extras/treasure/arm-ik.ts";
import type { ArmChain } from "../../player.ts";
import {
  carouselSeatSpots,
  setCarouselMine,
  type CarouselSpot,
} from "../../lands/china/rides.ts";
import { carouselMySpot } from "./game.ts";
import { CAROUSEL_RIG, carouselState } from "../../lands/china/spec.ts";
import type { GlolMove, GlolPlayerHandle } from "../../life/glol-people.ts";
import type { ModCtx } from "../../mods/host.ts";
import { groundHeight } from "../../terrain.ts";
import { CAROUSEL_RINGS } from "./cam.ts";
import { HORSE_SADDLE_Y, HORSE_SEAT_X, HORSE_STIRRUP } from "./horse.ts";
import { RIDE_ID } from "./layout.ts";

export type RiderPose = "hold" | "wave" | "cheer" | "wings" | "heart";

/** 姿势顺序（F / 触屏键轮换）与签条字样。 */
export const RIDER_POSES: readonly {
  readonly id: RiderPose;
  readonly label: string;
}[] = [
  { id: "hold", label: "扶杆" },
  { id: "wave", label: "挥手" },
  { id: "cheer", label: "欢呼" },
  { id: "wings", label: "展翅" },
  { id: "heart", label: "比心" },
];

/** lands/china/rides.ts carousel() 同值：台面高、马心高、金杆在马局部 x。 */
const DECK = 0.45;
const HORSE_Y = 1.52;
const POLE_X = 0.14;
/** 转盘面（站位脚底）离台面。 */
const ROTOR_TOP = 0.163;
/** 骨盆（胯）离鞍面顶。 */
const PELVIS_UP = 0.07;
/** 主城 sit 片段胯高（同公交 / 过山车 SEAT_DROP）：根节点先放到鞍面下这么多，再按骨盆实测微调。 */
const SIT_DROP = 0.52;
/** 踝离马镫踏面。 */
const ANKLE_UP = 0.07;
/** 离座位这么近（水平 m）开始跨上 / 跨下马。 */
const MOUNT_M = 0.9;
/** 座位回调眼位（rides.ts registerSeat 同式）：马上外移、后退、眼高。 */
const SEAT_OUT = 0.15;
const SEAT_BACK = 0.28;
const SEAT_EYE = 0.32 + 0.8;
/** 乘坐相机离座位眼位 < 它 = 第一视角（环绕臂 2.8 m）。 */
const FIRST_NEAR_M = 0.6;
/** 姿势过渡速率（1/s）。 */
const BLEND_K = 9;
/** 抓拍：摄影位离转盘心的水平半径候选（白石栏 r 9.75 外 / 朱红柱 r 7.8 与栏之间；远的柱子入画窄）、取景半高（m）、头顶离鞍面。 */
const SHOT_RS: readonly number[] = [10.6, 8.8];
const SHOT_HALF_H = 1.38;
const HEAD_UP = 0.66;
/** 前外侧 3/4 方位候选（rad，0 = 正外侧、+ = 偏骑手前方），按优先序。 */
const SHOT_PHI: readonly number[] = [0.55, 0.42, 0.68, 0.3, 0.82, 0.18, 0.95];
const COL_R = 7.8;
/** 朱红柱半宽（m）与票根取景宽高比（画框遮挡记罚用）。 */
const COL_W = 0.36;
const SHOT_ASPECT = 1.65;
const COL_CLEAR = 0.55;
const HORSE_CLEAR = 0.5;

export interface CarouselRiderOptions {
  readonly ctx: ModCtx;
  readonly group: THREE.Object3D;
  readonly mobile: boolean;
}

export interface CarouselRider {
  /** 角色已借出、正坐在马上（上 / 下马过渡外）。 */
  readonly seated: boolean;
  /** 当前座位是马（false = 马间站位）。 */
  readonly onHorse: boolean;
  readonly pose: RiderPose;
  setPose(p: RiderPose): void;
  /** 之后 s 秒内第一视角也显示角色（抓拍倒数）。 */
  holdVisible(s: number): void;
  step(dt: number, t: number): void;
  /** 让镜焦点（同 player.pose() 口径：园区局部 x / z、绝对 y 的「脚点」，胸口 = y + 0.9）；没借出 = null。 */
  clearAt(): {
    readonly x: number;
    readonly y: number;
    readonly z: number;
  } | null;
  /** t 时刻本座的台外抓拍机位（世界系，给 requestTicket.frame）。 */
  shotFrame(t: number): TicketFrame | null;
  dispose(): void;
}

type FigureHost = {
  lendFigure?: () => GlolPlayerHandle | null;
  reclaimFigure?: () => void;
  camera?: THREE.PerspectiveCamera;
  pose?: () => { readonly y: number };
};

const UP = new THREE.Vector3(0, 1, 0);
const smooth = (x: number) => {
  const k = Math.max(0, Math.min(1, x));
  return k * k * (3 - 2 * k);
};
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** 世界系转一根骨（同 arm-ik turnWorld）。 */
const _pq = new THREE.Quaternion();
const _wq = new THREE.Quaternion();
function turnWorld(o: THREE.Object3D, q: THREE.Quaternion): void {
  if (o.parent) o.parent.getWorldQuaternion(_pq);
  else _pq.identity();
  _wq.copy(_pq).invert().multiply(q).multiply(_pq);
  o.quaternion.premultiply(_wq);
  o.updateMatrixWorld(true);
}

interface Bones {
  readonly pelvis: THREE.Object3D;
  readonly spine: THREE.Object3D | null;
  readonly head: THREE.Object3D | null;
  readonly arms: readonly [ArmChain, ArmChain];
  readonly legs: readonly [ArmChain, ArmChain];
  readonly all: readonly THREE.Object3D[];
}

function bonesOf(root: THREE.Object3D): Bones | null {
  const get = (n: string) => root.getObjectByName(n) ?? null;
  const pelvis = get("pelvis");
  const arm = (s: "r" | "l"): ArmChain | null => {
    const upper = get(`upperarm_${s}`);
    const lower = get(`lowerarm_${s}`);
    const hand = get(`hand_${s}`);
    return upper && lower && hand
      ? {
          upper,
          lower,
          hand,
          tip: get(`middle_01_${s}`) ?? get(`index_01_${s}`),
          reach: 0,
        }
      : null;
  };
  const leg = (s: "r" | "l"): ArmChain | null => {
    const upper = get(`thigh_${s}`);
    const lower = get(`calf_${s}`);
    const hand = get(`foot_${s}`);
    return upper && lower && hand
      ? { upper, lower, hand, tip: null, reach: 0 }
      : null;
  };
  const ar = arm("r");
  const al = arm("l");
  const lr = leg("r");
  const ll = leg("l");
  if (!pelvis || !ar || !al || !lr || !ll) return null;
  const spine = get("spine_03") ?? get("spine_02");
  const head = get("head");
  const all: THREE.Object3D[] = [pelvis];
  if (spine) all.push(spine);
  if (head) all.push(head);
  for (const c of [ar, al, lr, ll]) all.push(c.upper, c.lower!, c.hand!);
  return { pelvis, spine, head, arms: [ar, al], legs: [lr, ll], all };
}

/** 一只手的姿势目标（骑手系：f 前 / s 外侧（右手 +）/ u 上，相对同侧肩）与肘弯向（相对同侧肩）。 */
interface HandAim {
  readonly f: number;
  readonly s: number;
  readonly u: number;
  readonly pf: number;
  readonly ps: number;
  readonly pu: number;
}

export function createCarouselRider(o: CarouselRiderOptions): CarouselRider {
  const host = o.ctx.player as unknown as FigureHost;
  const cam = host.camera ?? null;
  const site = MLD_SITES.carousel;
  const gy = groundHeight(site.x, site.z);
  const rings = o.mobile ? CAROUSEL_RINGS.mobile : CAROUSEL_RINGS.desk;
  const spots = carouselSeatSpots(rings, !o.mobile);
  const horses = spots.filter((s) => s.horse);

  const holder = new THREE.Group();
  holder.name = "china.carousel-rider";
  holder.visible = false;
  o.group.add(holder);

  let fig: GlolPlayerHandle | null = null;
  /** 模型自身朝向补偿（rad）：面朝 −z 的主城模型 = π。 */
  let turn = Math.PI;
  let bones: Bones | null = null;
  const rest = { p: [] as THREE.Vector3[], q: [] as THREE.Quaternion[], n: 0 };
  let pose: RiderPose = "hold";
  let seated = false;
  let onHorse = true;
  let seatedOnce = false;
  let blendFresh = true;
  let holdS = 0;
  let face = 0;
  let walkV = 0;
  let lastOk = false;
  const lastPos = new THREE.Vector3();
  const move: GlolMove = { facing: 0, input: 0, turn: 0 };

  // 本帧坐骑位姿（holder 局部 = 园区局部系）
  const F = new THREE.Vector3();
  const S = new THREE.Vector3();
  const saddle = new THREE.Vector3();
  const seatEye = new THREE.Vector3();
  const seatRoot = new THREE.Vector3();
  const walkPos = new THREE.Vector3();
  const qSeat = new THREE.Quaternion();
  const qWalk = new THREE.Quaternion();
  const focus = { x: 0, y: 0, z: 0 };
  let focusOk = false;

  // 手 / 脚目标（骑手系，平滑）
  const handCur = [new THREE.Vector3(), new THREE.Vector3()] as const;
  const poleCur = [new THREE.Vector3(), new THREE.Vector3()] as const;
  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const sh = new THREE.Vector3();
  const tgt = new THREE.Vector3();
  const pole = new THREE.Vector3();
  const out = new THREE.Vector3();
  const footQ = [new THREE.Quaternion(), new THREE.Quaternion()] as const;
  const qA = new THREE.Quaternion();
  const qB = new THREE.Quaternion();

  const borrow = () => {
    if (fig || !host.lendFigure) return;
    const h = host.lendFigure();
    if (!h) return;
    fig = h;
    holder.add(h.root);
    h.root.position.set(0, 0, 0);
    h.root.quaternion.identity();
    h.root.updateMatrixWorld(true);
    // 主城 figure.glb 面朝 −z（加载时外层转过 π，这里覆写朝向要补回）：按脚尖（ball 在 foot 前）判
    const ball = h.root.getObjectByName("ball_l");
    const foot = h.root.getObjectByName("foot_l");
    turn =
      ball && foot
        ? holder.worldToLocal(ball.getWorldPosition(v0)).z <
          holder.worldToLocal(foot.getWorldPosition(v1)).z
          ? Math.PI
          : 0
        : Math.PI;
    bones = bonesOf(h.root);
    rest.n = 0;
    seatedOnce = false;
    lastOk = false;
    blendFresh = true;
  };
  const release = () => {
    if (!fig) return;
    restoreBones();
    fig.root.removeFromParent();
    fig = null;
    bones = null;
    host.reclaimFigure?.();
    holder.visible = false;
    seated = false;
    focusOk = false;
  };

  /** 上一帧改过的骨先还原（片段没有的轨道不累积），再让 sit / step 求值。 */
  const restoreBones = () => {
    if (!bones) return;
    for (let i = 0; i < rest.n; i++) {
      bones.all[i]!.position.copy(rest.p[i]!);
      bones.all[i]!.quaternion.copy(rest.q[i]!);
    }
    rest.n = 0;
  };
  const saveBones = () => {
    if (!bones) return;
    const a = bones.all;
    for (let i = 0; i < a.length; i++) {
      (rest.p[i] ??= new THREE.Vector3()).copy(a[i]!.position);
      (rest.q[i] ??= new THREE.Quaternion()).copy(a[i]!.quaternion);
    }
    rest.n = a.length;
  };

  /** t 时刻 slot 那匹马的坐骑系：F 前、S 外、saddle 鞍面顶心、seatEye 座位回调眼位、seatRoot 站位 / 鞍下根点。 */
  const frameAt = (
    t: number,
    sp: CarouselSpot,
    outF: THREE.Vector3,
    outS: THREE.Vector3,
    outSaddle: THREE.Vector3,
  ) => {
    const st = carouselState(t);
    const A = st.angle + sp.a;
    const c = Math.cos(A);
    const sn = Math.sin(A);
    outF.set(c, 0, -sn);
    outS.set(sn, 0, c);
    if (sp.horse) {
      const bob =
        CAROUSEL_RIG.bobA * Math.sin(st.crank + (sp.i % 2 ? Math.PI : 0));
      outSaddle
        .set(
          site.x + sn * sp.r,
          gy + HORSE_Y + bob + HORSE_SADDLE_Y,
          site.z + c * sp.r,
        )
        .addScaledVector(outF, HORSE_SEAT_X);
    } else
      outSaddle.set(
        site.x + sn * sp.r,
        gy + DECK + ROTOR_TOP,
        site.z + c * sp.r,
      );
    return st;
  };

  /** 骑手系 → holder 局部（以 base 为原点）。 */
  const fromRider = (
    base: THREE.Vector3,
    f: number,
    s: number,
    u: number,
    outV: THREE.Vector3,
  ) =>
    outV
      .copy(base)
      .addScaledVector(F, f)
      .addScaledVector(S, s)
      .addScaledVector(UP, u);

  /** 姿势目标（side 0 = 右手 / 外侧，1 = 左手 / 内侧）。 */
  const aimOf = (
    p: RiderPose,
    side: 0 | 1,
    t: number,
    horse: boolean,
  ): HandAim => {
    const e = side === 0 ? 1 : -1;
    switch (p) {
      case "wave":
        if (side === 0)
          return {
            f: 0.14,
            s: 0.3 + 0.07 * Math.sin(t * 9),
            u: 0.32,
            pf: -0.05,
            ps: 0.5,
            pu: -0.3,
          };
        break;
      case "cheer":
        return {
          f: 0.06,
          s: e * 0.15,
          u: 0.56,
          pf: -0.25,
          ps: e * 0.45,
          pu: 0,
        };
      case "wings":
        return {
          f: -0.05,
          s: e * 0.6,
          u: 0.08 + 0.05 * Math.sin(t * 2.4 + side),
          pf: -0.3,
          ps: e * 0.3,
          pu: 0.25,
        };
      case "heart":
        return {
          f: 0.06,
          s: e * 0.03 - e * 0.17,
          u: 0.5,
          pf: -0.05,
          ps: e * 0.6,
          pu: 0.3,
        };
    }
    // 扶杆：两手一上一下握金杆（马间站位没杆 = 手自然垂在身侧前）
    if (!horse)
      return {
        f: 0.12,
        s: e * 0.04,
        u: -0.42,
        pf: -0.2,
        ps: e * 0.3,
        pu: -0.2,
      };
    return {
      f: NaN,
      s: e,
      u: side === 0 ? 0.52 : 0.4,
      pf: -0.15,
      ps: e * 0.45,
      pu: -0.3,
    };
  };

  /** 坐稳后的骨架：骨盆对鞍心、脚踩镫、手按姿势；w = 0..1 跨上马的权重。 */
  const poseSeated = (t: number, dt: number, w: number) => {
    if (!fig || !bones) return;
    const b = bones;
    fig.root.updateMatrixWorld(true);
    // 骨盆：sit 片段胯位实测 → 平移根节点让骨盆落到鞍心上方
    b.pelvis.getWorldPosition(v0);
    holder.worldToLocal(v0);
    v1.copy(saddle).addScaledVector(UP, onHorse ? PELVIS_UP : 0);
    if (onHorse) {
      v2.subVectors(v1, v0).multiplyScalar(w);
      fig.root.position.add(v2);
      fig.root.updateMatrixWorld(true);
    }
    if (w <= 0) return;
    // 两脚踩镫：先记 sit 片段的脚掌朝向，IK 后还原（脚平放、脚尖朝前）
    for (let k = 0; k < 2 && onHorse; k++) {
      const leg = b.legs[k]!;
      const e = k === 0 ? 1 : -1;
      leg.hand!.getWorldQuaternion(footQ[k]!);
      leg.hand!.getWorldPosition(v0);
      fromRider(
        saddle,
        HORSE_STIRRUP.x - HORSE_SEAT_X,
        e * HORSE_STIRRUP.z,
        HORSE_STIRRUP.y - HORSE_SADDLE_Y + ANKLE_UP,
        tgt,
      );
      holder.localToWorld(tgt);
      tgt.lerpVectors(v0, tgt, w);
      leg.upper.getWorldPosition(pole);
      pole
        .addScaledVector(F, 0.7)
        .addScaledVector(S, e * 0.45)
        .addScaledVector(UP, -0.15);
      reachArm(leg, tgt, pole, out);
      leg.hand!.getWorldQuaternion(qA);
      qB.copy(footQ[k]!).multiply(qA.invert());
      turnWorld(leg.hand!, qB);
    }
    // 两手：骑手系目标平滑过渡（换姿势不跳）
    for (let k = 0; k < 2; k++) {
      const arm = b.arms[k]!;
      const side = k as 0 | 1;
      const a = aimOf(pose, side, t, onHorse);
      arm.upper.getWorldPosition(sh);
      holder.worldToLocal(sh);
      // 目标（holder 局部）
      if (Number.isNaN(a.f)) {
        // 握杆：杆心（马局部 x = POLE_X）身后 3.5 cm、左右 2 cm
        fromRider(saddle, POLE_X - HORSE_SEAT_X - 0.035, a.s * 0.02, a.u, tgt);
      } else fromRider(sh, a.f, a.s, a.u, tgt);
      fromRider(sh, a.pf, a.ps, a.pu, pole);
      // 记成相对鞍心的骑手系分量再平滑（转盘在转，直接在世界系平滑会拖尾）
      v0.subVectors(tgt, saddle);
      v1.set(v0.dot(F), v0.dot(S), v0.y);
      v0.subVectors(pole, saddle);
      v2.set(v0.dot(F), v0.dot(S), v0.y);
      if (blendFresh) {
        handCur[side].copy(v1);
        poleCur[side].copy(v2);
      } else {
        const kk = 1 - Math.exp(-dt * BLEND_K);
        handCur[side].lerp(v1, kk);
        poleCur[side].lerp(v2, kk);
      }
      fromRider(saddle, handCur[side].x, handCur[side].y, handCur[side].z, tgt);
      fromRider(
        saddle,
        poleCur[side].x,
        poleCur[side].y,
        poleCur[side].z,
        pole,
      );
      holder.localToWorld(tgt);
      holder.localToWorld(pole);
      if (w < 1) {
        arm.hand!.getWorldPosition(v0);
        tgt.lerpVectors(v0, tgt, w);
      }
      reachArm(arm, tgt, pole, out);
    }
    blendFresh = false;
    // 抓拍倒数：头转向外侧（摄影位在前外侧），躯干分一点
    if (holdS > 0 && b.head) {
      const k = Math.min(1, holdS / 0.4) * w;
      qA.setFromAxisAngle(UP, -0.5 * k);
      turnWorld(b.head, qA);
      if (b.spine) {
        qA.setFromAxisAngle(UP, -0.18 * k);
        turnWorld(b.spine, qA);
      }
    }
  };

  /** 走路摆位（上 / 下马两头）。 */
  const placeWalk = (
    dt: number,
    x: number,
    y: number,
    z: number,
    want: number,
    anim: boolean,
  ) => {
    if (!fig) return;
    v0.set(x, y, z);
    const d =
      lastOk && dt > 1e-4
        ? Math.hypot(v0.x - lastPos.x, v0.z - lastPos.z) / dt
        : 0;
    walkV += (Math.min(d, 3) - walkV) * Math.min(1, dt * 8);
    face += wrap(want - face) * Math.min(1, dt * 10);
    lastPos.copy(v0);
    lastOk = true;
    walkPos.copy(v0);
    qWalk.setFromAxisAngle(UP, face + turn);
    fig.root.position.copy(v0);
    fig.root.quaternion.copy(qWalk);
    if (!anim) return;
    move.facing = face;
    move.input = walkV > 0.15 ? 1 : 0;
    move.turn = 0;
    fig.step(dt, walkV, false, move);
    seatedOnce = false;
  };

  return {
    get seated() {
      return seated;
    },
    get onHorse() {
      return onHorse;
    },
    get pose() {
      return pose;
    },
    setPose(p) {
      pose = p;
    },
    holdVisible(s) {
      holdS = Math.max(holdS, s);
      // 快门可能就在本帧之后同步取景：立刻显形，不等下一帧 step
      if (fig) holder.visible = true;
    },
    step(dt, t) {
      holdS = Math.max(0, holdS - dt);
      seated = false;
      focusOk = false;
      const r = o.ctx.ride?.();
      const st = r && r.id === RIDE_ID ? r.stage : null;
      const on =
        st === "seating" ||
        st === "ride" ||
        st === "landed" ||
        st === "unseating";
      // 玩家离开木马（没在本项目 / 回到排队前）→ 清本机座号，NPC 读座不再对调马位
      if (!st || st === "idle" || st === "queue" || st === "leaving")
        setCarouselMine(-1);
      if (!on || !r) {
        release();
        return;
      }
      borrow();
      if (!fig) return;
      restoreBones();
      const sp = spots[carouselMySpot(r.slot, rings, !o.mobile)]!;
      onHorse = sp.horse;
      const cs = frameAt(t, sp, F, S, saddle);
      const A = cs.angle + sp.a;
      // 座位回调眼位（第一视角判定 / 下马距离同 flow 口径）
      const rr = sp.r + (onHorse ? SEAT_OUT : 0);
      const back = onHorse ? SEAT_BACK : 0;
      const eyeY = onHorse
        ? saddle.y - HORSE_SADDLE_Y + SEAT_EYE
        : gy + DECK + 0.16 + 1.6;
      seatEye.set(
        site.x + rr * Math.sin(A) - back * F.x,
        eyeY,
        site.z + rr * Math.cos(A) - back * F.z,
      );
      const heading = Math.atan2(F.x, F.z);
      qSeat.setFromAxisAngle(UP, heading + turn);
      seatRoot.copy(saddle);
      if (onHorse) seatRoot.y -= SIT_DROP;

      // 玩家位置（状态机摆的）离座位多近：上 / 下马过渡
      const px = o.ctx.player.x;
      const pz = o.ctx.player.z;
      const d = Math.hypot(px - seatEye.x, pz - seatEye.z);
      const mounting = st === "seating" || st === "unseating";
      const k = mounting ? smooth(1 - d / MOUNT_M) : 1;
      if (k < 1) {
        const feet = (host.pose?.().y ?? MLD_PARK_Y + gy + DECK) - MLD_PARK_Y;
        const want =
          st === "unseating"
            ? lastOk && Math.hypot(px - lastPos.x, pz - lastPos.z) > 1e-3
              ? Math.atan2(px - lastPos.x, pz - lastPos.z)
              : face
            : Math.atan2(seatEye.x - px, seatEye.z - pz);
        placeWalk(dt, px, feet, pz, want, !(onHorse && k > 0.45));
        blendFresh = true;
      }
      if (k > 0) {
        // 跨上 / 跨下：根节点从脚下位置抛物线跳到鞍下、朝向转到马头
        if (k < 1) {
          fig.root.position.lerpVectors(walkPos, seatRoot, k);
          fig.root.position.y += 0.35 * Math.sin(Math.PI * k);
          fig.root.quaternion.slerpQuaternions(
            qWalk,
            qSeat,
            smooth((k - 0.2) / 0.6),
          );
        } else {
          fig.root.position.copy(seatRoot);
          fig.root.quaternion.copy(qSeat);
          face = heading;
          lastOk = false;
        }
        if (onHorse && k > 0.45) {
          fig.sit(seatedOnce ? dt : 0);
          seatedOnce = true;
        } else if (!onHorse) {
          move.facing = heading;
          move.input = 0;
          move.turn = 0;
          fig.step(dt, 0, false, move);
        }
        saveBones();
        poseSeated(t, dt, onHorse ? smooth((k - 0.55) / 0.45) : smooth(k));
        seated = k >= 1;
      } else saveBones();

      // 第一视角（眼位在头里）藏人；抓拍倒数强制可见
      const first =
        cam !== null &&
        seated &&
        cam.position.distanceTo(holder.localToWorld(v0.copy(seatEye))) <
          FIRST_NEAR_M;
      holder.visible = !first || holdS > 0;
      if (holder.visible && seated) {
        // 胸口 ≈ 鞍面 + 0.5（坐姿）/ 台面 + 1.3（站姿）；让镜脚点 = 胸口 − 0.9
        focus.x = saddle.x;
        focus.z = saddle.z;
        focus.y = MLD_PARK_Y + saddle.y + (onHorse ? 0.5 : 1.3) - 0.9;
        focusOk = true;
      }
    },
    clearAt() {
      return focusOk ? focus : null;
    },
    shotFrame(t) {
      const r = o.ctx.ride?.();
      if (!r || r.id !== RIDE_ID) return null;
      const sp = spots[carouselMySpot(r.slot, rings, !o.mobile)]!;
      const f = new THREE.Vector3();
      const s = new THREE.Vector3();
      const sd = new THREE.Vector3();
      const cs = frameAt(t, sp, f, s, sd);
      const head = sd.clone().addScaledVector(UP, sp.horse ? HEAD_UP : 1.45);
      const hx = head.x - site.x;
      const hz = head.z - site.z;
      const horsePts = horses.map((h) => {
        const A = cs.angle + h.a;
        return [
          site.x + Math.sin(A) * h.r,
          site.z + Math.cos(A) * h.r,
          h.i === sp.i && sp.horse ? 1 : 0,
        ] as const;
      });
      const segD = (
        ax: number,
        az: number,
        bx: number,
        bz: number,
        px: number,
        pz: number,
      ) => {
        const vx = bx - ax;
        const vz = bz - az;
        const u = Math.max(
          0,
          Math.min(
            1,
            ((px - ax) * vx + (pz - az) * vz) / (vx * vx + vz * vz || 1),
          ),
        );
        return Math.hypot(ax + vx * u - px, az + vz * u - pz);
      };
      let best: { ex: number; ez: number; d: number } | null = null;
      let bestCost = Infinity;
      let fallback: { ex: number; ez: number; d: number } | null = null;
      for (let ci = 0; ci < SHOT_PHI.length * SHOT_RS.length; ci++) {
        const pi = ci % SHOT_PHI.length;
        const phi = SHOT_PHI[pi]!;
        const R = SHOT_RS[Math.floor(ci / SHOT_PHI.length)]!;
        const ux = s.x * Math.cos(phi) + f.x * Math.sin(phi);
        const uz = s.z * Math.cos(phi) + f.z * Math.sin(phi);
        // 射线 head + u·d 与半径 R 圆的外交点
        const pu = hx * ux + hz * uz;
        const disc = pu * pu - (hx * hx + hz * hz - R * R);
        if (disc <= 0) continue;
        const d = -pu + Math.sqrt(disc);
        const ex = head.x + ux * d;
        const ez = head.z + uz * d;
        // 起点让开骑手自己 0.6 m
        const sx = head.x + ux * 0.6;
        const sz = head.z + uz * 0.6;
        let ok = true;
        for (let i = 0; i < 8 && ok; i++) {
          const a = Math.PI / 8 + (i * Math.PI) / 4;
          if (
            segD(
              sx,
              sz,
              ex,
              ez,
              site.x + Math.sin(a) * COL_R,
              site.z + Math.cos(a) * COL_R,
            ) < COL_CLEAR
          )
            ok = false;
        }
        for (const [x, z, self] of horsePts)
          if (ok && !self && segD(sx, sz, ex, ez, x, z) < HORSE_CLEAR)
            ok = false;
        fallback ??= { ex, ez, d };
        if (!ok) continue;
        // 画框里的朱红柱：按占画宽比例记罚（贴镜头的柱子会糊掉半边票根），同分取优先序靠前的
        const vx = -ux;
        const vz = -uz;
        const halfW = (SHOT_HALF_H * SHOT_ASPECT) / d;
        let cost = pi * 0.02;
        for (let i = 0; i < 8; i++) {
          const a = Math.PI / 8 + (i * Math.PI) / 4;
          const cx = site.x + Math.sin(a) * COL_R - ex;
          const cz = site.z + Math.cos(a) * COL_R - ez;
          const along = cx * vx + cz * vz;
          if (along < 0.3) continue;
          const lat = Math.abs(cx * vz - cz * vx);
          if (lat / along < halfW + COL_W / along)
            cost += COL_W / along / halfW;
        }
        if (cost < bestCost) {
          bestCost = cost;
          best = { ex, ez, d };
        }
      }
      best ??= fallback;
      if (!best) return null;
      const fovDeg = THREE.MathUtils.radToDeg(
        2 * Math.atan(SHOT_HALF_H / best.d),
      );
      holder.updateWorldMatrix(true, false);
      const eye = holder.localToWorld(
        new THREE.Vector3(best.ex, head.y + 0.05, best.ez),
      );
      const at = holder.localToWorld(
        new THREE.Vector3(sd.x, sp.horse ? sd.y + 0.05 : sd.y + 0.9, sd.z),
      );
      return {
        eye: [eye.x, eye.y, eye.z],
        at: [at.x, at.y, at.z],
        fovDeg: Math.max(18, Math.min(50, fovDeg)),
      };
    },
    dispose() {
      release();
      holder.removeFromParent();
    },
  };
}
