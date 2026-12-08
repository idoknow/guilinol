import {creatorStage} from '../ui/creator-stage'
import {readJson} from '../lib/json'
import type {Avatar} from '../../../lib/avatar'
import type {EquippedOutfit} from '../game/catalog'

/** Guilin Pass 卡面头像：192×192 webp 半身像，与背包「更新卡面头像」同一机位（IDOK-1121 领卡卡片也用它）。 */
export async function renderPortrait(avatar: Avatar, outfit?: EquippedOutfit): Promise<Blob> {
  const host = document.createElement('div')
  host.style.cssText = 'position:fixed;left:-500px;top:0;width:192px;height:192px;pointer-events:none'
  document.body.append(host)
  let stage: ReturnType<typeof creatorStage> | undefined
  try {
    stage = creatorStage(host, true, true)
    await stage.apply(avatar, '', outfit)
    stage.frameHead(true, 0.955)
    stage.angle(0.35)
    await new Promise(resolve => setTimeout(resolve, 900))
    // 单帧卡顿可能超过 900ms：再等舞台真画两帧才抓图，不抓未完成构图的旧帧（IDOK-1176 三审）
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const square = document.createElement('canvas')
    square.width = square.height = 192
    square.getContext('2d')!.drawImage(host.querySelector('canvas')!, 0, 0, 192, 192)
    const photo = await new Promise<Blob | null>(resolve => square.toBlob(resolve, 'image/webp', 0.88))
    if (photo?.type !== 'image/webp' || photo.size > 65536) throw Error('无法生成卡面头像')
    return photo
  } finally {
    stage?.dispose()
    host.remove()
  }
}

export async function uploadPortrait(photo: Blob) {
  const upload = await fetch('/api/citizen/photo', {method: 'POST', body: photo})
  if (!upload.ok) throw Error(upload.status === 429 ? '更新太频繁，请稍后再试' : '头像上传失败')
}

export async function updatePortrait() {
  const response = await fetch('/api/me/avatar')
  if (!response.ok) throw Error('暂时无法读取角色')
  const {avatar} = await readJson(response)
  if (!avatar) throw Error('请先创建角色')
  await uploadPortrait(await renderPortrait(avatar))
}
