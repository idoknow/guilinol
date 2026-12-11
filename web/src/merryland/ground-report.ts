// 地基问题单（本机验收工具，12-09）：园内桌面按 P（拍照模式外；老板只用电脑报，触屏不出键）→
// 当前画面 + 玩家位置 + 屏幕中心 / 脚下射线命中，POST 到本机服务的 /api/mld/ground-report，
// 由本机 vite 配置落盘到收件箱，地基修复会话守着收件箱逐单处理。
// 只在本机服务应答时启用：公网没有这个接口 → P 不响应。

import * as THREE from 'three'
import type { ParkScene } from './park/index.ts'

const API = '/api/mld/ground-report'
/** 截图最长边（像素）。 */
const SHOT_MAX = 1600
/** 每条射线最多记几个命中。 */
const HITS_MAX = 5

export interface GroundReportDeps {
  park: () => ParkScene | null
  renderer: THREE.WebGLRenderer
  /** 此刻能否发单（在园内、不在拍照 / 过场）。 */
  active: () => boolean
  toast: (text: string, ms?: number) => void
}

export interface GroundReport {
  /** 发一单；没启用或不在园内返回 false。 */
  send(): boolean
  dispose(): void
}

const r2 = (v: number) => Math.round(v * 100) / 100

function pathOf(o: THREE.Object3D): string {
  const names: string[] = []
  for (let p: THREE.Object3D | null = o; p && p.type !== 'Scene'; p = p.parent) if (p.name) names.push(p.name)
  return names.reverse().join('/') || o.type
}

function castHits(ray: THREE.Raycaster, meshes: THREE.Object3D[]) {
  return ray
    .intersectObjects(meshes, false)
    .slice(0, HITS_MAX)
    .map(h => ({
      path: pathOf(h.object),
      instance: h.instanceId ?? null,
      d: r2(h.distance),
      at: [r2(h.point.x), r2(h.point.y), r2(h.point.z)],
    }))
}

function snapshot(canvas: HTMLCanvasElement): string {
  const k = Math.min(1, SHOT_MAX / Math.max(canvas.width, canvas.height))
  const c = document.createElement('canvas')
  c.width = Math.round(canvas.width * k)
  c.height = Math.round(canvas.height * k)
  c.getContext('2d')?.drawImage(canvas, 0, 0, c.width, c.height)
  return c.toDataURL('image/jpeg', 0.85)
}

export function createGroundReport(deps: GroundReportDeps): GroundReport {
  let ready = false
  let busy = false
  let disposed = false
  let sent = 0
  void fetch(API, { cache: 'no-store' })
    .then(r => (r.ok ? r.json() : null))
    .then((j: { ok?: boolean } | null) => {
      ready = !disposed && j?.ok === true
    })
    .catch(() => {})

  const send = (): boolean => {
    const park = deps.park()
    if (!ready || busy || !park || !deps.active()) return false
    busy = true
    let body: string
    try {
      // 同一任务里先画再读，不依赖 preserveDrawingBuffer
      park.render(deps.renderer)
      const jpg = snapshot(deps.renderer.domElement)
      const cam = park.camera
      cam.updateMatrixWorld()
      const meshes: THREE.Object3D[] = []
      park.scene.traverseVisible(o => {
        if ((o as THREE.Mesh).isMesh) meshes.push(o)
      })
      const ray = new THREE.Raycaster()
      ray.setFromCamera(new THREE.Vector2(0, 0), cam)
      const center = castHits(ray, meshes)
      const pose = park.pose()
      ray.set(new THREE.Vector3(pose.x, pose.y + 3, pose.z), new THREE.Vector3(0, -1, 0))
      const down = castHits(ray, meshes)
      const dir = cam.getWorldDirection(new THREE.Vector3())
      const meta = {
        v: 1,
        at: new Date().toISOString(),
        zone: park.zone(),
        zoneName: park.zoneName(),
        tier: park.tier,
        pose: { x: r2(pose.x), y: r2(pose.y), z: r2(pose.z), yaw: r2(pose.yaw), pitch: r2(pose.pitch) },
        camera: { at: cam.position.toArray().map(r2), dir: dir.toArray().map(r2), fov: r2(cam.fov) },
        center,
        down,
        device: {
          w: innerWidth,
          h: innerHeight,
          dpr: devicePixelRatio,
          input: document.documentElement.dataset.inputMode ?? null,
          ua: navigator.userAgent,
        },
        url: location.href,
      }
      body = JSON.stringify({ meta, jpg })
    } catch (e) {
      busy = false
      deps.toast('地基问题单没拍下来，再按一次试试', 2400)
      console.warn('[mld] ground-report', e)
      return true
    }
    void fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
      .then(r => (r.ok ? r.json() : null))
      .then((j: { ok?: boolean } | null) => {
        if (disposed) return
        if (j?.ok) deps.toast(`地基问题单已发送 · 本次第 ${++sent} 单`, 2200)
        else deps.toast('地基问题单没发出去，再按一次试试', 2400)
      })
      .catch(() => {
        if (!disposed) deps.toast('地基问题单没发出去，再按一次试试', 2400)
      })
      .finally(() => {
        busy = false
      })
    return true
  }

  return {
    send,
    dispose() {
      disposed = true
    },
  }
}
