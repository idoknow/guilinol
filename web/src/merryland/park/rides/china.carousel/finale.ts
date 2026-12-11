/**
 * 旋转木马 · 礼毕彩纸雨（12-10）：停稳那一刻从华盖下洒朱红 / 金 / 孔雀绿 / 米白四色纸屑，翻飞落到盘面，约 5 s 后收。
 *
 * - 一个 InstancedMesh（单片 2 △；桌面 180 片 / 移动 72 片），第一次撒时才建、只在礼毕这几秒可见：平时 0 DC、0 △（mount 预算单测不计）。
 * - 不透明 MeshBasicMaterial 双面 + 实例色：白天也看得清（fx 的加色粒子白天会被天空吃掉）；夜里压暗到 0.62 不刺眼。
 * - 一半纸屑围着骑手撒（环绕机位和礼毕留影的取景里都能见到），一半撒满整个转盘。
 * - 坐标 = 插件 group 的片区局部系；帧由插件 step 驱动，不起循环。随机只作视觉（rng:visual）。
 */
import * as THREE from "three";

export interface CarouselFinaleOptions {
  readonly parent: THREE.Object3D;
  /** 转盘心（片区局部系）。 */
  readonly cx: number;
  readonly cz: number;
  /** 纸屑落点高（片区局部系）：转盘面 / 汉白玉台面。 */
  floorY(x: number, z: number): number;
  readonly mobile: boolean;
}

export interface CarouselFinale {
  /** 撒一场（x / z = 骑手位置，片区局部系；没骑手传 NaN = 只撒整盘）。 */
  fire(x: number, z: number): void;
  /** cam = 当前相机（世界系）：贴镜头 1.4 m 内的纸片缩没，免得糊成一大块色板。 */
  update(dt: number, night: number, cam?: THREE.Camera | null): void;
  readonly active: boolean;
  dispose(): void;
}

const PALETTE = [
  0xcf3a2b, 0xf0bd45, 0x1f8a78, 0xf6efe0, 0xe0644f, 0xffd77a,
] as const;
/** 整场时长 / 最后多少秒缩没（s）。 */
const LIFE_S = 5.2;
const FADE_S = 0.7;
/** 纸屑终速（m/s）、横飘幅度（m/s）。 */
const FALL = 1.05;
const SWAY = 0.55;
/** 撒落高度（离盘面，m）：华盖下沿以下、环绕机位视野上沿附近。 */
const Y0 = 2.6;
const Y1 = 5.0;
const DISC_R = 9.2;
const NEAR_R = 2.4;

export function createCarouselFinale(o: CarouselFinaleOptions): CarouselFinale {
  const N = o.mobile ? 72 : 180;
  let mesh: THREE.InstancedMesh | null = null;
  let mat: THREE.MeshBasicMaterial | null = null;
  const ensure = (): THREE.InstancedMesh => {
    if (mesh) return mesh;
    mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    mesh = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(0.075, 0.12),
      mat,
      N,
    );
    mesh.name = "mld-carousel-finale";
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const c = new THREE.Color();
    for (let i = 0; i < N; i++)
      mesh.setColorAt(i, c.setHex(PALETTE[i % PALETTE.length]!));
    o.parent.add(mesh);
    return mesh;
  };

  const px = new Float32Array(N);
  const py = new Float32Array(N);
  const pz = new Float32Array(N);
  const floor = new Float32Array(N);
  const vy = new Float32Array(N);
  const ax = new Float32Array(N);
  const ay = new Float32Array(N);
  const az = new Float32Array(N);
  const spin = new Float32Array(N);
  const ph = new Float32Array(N);
  const delay = new Float32Array(N);
  const landed = new Uint8Array(N);
  let t = -1;

  const q = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const s = new THREE.Vector3();
  const m = new THREE.Matrix4();
  const axis = new THREE.Vector3();
  const camL = new THREE.Vector3();
  const FLAT = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(1, 0, 0),
    -Math.PI / 2,
  );

  return {
    get active() {
      return t >= 0;
    },
    fire(x, z) {
      const mesh = ensure();
      const near = Number.isFinite(x) && Number.isFinite(z);
      for (let i = 0; i < N; i++) {
        const around = near && i % 2 === 0;
        const a = Math.random() * Math.PI * 2; // rng:visual
        const r = around
          ? Math.sqrt(Math.random()) * NEAR_R // rng:visual
          : 1.2 + Math.sqrt(Math.random()) * (DISC_R - 1.2); // rng:visual
        px[i] = (around ? x : o.cx) + Math.sin(a) * r;
        pz[i] = (around ? z : o.cz) + Math.cos(a) * r;
        floor[i] = o.floorY(px[i]!, pz[i]!) + 0.012;
        py[i] = floor[i]! + Y0 + Math.random() * (Y1 - Y0); // rng:visual
        vy[i] = 0;
        axis
          .set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5) // rng:visual
          .normalize(); // rng:visual
        ax[i] = axis.x;
        ay[i] = axis.y;
        az[i] = axis.z;
        spin[i] = 5 + Math.random() * 7; // rng:visual
        ph[i] = Math.random() * Math.PI * 2; // rng:visual
        delay[i] = Math.random() * 0.7; // rng:visual
        landed[i] = 0;
      }
      t = 0;
      mesh.visible = true;
    },
    update(dt, night, cam) {
      if (t < 0 || !mesh || !mat) return;
      t += dt;
      if (t >= LIFE_S) {
        t = -1;
        mesh.visible = false;
        return;
      }
      mat.color.setScalar(1 - 0.38 * Math.max(0, Math.min(1, night)));
      const shrink = t > LIFE_S - FADE_S ? (LIFE_S - t) / FADE_S : 1;
      const hasCam = !!cam && !!mesh.parent;
      if (hasCam) mesh.parent!.worldToLocal(cam!.getWorldPosition(camL));
      for (let i = 0; i < N; i++) {
        const lt = t - delay[i]!;
        if (lt <= 0) {
          m.makeScale(0, 0, 0);
          mesh.setMatrixAt(i, m);
          continue;
        }
        if (!landed[i]) {
          // 纸片：先被抛开一点，再按终速飘落；横向正弦摆（片片相位不同）
          vy[i] = vy[i]! + (-FALL - vy[i]!) * Math.min(1, dt * 2.4);
          py[i] = py[i]! + vy[i]! * dt;
          const w = 1.6 + (i % 7) * 0.22;
          px[i] = px[i]! + Math.sin(lt * w + ph[i]!) * SWAY * dt;
          pz[i] = pz[i]! + Math.cos(lt * w * 0.8 + ph[i]!) * SWAY * dt;
          if (py[i]! <= floor[i]!) {
            py[i] = floor[i]!;
            landed[i] = 1;
          }
        }
        if (landed[i]) q.copy(FLAT);
        else
          q.setFromAxisAngle(
            axis.set(ax[i]!, ay[i]!, az[i]!),
            lt * spin[i]! + ph[i]!,
          );
        let k = shrink * Math.min(1, lt * 6);
        if (hasCam) {
          const d = Math.hypot(
            px[i]! - camL.x,
            py[i]! - camL.y,
            pz[i]! - camL.z,
          );
          if (d < 1.4) k *= Math.max(0, (d - 0.8) / 0.6);
        }
        m.compose(v.set(px[i]!, py[i]!, pz[i]!), q, s.set(k, k, k));
        mesh.setMatrixAt(i, m);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      if (!mesh) return;
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.dispose();
      mat?.dispose();
      mesh = null;
    },
  };
}
