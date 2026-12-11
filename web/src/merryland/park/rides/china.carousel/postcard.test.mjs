// 皇家御马星海限定明信片：四版式调色板、编号递增与隐私兜底、分享文案、mock Canvas 全流程。
import assert from 'node:assert/strict'
import test from 'node:test'

const STYLES = ['classic', 'film2005', 'gilded', 'deer']

/** 记录型 mock 2D 上下文：任意方法可调、渐变可用、fillText / drawImage 留痕。 */
function makeCtx(record) {
  const grad = { addColorStop() {} }
  const target = {
    canvas: { width: 900, height: 1600 },
    measureText: s => ({ width: String(s).length * 12 }),
    createLinearGradient: () => grad,
    createRadialGradient: () => grad,
    createPattern: () => ({}),
    fillText: t => record.texts.push(String(t)),
    drawImage: (...args) => record.draws.push(args),
  }
  return new Proxy(target, {
    get(t, k) {
      if (k in t) return t[k]
      return () => {}
    },
    set(t, k, v) {
      t[k] = v
      return true
    },
  })
}

/** 安装 mock DOM；nullCtx 模拟 getContext 返回 null 的容错路径；blackProbe 让 24×24 亮度探针判黑。 */
function setupDom({ nullCtx = false, blackProbe = false } = {}) {
  const record = { texts: [], draws: [], clicks: 0 }
  globalThis.document = {
    createElement(tag) {
      if (tag === 'canvas') {
        const el = {
          width: 0,
          height: 0,
          getContext() {
            if (nullCtx) return null
            // isBlackFrame 的 24×24 探针画布独立 mock，不污染主画布 draws 记录
            if (el.width === 24 && el.height === 24) {
              return {
                drawImage() {},
                getImageData: () => ({ data: new Uint8ClampedArray(blackProbe ? [0, 0, 0, 255] : [200, 180, 140, 255]) }),
              }
            }
            return makeCtx(record)
          },
          toDataURL: () => 'data:image/png;base64,MOCK',
        }
        return el
      }
      if (tag === 'a') return { href: '', download: '', click() { record.clicks++ }, remove() {} }
      return {}
    },
    body: { appendChild() {} },
  }
  return record
}

function metaOf(over = {}) {
  return {
    style: 'classic',
    steedName: '星海九色鹿',
    steedTitle: '踏星瑞兽',
    steedRarity: 'UR',
    gilded: true,
    fortune: '星随马转，福自天来',
    score: 12800,
    maxCombo: 36,
    grade: 'SSS',
    galaHost: true,
    night: 0.9,
    ...over,
  }
}

const sourceCanvas = { width: 1280, height: 720 }

const { getPostcardPalette, formatShareCaption, renderCarouselPostcard, isBlackFrame, createCarouselFrameSnapper } = await import('./postcard.ts')
const { tapFrame } = await import('../../../../gear/frame-tap.ts')

