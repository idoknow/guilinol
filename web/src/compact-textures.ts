import {touchUi} from './ui/input-mode'
import {isApplePlatform} from './apple-device'

/** Phones and tablets load half-size signage and facade textures (IDOK-481). iOS < 16.4 fails the `not()` media query.
 *  Apple 设备整体走半尺寸纹理：iPad 的 UA 在 iPadOS 13+ 是 Macintosh，只查 UA 会漏掉。 */
export const compactTextures = touchUi() || isApplePlatform()
