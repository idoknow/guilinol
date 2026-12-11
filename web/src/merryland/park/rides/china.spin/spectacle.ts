/**
 * 极限旋转（china.spin）车上抓拍机位（12-10 重做）。
 *
 * 真大摆锤的抓拍相机装在车盘外沿的摆臂上，正对一排座位，满摆顶点时按快门。这里只算机位：
 * 座位系（+z 朝盘外 = 骑手正前、+y 车盘法向、+x 切向）里，相机在骑手正前 SHOT_OUT 米、略高，回看骑手；
 * 取景半高 SHOT_HALF_H（坐姿 + 举手 ≈ 1.9 m 高的人居中，左右带到邻座和车盘边）。
 *
 * 旧版的车盘冠塔、月牙龙门彩灯、丝绸尾迹、GPU 星芒烟花（ShaderMaterial，uniform 叫 uTime / uNight，
 * 和园区大气 uniform 撞名）整套撤掉：不再新建任何材质 / 几何，0 DC。
 */
import * as THREE from 'three'

/** 相机离骑手胯心（盘外方向，m）、相对座面顶的高度（m）、取景目标相对座面顶高度（m）。 */
export const SHOT_OUT = 3.6
export const SHOT_UP = 1.05
export const SHOT_AT_UP = 0.5
/** 取景半高（m）→ fov。 */
export const SHOT_HALF_H = 1.2

/** 座位系里的机位：eye / at（座位系坐标，原点 = 盘心，y 起点 = 车盘法向 0）。 */
export function shotLocal(seatTop: number, pelvisR: number, eye: THREE.Vector3, at: THREE.Vector3): number {
  eye.set(0, seatTop + SHOT_UP, pelvisR + SHOT_OUT)
  at.set(0, seatTop + SHOT_AT_UP, pelvisR)
  return THREE.MathUtils.radToDeg(2 * Math.atan(SHOT_HALF_H / SHOT_OUT))
}

/**
 * 顶点打分（越小越好）：骑手正前方越接近水平越好（票根里有地平线），机位离地低于 2.5 m 重罚（别拍成地面特写），
 * 正前方朝下（脸冲地）再罚。out = 骑手正前（世界系单位向量），eyeY = 机位离地高（m）。
 */
export function shotScore(out: THREE.Vector3, eyeY: number): number {
  let s = Math.abs(out.y)
  if (out.y < -0.35) s += 1
  if (eyeY < 2.5) s += 2
  return s
}
