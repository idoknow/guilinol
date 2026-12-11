/**
 * 惊声尖叫车上抓拍机位（12-10 重做）：真大摆锤的抓拍相机装在座环外沿，正对一排座位，满幅顶点按快门。
 * 座位系（原点 = 本座正下方盘面顶，+z 朝盘外 = 骑手正前，+y 盘面法向）里，相机在骑手正前 SHOT_OUT 米、略高，回看骑手；
 * 取景半高 SHOT_HALF_H：坐姿 + 举手的人居中，左右带到邻座。0 新材质 / 几何。
 */
import * as THREE from 'three'

export const SHOT_OUT = 3.4
export const SHOT_UP = 1.0
export const SHOT_AT_UP = 0.5
export const SHOT_HALF_H = 1.15

/** 座位系机位：eye / at；返回竖向 fov（度）。 */
export function shotLocal(seatTop: number, pelvisZ: number, eye: THREE.Vector3, at: THREE.Vector3): number {
  eye.set(0, seatTop + SHOT_UP, pelvisZ + SHOT_OUT)
  at.set(0, seatTop + SHOT_AT_UP, pelvisZ)
  return THREE.MathUtils.radToDeg(2 * Math.atan(SHOT_HALF_H / SHOT_OUT))
}

/**
 * 顶点打分（越小越好）：骑手正前方越接近水平越好（票根里有地平线 / 城堡），机位离地低于 3 m 重罚，
 * 正前朝下（脸冲地）再罚。out = 骑手正前（世界单位向量），eyeY = 机位离地高（m）。
 */
export function shotScore(out: THREE.Vector3, eyeY: number): number {
  let s = Math.abs(out.y)
  if (out.y < -0.35) s += 1
  if (eyeY < 3) s += 2
  return s
}
