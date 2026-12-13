import * as THREE from 'three'
import {LED_TICKER_BAND} from './led-display.ts'
import {busMaterials, createLedMaterial, decalShading} from './materials.ts'

/**
 * 公交行驶中才换上的材质（刹车、转向、铃灯亮灭，近处玻璃）和每条线路新建的涂装、贴花、LED：
 * 不预热时要等第一次刹车或第一次开到近处才编译，绘制里同步等链接，一帧卡 60–100 ms。
 * 交给到达预热（arrival-programs）在加载画面编好：共享材质用同一实例，线路材质走同一构造
 * （同一 onBeforeCompile 与缓存键），编出的程序就是真实绘制要用的那个。
 */
export function busProgramVariants(): THREE.Group {
  const geometry = new THREE.BufferGeometry()
  const map = new THREE.Texture()
  const group = new THREE.Group()
  const materials: THREE.Material[] = [
    ...Object.values(busMaterials()),
    decalShading(map),
    createLedMaterial(map, LED_TICKER_BAND),
    new THREE.MeshStandardMaterial({map, roughness: 0.4, metalness: 0.04}),
  ]
  for (const material of materials) group.add(new THREE.Mesh(geometry, material))
  return group
}