test('明信片：四款版式调色板完整、精准、互不重复', () => {
  const keys = ['id', 'label', 'en', 'paper', 'ink', 'muted', 'accent', 'frame', 'frameSoft', 'corner', 'stamp', 'notch', 'photoEdge']
  const papers = new Set()
  for (const s of STYLES) {
    const p = getPostcardPalette(s)
    assert.equal(p.id, s)
    for (const k of keys) assert.ok(typeof p[k] === 'string' && p[k].length > 0, `${s}.${k} 缺失`)
    for (const k of keys.filter(k => k !== 'id' && k !== 'label' && k !== 'en')) {
      assert.match(p[k], /^#[0-9a-f]{6}$/i, `${s}.${k} 不是精准 hex：${p[k]}`)
    }
    papers.add(p.paper)
  }
  assert.equal(papers.size, 4, '纸面底色撞车')
  assert.equal(getPostcardPalette('classic').paper, '#f7f1e5')
  assert.equal(getPostcardPalette('classic').accent, '#b52a24')
  assert.equal(getPostcardPalette('film2005').paper, '#efe4cc')
  assert.equal(getPostcardPalette('gilded').paper, '#141e3c')
  assert.equal(getPostcardPalette('gilded').accent, '#dfb254')
  assert.equal(getPostcardPalette('deer').paper, '#133c38')
  assert.equal(getPostcardPalette('deer').accent, '#e6be6a')
})

test('明信片：编号格式、localStorage 递增与隐私模式内存兜底', () => {
  setupDom()
  const store = new Map()
  globalThis.localStorage = {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  }
  const r1 = renderCarouselPostcard(sourceCanvas, metaOf())
  const r2 = renderCarouselPostcard(sourceCanvas, metaOf())
  assert.match(r1.serial, /^NO\.\d{6}$/)
  const n1 = Number(r1.serial.slice(3))
  const n2 = Number(r2.serial.slice(3))
  assert.equal(n2, n1 + 1, '编号没有递增')
  assert.equal(Number(store.get('mld.carousel.postcard.serial.v1')), n2, '编号没落地 localStorage')

  // 隐私模式：getItem / setItem 抛异常 → 内存自增兜底
  globalThis.localStorage = {
    getItem() { throw new Error('privacy mode') },
    setItem() { throw new Error('privacy mode') },
  }
  const p1 = renderCarouselPostcard(sourceCanvas, metaOf())
  const p2 = renderCarouselPostcard(sourceCanvas, metaOf())
  assert.match(p1.serial, /^NO\.\d{6}$/)
  assert.equal(Number(p2.serial.slice(3)), Number(p1.serial.slice(3)) + 1, '隐私兜底编号没有递增')
  delete globalThis.localStorage
})

test('明信片：分享文案含神驹名 / 稀有度 / 战绩 / 编号，纯函数且克制', () => {
  const meta = metaOf()
  const serial = 'NO.200513'
  const cap = formatShareCaption(meta, serial)
  assert.ok(cap.includes(meta.steedName), '缺神驹名')
  assert.ok(cap.includes('UR'), '缺稀有度')
  assert.ok(cap.includes('12800'), '缺摘星分')
  assert.ok(cap.includes('36 连击'), '缺连击')
  assert.ok(cap.includes('SSS'), '缺评定')
  assert.ok(cap.includes(serial), '缺编号')
  assert.ok(cap.includes('盛典'), '缺盛典发起人炫耀点')
  assert.ok(cap.includes('星海夜宴'), '夜景标注错')
  assert.ok(cap.includes('鎏金觉醒'), '缺觉醒状态')
  assert.ok(cap.includes('兴安笑满天'), '缺桂林笑满天情怀')
  assert.equal(formatShareCaption(meta, serial), cap, '纯函数两次结果不一致')
  assert.ok(!/[\u{1F300}-\u{1FAFF}]/u.test(cap), '文案堆了 emoji')

  const day = formatShareCaption(metaOf({ night: 0.2, galaHost: false, gilded: false }), serial)
  assert.ok(day.includes('白昼御苑'))
  assert.ok(!day.includes('盛典'))

  const zero = formatShareCaption(metaOf({ score: 0, maxCombo: 0, grade: 'NONE' }), serial)
  assert.ok(!zero.includes('摘星'), '0 分不该出现战绩')
  assert.ok(!zero.includes('0 分'), '0 分尴尬留痕')
})

test('明信片：mock Canvas 跑通四款版式，900×1040 居中裁切 + 下载可用', () => {
  globalThis.localStorage = { getItem: () => null, setItem() {} }
  for (const style of STYLES) {
    const record = setupDom()
    const meta = metaOf({ style })
    const r = renderCarouselPostcard(sourceCanvas, meta)
    assert.equal(r.dataUrl, 'data:image/png;base64,MOCK', `${style} 没出图`)
    assert.match(r.serial, /^NO\.\d{6}$/)
    assert.equal(r.shareCaption, formatShareCaption(meta, r.serial), `${style} 文案与纯函数不一致`)
    assert.ok(record.draws.length >= 1, `${style} 没贴照片`)
    const d = record.draws[0]
    assert.equal(d.length, 9, `${style} drawImage 不是九参裁切`)
    assert.equal(d[5], 0); assert.equal(d[6], 0)
    assert.equal(d[7], 900); assert.equal(d[8], 1040)
    assert.ok(d[3] < 1280 && d[1] > 0, `${style} 横屏源没有居中裁切`)
    assert.ok(record.texts.some(t => t.includes('兴安笑满天 · 皇家旋转木马')), `${style} 缺主标题`)
    assert.ok(record.texts.some(t => t.includes(meta.steedName)), `${style} 缺神驹名`)
    assert.ok(record.texts.some(t => t.includes('御马星运印')), `${style} 缺印章`)
    assert.ok(record.texts.some(t => t.includes('摘星 12800 分')), `${style} 缺战绩行`)
    r.download()
    assert.equal(record.clicks, 1, `${style} download 没触发`)
  }
  // 版式专属元素
  const gilded = setupDom()
  renderCarouselPostcard(sourceCanvas, metaOf({ style: 'gilded' }))
  assert.ok(gilded.texts.includes('皇家星海旋转木马'), '鎏金版缺烫金大字')
  const deer = setupDom()
  renderCarouselPostcard(sourceCanvas, metaOf({ style: 'deer' }))
  for (const ch of '瑞兽巡游') assert.ok(deer.texts.includes(ch), '九色鹿版缺印签')
  const film = setupDom()
  renderCarouselPostcard(sourceCanvas, metaOf({ style: 'film2005' }))
  assert.ok(film.texts.some(t => t.startsWith('2005.')), '胶片版缺 2005 日期钢印')
  delete globalThis.localStorage
})

test('明信片：0 分战绩优雅隐藏，不留 0 分尴尬', () => {
  setupDom()
  globalThis.localStorage = { getItem: () => null, setItem() {} }
  const record = setupDom()
  renderCarouselPostcard(sourceCanvas, metaOf({ score: 0, maxCombo: 0, grade: 'NONE' }))
  assert.ok(!record.texts.some(t => t.includes('摘星')), '0 分还画战绩行')
  assert.ok(!record.texts.some(t => t.includes('0 分')), '画面留了 0 分')
  delete globalThis.localStorage
})

test('明信片：null ctx 容错不抛异常，编号文案仍可用', () => {
  setupDom({ nullCtx: true })
  globalThis.localStorage = { getItem: () => null, setItem() {} }
  const r = renderCarouselPostcard(sourceCanvas, metaOf())
  assert.equal(r.dataUrl, '')
  assert.match(r.serial, /^NO\.\d{6}$/)
  assert.ok(r.shareCaption.includes('星海九色鹿'))
  assert.doesNotThrow(() => r.download())
  delete globalThis.localStorage
})

test('明信片：isBlackFrame 识别全黑帧与有效帧，createCarouselFrameSnapper 走 frame-tap 仅收非黑帧', () => {
  let probePixel = [0, 0, 0, 255]
  globalThis.document = {
    createElement(tag) {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext() {
            return {
              drawImage() {},
              getImageData: () => ({ data: new Uint8ClampedArray(probePixel) }),
            }
          },
        }
      }
      return {}
    },
  }
  const fakeSrc = { width: 1280, height: 720 }
  assert.equal(isBlackFrame(fakeSrc, 1280, 720), true, '全黑像素应判黑帧')
  probePixel = [80, 60, 20, 255]
  assert.equal(isBlackFrame(fakeSrc, 1280, 720), false, '亮像素应判有效帧')

  const snapper = createCarouselFrameSnapper()
  let got = 'unset'
  probePixel = [0, 0, 0, 255]
  snapper.grabNow(c => { got = c })
  tapFrame(fakeSrc)
  assert.equal(got, null, '首帧全黑不应写入离屏快照')
  assert.equal(snapper.getSnapshot(), null)

  probePixel = [120, 90, 40, 255]
  snapper.grabNow(c => { got = c })
  tapFrame(fakeSrc)
  assert.ok(got && got.width === 720 && got.height === 405, '有效帧应按 720 宽等比写入快照')
  assert.equal(snapper.getSnapshot(), got)

  snapper.dispose()
  assert.equal(snapper.getSnapshot(), null)
  delete globalThis.document
})

