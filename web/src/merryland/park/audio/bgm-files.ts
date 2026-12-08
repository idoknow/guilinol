/**
 * 片区 BGM 音频文件地址（vite `?url`：构建期带哈希输出，运行期按需 fetch，不进主 bundle）。
 * 文件名即 LandId；来源与许可证见 assets/bgm/CREDITS.md（europe 为 CC-BY 4.0，须保留署名）。
 * 'bridge' 等无 BGM 的 id 不在表内。
 */
import type { LandId } from '../core/types.ts'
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
