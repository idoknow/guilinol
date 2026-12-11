/**
 * 片区 BGM 音频文件地址（vite `?url`：构建期带哈希输出，运行期按需 fetch，不进主 bundle）。
 * 文件名即 LandId；来源与许可证见 assets/bgm/CREDITS.md（europe 为 CC-BY 4.0，须保留署名）。
 * 'bridge' 等无 BGM 的 id 不在表内。
 */
import type { LandId } from '../core/types.ts'
import type { BgmLoopShape } from './bgm-loop.ts'
import chinaUrl from '../../assets/bgm/china.m4a?url'
import dreamUrl from '../../assets/bgm/dream.m4a?url'
import europeUrl from '../../assets/bgm/europe.m4a?url'
import gateUrl from '../../assets/bgm/gate.m4a?url'
import mantuoluoUrl from '../../assets/bgm/mantuoluo.m4a?url'
import pacificUrl from '../../assets/bgm/pacific.m4a?url'
import pirateUrl from '../../assets/bgm/pirate.m4a?url'
import westUrl from '../../assets/bgm/west.m4a?url'

export const BGM_FILE_URL: Readonly<Partial<Record<LandId, string>>> = {
  gate: gateUrl,
  china: chinaUrl,
  west: westUrl,
  dream: dreamUrl,
  pirate: pirateUrl,
  pacific: pacificUrl,
  europe: europeUrl,
  mantuoluo: mantuoluoUrl,
}

/**
 * 各曲循环接缝形状（实测浏览器解码后的 PCM，-60 dBFS 判静音）：
 * - gate / china / west / dream：首尾零静音、按小节整切（gate/china = 64.000 s，dream = 105 BPM × 240 拍），
 *   只做 10 ms 防爆点交叠，不能用 1.5 s 长淡化（会把每圈结尾叠在开头上，错拍 1.5 s）。
 * - pacific：首尾 < 30 ms 静音，裁掉后短交叠。
 * - pirate：尾部 139 ms 静音 + 渐弱收尾，保留长淡化。
 * - europe / mantuoluo：首尾有 0.2–1.2 s 静音边，先裁掉再 1 s 淡化，接缝不掉坑。
 * 未登记的曲目走 bgm-loop.ts 默认（不裁、1.5 s）。
 */
export const BGM_LOOP_SHAPE: Readonly<Partial<Record<LandId, BgmLoopShape>>> = {
  gate: { xfadeS: 0.01 },
  china: { xfadeS: 0.01 },
  west: { xfadeS: 0.01 },
  dream: { xfadeS: 0.01 },
  pacific: { xfadeS: 0.03, headS: 0.02, tailS: 0.015 },
  pirate: { xfadeS: 1.5, headS: 0.02, tailS: 0.1 },
  europe: { xfadeS: 1, headS: 0.4, tailS: 0.5 },
  mantuoluo: { xfadeS: 1, headS: 1.1, tailS: 0.18 },
}
