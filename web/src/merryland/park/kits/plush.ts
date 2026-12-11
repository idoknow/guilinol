/**
 * 玻璃钢卡通雕塑曲面几何（L1 生成层）：星形隐式头 / 发型、带顶点色的变半径扫掠管、旋转体与贴体补丁、表面波点。
 * 全部输出带 position / normal（+ 可选 color，线性值，与部件色相乘）的 BufferGeometry，交给 Kit.geo 合批进已有桶，
 * 不新增材质 / 不涨 DC。曲面都按连续函数采样、焊缝合并后算法线，近景（≤ 3 m）不出尖刺碎面。
 */
import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";

const _c = new THREE.Color();
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const smoothstep = (a: number, b: number, v: number): number => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** 从原点沿单位方向 d 离开椭球（中心 c、半轴 r，须包含原点）的距离；不含原点时返回 0。 */
export function ellExit(
  d: THREE.Vector3,
  cx: number,
  cy: number,
  cz: number,
  rx: number,
  ry: number,
  rz: number,
): number {
  const ox = -cx / rx;
  const oy = -cy / ry;
  const oz = -cz / rz;
  const dx = d.x / rx;
  const dy = d.y / ry;
  const dz = d.z / rz;
  const A = dx * dx + dy * dy + dz * dz;
  const B = 2 * (ox * dx + oy * dy + oz * dz);
  const C = ox * ox + oy * oy + oz * oz - 1;
  if (C >= 0) return 0;
  return (-B + Math.sqrt(B * B - 4 * A * C)) / (2 * A);
}

/** 多项式平滑并（k = 融合带宽，m）。 */
export function smax(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + (h * h * k) / 4;
}

/** 方向高斯鼓包：d 与单位向量 dir 的夹角高斯（sigma 弧度）。 */
export function bump(
  d: THREE.Vector3,
  dir: THREE.Vector3,
  amp: number,
  sigma: number,
): number {
  const ang = Math.acos(Math.max(-1, Math.min(1, d.dot(dir))));
  return amp * Math.exp(-(ang * ang) / (sigma * sigma));
}

/**
 * 星形曲面：单位球方向 d → 半径 r(d)；col(d) 给 sRGB 十六进制顶点色（与部件色相乘，部件色用白）。
 * 先焊合球面经线缝和两极再位移，法线连续。
 */
export function radialGeo(
  w: number,
  h: number,
  r: (d: THREE.Vector3) => number,
  col?: (d: THREE.Vector3) => number,
): THREE.BufferGeometry {
  const s = new THREE.SphereGeometry(1, w, h);
  s.deleteAttribute("uv");
  s.deleteAttribute("normal");
  const g = mergeVertices(s);
  s.dispose();
  const P = g.attributes.position;
  const d = new THREE.Vector3();
  const cols = col ? new Float32Array(P.count * 3) : null;
  for (let i = 0; i < P.count; i++) {
    d.fromBufferAttribute(P, i).normalize();
    if (cols && col) {
      _c.setHex(col(d));
      cols[i * 3] = _c.r;
      cols[i * 3 + 1] = _c.g;
      cols[i * 3 + 2] = _c.b;
    }
    const rr = r(d);
    P.setXYZ(i, d.x * rr, d.y * rr, d.z * rr);
  }
  if (cols) g.setAttribute("color", new THREE.BufferAttribute(cols, 3));
  g.computeVertexNormals();
  return g;
}

/** 表面采样点：位置 + 外法线。 */
export interface SurfPt {
  p: THREE.Vector3;
  n: THREE.Vector3;
}

/** 星形曲面上方向 d 处的点和近似法线（中心差分）。 */
export function radialAt(
  r: (d: THREE.Vector3) => number,
  d0: THREE.Vector3,
  off = 0,
): SurfPt {
  const d = d0.clone().normalize();
  const e = 0.01;
  const t1 = new THREE.Vector3(0, 1, 0).cross(d);
  if (t1.lengthSq() < 1e-6) t1.set(1, 0, 0);
  t1.normalize();
  const t2 = new THREE.Vector3().crossVectors(d, t1);
  const at = (u: number, v: number) => {
    const q = d
      .clone()
      .addScaledVector(t1, u)
      .addScaledVector(t2, v)
      .normalize();
    return q.multiplyScalar(r(q));
  };
  const p = at(0, 0);
  const du = at(e, 0).sub(at(-e, 0));
  const dv = at(0, e).sub(at(0, -e));
  const n = new THREE.Vector3().crossVectors(dv, du).normalize();
  if (n.dot(d) < 0) n.negate();
  return { p: p.addScaledVector(n, off), n };
}

/** 扫掠管（变半径圆管，无端帽：端头另用球盖）。at(t, a) 取表面点（波点 / 纽扣定位）。 */
export interface Sweep {
  geo: THREE.BufferGeometry;
  at(t: number, a: number, off?: number): SurfPt;
  point(t: number): THREE.Vector3;
}