/** 探针型 mock DOM：getImageData 亮度由 probePixel 控制，querySelector 可返回主画布。 */
function setupProbeDom(getPixel, queryCanvas = null) {
  globalThis.document = {
    createElement(tag) {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext() {
            return {
              drawImage() {},
              getImageData: () => ({ data: new Uint8ClampedArray(getPixel()) }),
            }
          },
        }
      }
      return {}
    },
    querySelector: sel => (sel === 'canvas' ? queryCanvas : null),
  }
}

test('明信片：feedCanvas 无 tapFrame 也能立刻完成非黑抓帧，黑帧投喂不结算', () => {
  let probePixel = [120, 90, 40, 255]
  setupProbeDom(() => probePixel)
  const fakeSrc = { width: 1280, height: 720 }

  const snapper = createCarouselFrameSnapper()
  let got = 'unset'
  snapper.grabNow(c => { got = c })
  assert.equal(got, 'unset', '没收到帧就不该结算')
  assert.equal(snapper.feedCanvas(fakeSrc), true, '非黑主画布投喂应成功')
  assert.ok(got && got.width === 720 && got.height === 405, 'feedCanvas 应立刻回传 720 宽等比快照')
  assert.equal(snapper.getSnapshot(), got)
  snapper.dispose()

  // 黑帧投喂：返回 false 且不结算，等待后续非黑帧
  probePixel = [0, 0, 0, 255]
  const s2 = createCarouselFrameSnapper()
  let got2 = 'unset'
  s2.grabNow(c => { got2 = c })
  assert.equal(s2.feedCanvas(fakeSrc), false, '黑帧投喂应拒绝')
  assert.equal(got2, 'unset', '黑帧不该结算 grabNow')
  probePixel = [120, 90, 40, 255]
  assert.equal(s2.feedCanvas(fakeSrc), true)
  assert.ok(got2 && got2.width === 720, '后续非黑帧应立刻结算')
  s2.dispose()
  assert.equal(s2.feedCanvas(fakeSrc), false, 'dispose 后投喂应拒绝')
  delete globalThis.document
})

