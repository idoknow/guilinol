// 动画循环白名单（IDOK-928/1005）：游戏每帧逻辑只能挂在 main.ts 的 createGameLoop 上。
// 这里列出 web/src 里仍允许直接调用 requestAnimationFrame / setAnimationLoop 的文件和次数上限。
// 新文件出现调用、或已登记文件的调用次数增加时失败；次数减少时提醒收紧上限。规则见 docs/game-loop.md「动画循环白名单」。
// 副玩法不登记在这里：实现 PlayModule 交给 playModules，帧由主循环给（docs/play-modules.md）。
import {readdirSync, readFileSync, statSync} from 'node:fs'
import {join, relative} from 'node:path'
import {fileURLToPath} from 'node:url'

/** kind：main 主循环本身；screen 独立画布、主循环暂停或不渲染城市时运行；bounded 有时长或队列上限的短循环；once 只等一两帧（加 class、聚焦、量布局、合并重绘）。 */
export const allowed = {
  'shader-warmup.ts': {
    max: 5,
    kind: 'main',
    why: 'glGuard 持有主循环 setAnimationLoop；另有着色器按 8 ms 切片编译，队列空即停',
  },
  'main.ts': {max: 2, kind: 'main', why: '主画布丢上下文时驱动 playModules 的兜底帧（自带画布的副玩法不能跟着停）'},
  'boot/viewer.ts': {
    max: 1,
    kind: 'once',
    why: '?verify 的 viewer.freeze() 等一帧后停主循环（IDOK-1128 从 main.ts 拆出）',
  },
  'ui/cover/index.ts': {max: 2, kind: 'screen', why: '封面独立画布，进城前运行，隐藏页面时停'},
  'rongdong/standalone.ts': {
    max: 1,
    kind: 'screen',
    why: '七彩溶洞直达页没有城市主循环，独立画布驱动 playModules.pausedFrame，隐藏页面时停',
  },
  'fujia/standalone.ts': {
    max: 1,
    kind: 'screen',
    why: '富甲天下直达页没有城市主循环，独立画布驱动 playModules.pausedFrame，隐藏页面时停',
  },
  'intro/index.ts': {
    max: 1,
    kind: 'screen',
    why: '入场影片外壳加 class 触发淡入；影片本身由主循环的 camera 系统驱动（IDOK-1076）',
  },
  'ui/creator-stage.ts': {max: 8, kind: 'screen', why: '捏人台独立画布，关闭即停；另有 220 ms 颜色过渡'},
  'citizen/portrait.ts': {max: 2, kind: 'once', why: '卡面抓图前等舞台真画两帧，防单帧卡顿抓旧帧（IDOK-1176 三审）'},
  'ui/compensation-banner.ts': {max: 2, kind: 'bounded', why: '420 ms 金额滚动'},
  'cards/anim.ts': {max: 1, kind: 'once', why: '指针倾斜合并为每帧一次（数字滚动已改由 playModules 驱动）'},
  'traffic/parking-bay-audit.ts': {max: 2, kind: 'bounded', why: '验收脚本数 30 帧绘制'},
  'landmarks.ts': {max: 1, kind: 'bounded', why: '地标解码队列每帧取一个，队列空即停'},
  'tile-grid.ts': {max: 2, kind: 'bounded', why: '分块任务按毫秒预算切片，任务做完即停'},
  'achievements/ui.ts': {max: 3, kind: 'once', why: '加 show class'},
  'admin.ts': {max: 3, kind: 'once', why: '管理页首次画图、恢复滚动'},
  'cards/index.ts': {max: 3, kind: 'once', why: '合并重绘、加 class'},
  'drinks/npc/preview.ts': {max: 1, kind: 'once', why: '等一帧'},
  'drone/index.ts': {max: 1, kind: 'once', why: '显示遮罩'},
  'mifen/upgrade.ts': {max: 1, kind: 'once', why: '加 class'},
  'play/map.ts': {max: 2, kind: 'once', why: '布局后重画、定位'},
  'traffic-duty/story/portraits.ts': {max: 1, kind: 'once', why: '让出一帧'},
  'ui/about.ts': {max: 1, kind: 'once', why: '量布局后滚动'},
  'ui/account.ts': {max: 1, kind: 'once', why: '聚焦'},
  'ui/chat.ts': {max: 1, kind: 'once', why: '聚焦'},
  'ui/creator.ts': {max: 1, kind: 'once', why: '合并捏脸更新'},
  'ui/feedback-camera.ts': {max: 1, kind: 'once', why: '加 class'},
  'ui/feedback.ts': {max: 3, kind: 'once', why: '合并滚动提示、等一帧截图、淡入'},
  'ui/guide.ts': {max: 2, kind: 'once', why: '布局后定位、加 class'},
  'ui/home.ts': {max: 1, kind: 'once', why: '显示并聚焦'},
  'ui/loading.ts': {max: 5, kind: 'once', why: '双帧等待、加 class'},
  'ui/mobile-layout-editor.ts': {max: 1, kind: 'once', why: '布局后画参考线'},
  'ui/mp-gate.ts': {max: 1, kind: 'once', why: '加 class'},
  'ui/mp-roster-panel.ts': {max: 1, kind: 'once', why: '加 class'},
  'ui/update-check.ts': {max: 1, kind: 'once', why: '加 class'},
  'walk/spawn.ts': {max: 2, kind: 'once', why: '双帧后加载载具（walker.enter，IDOK-1128 从 walk/index.ts 拆出）'},
  'merryland/direct.ts': {
    max: 2,
    kind: 'screen',
    why: '笑满天直达（?merryland=direct）不启动主城，也没有 createGameLoop，园区由这条独立帧驱动',
  },
  'merryland/park/core/streamer.ts': {max: 1, kind: 'once', why: '园区分批建场景时让出一帧'},
  'merryland/photo/ticket.ts': {max: 1, kind: 'once', why: '票根抓图前等一帧'},
  'merryland/runtime.ts': {max: 1, kind: 'once', why: '上车幕盖上后等一帧再切园区（另有 120 ms 兜底）'},
  'merryland/guide/panel.ts': {max: 1, kind: 'once', why: '园区导览面板缩放时合并重排'},
  'merryland/ui.ts': {max: 1, kind: 'once', why: '手机转屏后量布局重排触控键'},
}