export function sweep(
  curve: THREE.Curve<THREE.Vector3>,
  n: number,
  seg: number,
  rad: (t: number) => number,
  col?: (t: number, a: number) => number,
): Sweep {
  const fr = curve.computeFrenetFrames(n, false);
  const pos: number[] = [];
  const nor: number[] = [];
  const cols: number[] = [];
  const idx: number[] = [];
  const c = new THREE.Vector3();
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    curve.getPointAt(t, c);
    const r = rad(t);
    for (let j = 0; j <= seg; j++) {
      const a = (j / seg) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const N = fr.normals[i];
      const B = fr.binormals[i];
      const nx = ca * N.x + sa * B.x;
      const ny = ca * N.y + sa * B.y;
      const nz = ca * N.z + sa * B.z;
      pos.push(c.x + nx * r, c.y + ny * r, c.z + nz * r);
      nor.push(nx, ny, nz);
      if (col) {
        _c.setHex(col(t, a));
        cols.push(_c.r, _c.g, _c.b);
      }
    }
  }
  const W = seg + 1;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < seg; j++) {
      const a = i * W + j;
      const b = a + 1;
      const cc = a + W;
      const d = cc + 1;
      idx.push(a, b, d, a, d, cc);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  if (col) geo.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
  geo.setIndex(idx);
  return {
    geo,
    point: (t: number) => curve.getPointAt(clamp01(t)),
    at(t: number, a: number, off = 0): SurfPt {
      const i = Math.round(clamp01(t) * n);
      const p = curve.getPointAt(i / n);
      const N = fr.normals[i];
      const B = fr.binormals[i];
      const nn = new THREE.Vector3()
        .addScaledVector(N, Math.cos(a))
        .addScaledVector(B, Math.sin(a))
        .normalize();
      return { p: p.addScaledVector(nn, rad(i / n) + off), n: nn };
    },
  };
}

/** 旋转体（绕 y，θ = 0 朝 +z）：ctrl 为 [半径, 高] 控制点（首尾半径 0 即封口）。 */
export interface Lathe {
  geo: THREE.BufferGeometry;
  /** 弧长参数 t、方位 θ 处表面点（off 沿法线外偏）。 */
  at(t: number, th: number, off?: number): SurfPt;
  /** 高度 h 对应的 t（轮廓高度须单调）。 */
  tOf(h: number): number;
}

export function lathe(
  ctrl: readonly (readonly [number, number])[],
  n: number,
  seg: number,
): Lathe {
  const curve = new THREE.SplineCurve(
    ctrl.map(([r, h]) => new THREE.Vector2(r, h)),
  );
  const pts = curve.getSpacedPoints(n);
  const geo = new THREE.LatheGeometry(pts, seg);
  geo.deleteAttribute("uv");
  const at = (t: number, th: number, off = 0): SurfPt => {
    const q = curve.getPointAt(clamp01(t));
    const tg = curve.getTangentAt(clamp01(t));
    const nr = tg.y;
    const nh = -tg.x;
    const l = Math.hypot(nr, nh) || 1;
    const r = q.x + (off * nr) / l;
    return {
      p: new THREE.Vector3(
        r * Math.sin(th),
        q.y + (off * nh) / l,
        r * Math.cos(th),
      ),
      n: new THREE.Vector3(
        (nr / l) * Math.sin(th),
        nh / l,
        (nr / l) * Math.cos(th),
      ),
    };
  };
  const tOf = (h: number) => {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 24; i++) {
      const m = (lo + hi) / 2;
      if (curve.getPointAt(m).y < h) lo = m;
      else hi = m;
    }
    return (lo + hi) / 2;
  };
  return { geo, at, tOf };
}

/** 贴在旋转体表面的补丁（衣服、围兜）：t、θ 范围内网格，沿法线外偏 off。 */
export function lathePatch(
  L: Lathe,
  t0: number,
  t1: number,
  th0: number,
  th1: number,
  off: number,
  nt: number,
  nth: number,
): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= nt; i++) {
    for (let j = 0; j <= nth; j++) {
      const s = L.at(
        t0 + ((t1 - t0) * i) / nt,
        th0 + ((th1 - th0) * j) / nth,
        off,
      );
      pos.push(s.p.x, s.p.y, s.p.z);
      nor.push(s.n.x, s.n.y, s.n.z);
    }
  }
  const W = nth + 1;
  for (let i = 0; i < nt; i++) {
    for (let j = 0; j < nth; j++) {
      const a = i * W + j;
      idx.push(a, a + 1, a + W + 1, a, a + W + 1, a + W);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

/** 朝 +z 的单位圆片（波点）；配 faceTo 贴到表面。 */
export function discGeo(seg: number): THREE.BufferGeometry {
  const g = new THREE.CircleGeometry(1, seg);
  g.deleteAttribute("uv");
  return g;
}

/** 把 +z 朝向转到法线 n 的 [ry, rx]（Kit 的 YXZ 欧拉）。 */
export function faceTo(n: THREE.Vector3): [number, number] {
  return [Math.atan2(n.x, n.z), -Math.asin(Math.max(-1, Math.min(1, n.y)))];
}

/** 把 +y 轴转到方向 dir 的 [ry, rx, rz]（Kit 的 YXZ 欧拉；拉长球做手指 / 角）。 */
export function alignY(dir: THREE.Vector3): [number, number, number] {
  const q = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    dir.clone().normalize(),
  );
  const e = new THREE.Euler().setFromQuaternion(q, "YXZ");
  return [e.y, e.x, e.z];
}

/** 平面闭合轮廓（star-shaped，自原点按方位采样）挤出成带倒角厚板，几何居中于 z = 0。 */
export function slabGeo(
  pts: readonly THREE.Vector2[],
  depth: number,
  bevel: number,
  bevelSeg: number,
): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(new THREE.Shape([...pts]), {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel * 0.85,
    bevelSegments: bevelSeg,
    curveSegments: 1,
  });
  g.deleteAttribute("uv");
  g.translate(0, 0, -depth / 2);
  return g;
}

/** 世界变换（与 Kit.at 同约定：平移 + YXZ 欧拉 + 均匀缩放），给肢体锚点换算坐标。 */
export function frame(
  x: number,
  y: number,
  z: number,
  ry = 0,
  rx = 0,
  rz = 0,
  s = 1,
): THREE.Matrix4 {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, "YXZ")),
    new THREE.Vector3(s, s, s),
  );
}
