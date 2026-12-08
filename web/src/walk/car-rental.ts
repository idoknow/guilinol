/**
 * 路边租车：街边停着的车不再能直接开走，闯荡模式下要先付 ¥8 租下（一次租一辆，下车后回来接着开不再收费，
 * 租了另一辆才结束）。观光模式没有钱包，照旧直接开。
 *
 * 地点提示：步行时离得最近的几辆可租车头顶飘一块「租车 ¥8」小牌（自己租着的那辆显示「我租的车」）。
 * 收费走钱包命令 `commerce.rentRoadsideCar`（扣费流水 kind `fine`、refId `car_rental`，服务端照常裁定）。
 * 见 docs/vehicle-models.md「路边租车」。
 */
import * as T from 'three'
import {soloServices} from '../game/play-mode'

export const CAR_RENTAL_FEE_YUAN = 8
/** 最多同时给几辆车挂牌、多远以内挂（米）。 */
const TAG_COUNT = 4
const TAG_RANGE_M = 32
const TAG_FADE_FROM_M = 22
/** 牌子离车顶多高（米，车模原点在地面）。 */
const TAG_HEIGHT_M = 2.25

type Label = 'rent' | 'mine'

function labelTexture(text: string, accent: string): T.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 80
  const g = canvas.getContext('2d')
  if (!g) return new T.CanvasTexture(canvas)
  g.fillStyle = 'rgba(18, 20, 26, 0.78)'
  g.beginPath()
  g.roundRect(4, 4, 248, 72, 22)
  g.fill()
  g.fillStyle = accent
  g.beginPath()
  g.arc(36, 40, 9, 0, Math.PI * 2)
  g.fill()
  g.fillStyle = '#ffffff'
  g.font = '600 34px system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif'
  g.textBaseline = 'middle'
  g.fillText(text, 56, 42)
  const tex = new T.CanvasTexture(canvas)
  tex.colorSpace = T.SRGBColorSpace
  return tex
}

export interface CarRental {
  /** Whether this car may be driven off without paying (rented by us now, or not a rentable street car). */
  paid(target: T.Object3D): boolean
  /** Interaction prompt for a car the player stands next to. */
  prompt(target: T.Object3D, solo: boolean): string
  /** Pays for `target` if needed; false (with a toast) when the player cannot drive it off. */
  rent(target: T.Object3D, solo: boolean): boolean
  /** Proximity scan: a parked car `distance` m from the player (call for each one in range). */
  note(target: T.Object3D, distance: number): void
  /** End of the scan: show the tags (only while on foot in solo mode). */
  tags(show: boolean): void
}

export function createCarRental(parent: T.Object3D): CarRental {
  const nonce = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` // rng:id
  let seq = 0
  let session = ''
  const textures: Record<Label, T.CanvasTexture | null> = {rent: null, mine: null}
  const sprites: T.Sprite[] = []
  const seen: {target: T.Object3D; distance: number}[] = []

  /** Street cars from the world pack (they carry a spawn key); GM / scripted cars are never rented out. */
  const rentable = (t: T.Object3D) =>
    t.name === 'car' && typeof t.userData.spawnCoordKey === 'string' && !t.userData.gmVid
  const paid = (t: T.Object3D) => !rentable(t) || (session !== '' && t.userData.rentalSession === session)

  function texture(label: Label) {
    textures[label] ??=
      label === 'rent' ? labelTexture(`租车 ¥${CAR_RENTAL_FEE_YUAN}`, '#f5b83d') : labelTexture('我租的车', '#5fd39a')
    return textures[label]
  }

  function sprite(i: number) {
    let s = sprites[i]
    if (!s) {
      s = new T.Sprite(new T.SpriteMaterial({transparent: true, depthWrite: false}))
      s.name = 'car-rental-tag'
      s.scale.set(1.9, 0.6, 1)
      s.renderOrder = 5
      parent.add(s)
      sprites[i] = s
    }
    return s
  }

  return {
    paid,
    prompt(target, solo) {
      if (!solo || !rentable(target)) return '开车'
      return paid(target) ? '开我租的车' : `租车开走（¥${CAR_RENTAL_FEE_YUAN}）`
    },
    rent(target, solo) {
      if (!solo || paid(target)) return true
      const commerce = soloServices()?.commerce
      if (!commerce) return true
      const key = `${nonce}_${seq + 1}_${String(target.userData.spawnCoordKey).replace(/[^\w.-]/g, '_')}`
      const res = commerce.rentRoadsideCar({sessionKey: key, feeYuan: CAR_RENTAL_FEE_YUAN})
      const toast = (text: string, ms = 2600) =>
        window.dispatchEvent(new CustomEvent('walk:toast', {detail: {text, ms}}))
      if (!res.ok) {
        if (res.message) toast(res.message)
        return false
      }
      seq++
      session = key
      target.userData.rentalSession = key
      toast(`已付 ¥${res.charged || CAR_RENTAL_FEE_YUAN} 租下这辆车 · 下车后回来接着开不再收费`)
      return true
    },
    note(target, distance) {
      if (distance < TAG_RANGE_M && rentable(target) && target.visible) seen.push({target, distance})
    },
    tags(show) {
      if (show) seen.sort((a, b) => a.distance - b.distance)
      let used = 0
      for (const {target, distance} of seen) {
        if (!show || used >= TAG_COUNT) break
        const s = sprite(used++)
        const mat = s.material
        const map = texture(paid(target) ? 'mine' : 'rent')
        if (mat.map !== map) {
          mat.map = map
          mat.needsUpdate = true
        }
        mat.opacity = Math.min(1, Math.max(0, (TAG_RANGE_M - distance) / (TAG_RANGE_M - TAG_FADE_FROM_M)))
        s.position.set(target.position.x, target.position.y + TAG_HEIGHT_M, target.position.z)
        s.visible = true
      }
      for (let i = used; i < sprites.length; i++) sprites[i].visible = false
      seen.length = 0
    },
  }
}