const pattern = /\b(?:requestAnimationFrame|setAnimationLoop)\s*\(/g

export function countCalls(root) {
  const counts = {}
  const walk = dir => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) walk(path)
      else if (/\.(ts|tsx|mjs|js)$/.test(name) && !/\.test\./.test(name)) {
        const n = (readFileSync(path, 'utf8').match(pattern) ?? []).length
        if (n) counts[relative(root, path).split('\\').join('/')] = n
      }
    }
  }
  walk(root)
  return counts
}

export function checkCalls(counts, list = allowed) {
  const errors = [],
    notes = []
  for (const [file, n] of Object.entries(counts)) {
    const entry = list[file]
    if (!entry)
      errors.push(
        `${file}: ${n} 处 requestAnimationFrame/setAnimationLoop 未登记。每帧逻辑请注册到 main.ts 的 createGameLoop，纯 UI 动画用 CSS。`,
      )
    else if (n > entry.max) errors.push(`${file}: ${n} 处，超过白名单上限 ${entry.max}（${entry.why}）。`)
    else if (n < entry.max)
      notes.push(`${file}: 只剩 ${n} 处，请把 scripts/check-raf.mjs 的上限从 ${entry.max} 收紧到 ${n}。`)
  }
  for (const file of Object.keys(list)) if (!counts[file]) notes.push(`${file}: 已无调用，请从白名单删除。`)
  return {errors, notes}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../web/src', import.meta.url))
  const {errors, notes} = checkCalls(countCalls(root))
  for (const note of notes) console.warn('提醒：' + note)
  for (const error of errors) console.error('错误：' + error)
  console.log(`check:raf：${errors.length} 个错误，${notes.length} 个提醒`)
  process.exit(errors.length ? 1 : 0)
}
