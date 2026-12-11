/**
 * 皮索人偶骨架 · 粒子（由 mascot-rig.ts 拆出）：星星 / 爱心 / 彩纸迸发池，宿主每帧推进，确定性哈希散布。
 */
import * as THREE from "three";
import { TAU, _c, clamp, hash, smooth } from "./mascot-shape.ts";

// ── 粒子 ────────────────────────────────────────────────────────────────

export type FxKind = "stars" | "hearts" | "confetti";
export const FX_KINDS: readonly FxKind[] = ["stars", "hearts", "confetti"];

export interface FxPool {
  readonly kind: FxKind;
  readonly mesh: THREE.InstancedMesh;
  readonly n: number;
  /** 每粒：年龄 / 寿命 / 尺寸；位置 / 速度 / 欧拉角 / 角速度（各 3 个一组）。 */
  readonly age: Float32Array;
  readonly life: Float32Array;
  readonly size: Float32Array;
  readonly p: Float32Array;
  readonly v: Float32Array;
  readonly r: Float32Array;
  readonly w: Float32Array;
  alive: number;
  bursts: number;
}

export const FX_COLORS: Readonly<Record<FxKind, readonly number[]>> = {
  stars: [0xffd54a, 0xffe58a, 0xffc23a],
  hearts: [0xff85a1, 0xff5c8a, 0xffa3ba],
  confetti: [0xff5a5f, 0xffd35a, 0x58c4ff, 0x8be07a, 0xff9ad5, 0xffffff],
};
export const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

export function makePool(
  kind: FxKind,
  geo: THREE.BufferGeometry,
  material: THREE.Material,
  n: number,
): FxPool {
  const mesh = new THREE.InstancedMesh(geo, material, n);
  mesh.name = `mld-mascot-fx-${kind}`;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.visible = false;
  const pal = FX_COLORS[kind];
  for (let i = 0; i < n; i++) {
    mesh.setMatrixAt(i, ZERO);
    mesh.setColorAt(i, _c.setHex(pal[i % pal.length]));
  }
  const f3 = () => new Float32Array(n * 3);
  const age = new Float32Array(n).fill(1e9);
  const life = new Float32Array(n).fill(1);
  const size = new Float32Array(n).fill(1);
  return {
    kind,
    mesh,
    n,
    age,
    life,
    size,
    p: f3(),
    v: f3(),
    r: f3(),
    w: f3(),
    alive: 0,
    bursts: 0,
  };
}

/** 一阵迸发：星星从头顶四散上飘、爱心自两颊摇摆飘升、彩纸抛起后下落翻飞。 */
export function spawnPool(f: FxPool, seed: number): void {
  f.bursts += 1;
  const b = seed * 131 + f.bursts * 977;
  for (let i = 0; i < f.n; i++) {
    const h0 = hash(b + i * 3.1);
    const h1 = hash(b + i * 7.7 + 1);
    const h2 = hash(b + i * 11.3 + 2);
    const a = (i / f.n) * TAU + h0 * 0.8;
    const k = i * 3;
    const e = i % 2 ? 1 : -1;
    f.age[i] = -h2 * 0.12;
    if (f.kind === "stars") {
      f.p.set(
        [Math.sin(a) * 0.22, 1.95 + h1 * 0.1, Math.cos(a) * 0.16 + 0.08],
        k,
      );
      f.v.set(
        [
          Math.sin(a) * (0.55 + h1 * 0.4),
          1.15 + h2 * 0.55,
          Math.cos(a) * 0.35 + 0.2,
        ],
        k,
      );
      f.w.set([0, 0, e * (4 + h1 * 4)], k);
    } else if (f.kind === "hearts") {
      f.p.set([e * (0.32 + h0 * 0.12), 1.55 + h1 * 0.35, 0.15 + h2 * 0.12], k);
      f.v.set([e * (0.12 + h1 * 0.15), 0.6 + h0 * 0.35, 0.18], k);
      f.w.set([0, (h1 - 0.5) * 1.5, e * 0.6], k);
    } else {
      f.p.set([0, 1.9, 0.12], k);
      f.v.set(
        [
          Math.sin(a) * (0.7 + h1 * 0.8),
          1.7 + h2 * 0.9,
          Math.cos(a) * (0.5 + h0 * 0.6) + 0.3,
        ],
        k,
      );
      f.w.set([(h0 - 0.5) * 14, (h1 - 0.5) * 10, (h2 - 0.5) * 14], k);
    }
    f.life[i] = (f.kind === "hearts" ? 1.5 : 1.25) + h1 * 0.4;
    f.size[i] = 0.8 + h2 * 0.5;
    f.r.set([h0 * TAU, h1 * TAU, f.kind === "confetti" ? h2 * TAU : 0], k);
  }
  f.alive = f.n;
  f.mesh.visible = true;
}

export const _fm = new THREE.Matrix4();
export const _fp = new THREE.Vector3();
export const _fs = new THREE.Vector3();
export const _fe = new THREE.Euler();
export const _fq = new THREE.Quaternion();

export function stepPool(f: FxPool, dt: number): void {
  if (f.alive <= 0) return;
  let alive = 0;
  const g = f.kind === "confetti" ? -3.2 : f.kind === "stars" ? -0.9 : 0.15;
  const drag = Math.exp(-(f.kind === "confetti" ? 1.2 : 2.2) * dt);
  for (let i = 0; i < f.n; i++) {
    const k = i * 3;
    f.age[i] += dt;
    const t = f.age[i];
    if (t < f.life[i]) alive++;
    if (t < 0 || t >= f.life[i]) {
      f.mesh.setMatrixAt(i, ZERO);
      continue;
    }
    f.v[k] *= drag;
    f.v[k + 2] *= drag;
    f.v[k + 1] = f.v[k + 1] * Math.exp(-0.6 * dt) + g * dt;
    for (let j = 0; j < 3; j++) {
      f.p[k + j] += f.v[k + j] * dt;
      f.r[k + j] += f.w[k + j] * dt;
    }
    // 弹出（回弹缓出）× 末段收缩 = 飘升旋转淡出；爱心左右摇摆
    const u = clamp(t / 0.16, 0, 1);
    const pop = 1 + 2.2 * (u - 1) ** 3 + 1.2 * (u - 1) ** 2;
    const sc = f.size[i] * pop * smooth((f.life[i] - t) / 0.45);
    const sway = f.kind === "hearts" ? Math.sin(t * 5 + i) * 0.06 : 0;
    _fq.setFromEuler(_fe.set(f.r[k], f.r[k + 1], f.r[k + 2] + sway));
    _fm.compose(
      _fp.set(f.p[k] + sway, f.p[k + 1], f.p[k + 2]),
      _fq,
      _fs.set(sc, sc, sc),
    );
    f.mesh.setMatrixAt(i, _fm);
  }
  f.mesh.instanceMatrix.needsUpdate = true;
  f.alive = alive;
  if (alive === 0) f.mesh.visible = false;
}