test('明信片：180ms 超时兜底直读主画布，无画布安全回传 null，dispose 清理 timer', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let probePixel = [120, 90, 40, 255]
  const mainCanvas = { width: 1280, height: 720 }
  setupProbeDom(() => probePixel, mainCanvas)

  const snapper = createCarouselFrameSnapper()
  let got = 'unset'
  snapper.grabNow(c => { got = c })
  assert.equal(got, 'unset', '超时前不该结算')
  t.mock.timers.tick(179)
  assert.equal(got, 'unset', '179ms 还没到兜底点')
  t.mock.timers.tick(1)
  assert.ok(got && got.width === 720 && got.height === 405, '180ms 超时应直读 querySelector 主画布回传快照')
  snapper.dispose()

  // 无主画布 / 主画布全黑 → 安全回传 null，绝不挂起
  setupProbeDom(() => probePixel, null)
  const s2 = createCarouselFrameSnapper()
  let got2 = 'unset'
  s2.grabNow(c => { got2 = c })
  t.mock.timers.tick(180)
  assert.equal(got2, null, '无画布应安全回传 null 走精绘兜底')
  s2.dispose()

  probePixel = [0, 0, 0, 255]
  setupProbeDom(() => probePixel, mainCanvas)
  const s3 = createCarouselFrameSnapper()
  let got3 = 'unset'
  s3.grabNow(c => { got3 = c })
  t.mock.timers.tick(180)
  assert.equal(got3, null, '主画布全黑也应回传 null')
  s3.dispose()

  // dispose 清理 timer：之后超时不再回调
  probePixel = [120, 90, 40, 255]
  setupProbeDom(() => probePixel, mainCanvas)
  const s4 = createCarouselFrameSnapper()
  let got4 = 'unset'
  s4.grabNow(c => { got4 = c })
  s4.dispose()
  t.mock.timers.tick(400)
  assert.equal(got4, 'unset', 'dispose 后 timer 不该再触发回调')
  delete globalThis.document
})

test('明信片：null / 黑帧源走精绘插画兜底，仍产出完整 dataUrl、编号与分享文案', () => {
  globalThis.localStorage = { getItem: () => null, setItem() {} }
  for (const style of STYLES) {
    const record = setupDom()
    const meta = metaOf({ style })
    const r = renderCarouselPostcard(null, meta)
    assert.equal(r.dataUrl, 'data:image/png;base64,MOCK', `${style} null 源没出图`)
    assert.match(r.serial, /^NO\.\d{6}$/)
    assert.equal(r.shareCaption, formatShareCaption(meta, r.serial), `${style} 兜底文案与纯函数不一致`)
    assert.ok(record.texts.some(t => t.includes('兴安笑满天 · 皇家旋转木马')), `${style} 缺票根主标题`)
    assert.ok(record.texts.some(t => t.includes('星海皇家旋转木马')), `${style} 缺精绘插画画题`)
    assert.ok(record.texts.some(t => t.includes('御马星运印')), `${style} 缺印章`)
    assert.ok(!record.draws.some(d => d.length === 9 && d[7] === 900 && d[8] === 1040), `${style} null 源不该贴实机照片`)
    r.download()
    assert.equal(record.clicks, 1, `${style} 兜底 download 没触发`)
  }
  // 黑帧源同样走精绘插画，不留纯黑框
  const black = setupDom({ blackProbe: true })
  const meta = metaOf()
  const r = renderCarouselPostcard(sourceCanvas, meta)
  assert.equal(r.dataUrl, 'data:image/png;base64,MOCK', '黑帧源没出图')
  assert.ok(black.texts.some(t => t.includes('星海皇家旋转木马')), '黑帧源没走精绘插画')
  assert.ok(!black.draws.some(d => d.length === 9 && d[7] === 900 && d[8] === 1040), '黑帧不该被贴进照片区')
  assert.equal(r.shareCaption, formatShareCaption(meta, r.serial))
  delete globalThis.localStorage
})