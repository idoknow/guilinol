import assert from 'node:assert/strict'
import test from 'node:test'
import { createIndoorLook } from './indoor-touch.ts'
import { isModalOrOverlayOpen, isIndoorSceneActive } from '../walk/input-guard.ts'

function ev(over) {
  const e = { button: 0, pointerId: 1, pointerType: 'touch', clientX: 0, clientY: 0, target: { tagName: 'CANVAS' }, stopped: false, ...over }
  e.stopPropagation = () => { e.stopped = true }
  return e
}

function setup() {
  const turns = []
  let inside = true
  const look = createIndoorLook(() => inside, (dx, dy) => turns.push([dx, dy]))
  return { look, turns, leave: () => { inside = false } }
}

// IDOK-1134: lockCursor now consults the shared pointer-lock guard, so the fake document must answer the
// overlay scan. `open` simulates a modal (pause mask) being up; the guard matches it by selector string.
function lockDoc(open) {
  const sel = '.pause-mask:not([hidden])'
  return {
    pointerLockElement: null,
    body: { dataset: {}, hasAttribute: () => false },
    querySelector: s => (open && s.split(',').includes(sel) ? {} : null),
    querySelectorAll: s => (open && s.split(',').includes(sel) ? [{}] : []),
  }
}

test('IDOK-610: presses on the stick and HUD buttons reach them and never turn the view', () => {
  const { look, turns } = setup()
  for (const tagName of ['DIV', 'BUTTON', 'SPAN']) {
    const down = ev({ target: { tagName } })
    look.down(down)
    const move = ev({ clientX: 80 })
    look.move(move)
    assert.equal(down.stopped, false, tagName)
    assert.equal(move.stopped, false, tagName)
  }
  assert.deepEqual(turns, [])
})

test('only the finger that went down on the scene turns the view', () => {
  const { look, turns } = setup()
  look.down(ev({ pointerId: 1, target: { tagName: 'DIV' } }))
  const down = ev({ pointerId: 2, clientX: 300 })
  look.down(down)
  assert.equal(down.stopped, true)
  look.move(ev({ pointerId: 1, clientX: 50 }))
  look.down(ev({ pointerId: 3, clientX: 500 }))
  look.move(ev({ pointerId: 3, clientX: 600 }))
  assert.deepEqual(turns, [])
  look.move(ev({ pointerId: 2, clientX: 310 }))
  assert.equal(turns.length, 1)
  assert.ok(turns[0][0] > 10, 'a finger turns faster than the mouse')
  look.up(ev({ pointerId: 1 }))
  look.move(ev({ pointerId: 2, clientX: 320 }))
  assert.equal(turns.length, 2)
  look.up(ev({ pointerId: 2 }))
  look.move(ev({ pointerId: 2, clientX: 400 }))
  assert.equal(turns.length, 2)
})

test('mouse drags at 1:1, and nothing happens on the street', () => {
  const { look, turns, leave } = setup()
  look.down(ev({ pointerType: 'mouse' }))
  look.move(ev({ pointerType: 'mouse', clientX: 7, clientY: -3 }))
  assert.deepEqual(turns, [[7, -3]])
  leave()
  const down = ev({ pointerId: 4 })
  look.down(down)
  look.move(ev({ pointerType: 'mouse', clientX: 90 }))
  assert.equal(down.stopped, false)
  assert.equal(turns.length, 1)
})

test('desktop: a click on the scene locks the cursor, and locked moves turn the view', () => {
  const doc = lockDoc(false)
  const prev = globalThis.document
  globalThis.document = doc
  try {
    const { look, turns } = setup()
    let asked = 0
    const canvas = { tagName: 'CANVAS', requestPointerLock: () => { asked++; doc.pointerLockElement = canvas; return Promise.resolve() } }
    look.down(ev({ pointerType: 'touch', target: canvas }))
    look.up(ev({}))
    look.down(ev({ pointerType: 'mouse', target: { tagName: 'BUTTON', requestPointerLock: canvas.requestPointerLock } }))
    assert.equal(asked, 0, 'fingers and HUD presses never lock')
    doc.body.dataset.photo = 'on'
    look.down(ev({ pointerType: 'mouse', target: canvas }))
    look.up(ev({}))
    assert.equal(asked, 0, 'photo mode keeps a free cursor')
    delete doc.body.dataset.photo
    look.down(ev({ pointerType: 'mouse', target: canvas }))
    look.up(ev({}))
    assert.equal(asked, 1)
    look.move(ev({ pointerType: 'mouse', pointerId: 9, movementX: 5, movementY: 2 }))
    assert.deepEqual(turns, [[5, 2]], 'locked: no button held, movementX/Y')
    look.down(ev({ pointerType: 'mouse', target: canvas }))
    assert.equal(asked, 1, 'already locked')
  } finally {
    globalThis.document = prev
  }
})

// IDOK-1134：室内（机场到达厅 / 小香港 / 十字街）与街头共用锁定守卫 —— 弹层开着时鼠标点击不抢锁，
// 关掉弹层后同一次点击流程恢复锁定。玩家反馈正是在机场到达厅室内开地图 / 确认框后无法再进视角。
test('IDOK-1134: indoors an open overlay keeps the cursor free, closing it restores the lock', () => {
  const doc = lockDoc(true)
  const prev = globalThis.document
  globalThis.document = doc
  try {
    const { look } = setup()
    let asked = 0
    const canvas = { tagName: 'CANVAS', requestPointerLock: () => { asked++; doc.pointerLockElement = canvas; return Promise.resolve() } }
    look.down(ev({ pointerType: 'mouse', target: canvas }))
    look.up(ev({}))
    assert.equal(asked, 0, 'open pause mask: no lock grab indoors')
    // 关掉弹层（选择器不再命中）后，下一次点击恢复锁定。
    doc.querySelector = () => null
    doc.querySelectorAll = () => []
    look.down(ev({ pointerType: 'mouse', target: canvas }))
    look.up(ev({}))
    assert.equal(asked, 1, 'overlay closed: lock returns')
  } finally {
    globalThis.document = prev
  }
})

test('IDOK-1176: the Guilin Pass card is a dialog, so ui/walk hands the cursor back while it is up', () => {
  const fake = present => ({ body: { dataset: {}, hasAttribute: () => false }, querySelector: sel => (present && sel.includes('.gp-claim') ? {} : null) })
  assert.equal(isModalOrOverlayOpen(fake(true)), true, 'open card releases the lock')
  assert.equal(isModalOrOverlayOpen(fake(false)), false, 'no card, no block')
})

test('IDOK-1176 rework: an open map or pass card blocks the indoor click-to-lock', () => {
  for (const sel of ['.atlas.show', '.gp-claim', '.pause-mask:not([hidden])']) {
    const doc = { pointerLockElement: null, querySelector: s => (s.includes(sel) ? {} : null), body: { dataset: {}, hasAttribute: () => false } }
    const prev = globalThis.document
    globalThis.document = doc
    try {
      const { look } = setup()
      let asked = 0
      const canvas = { tagName: 'CANVAS', requestPointerLock: () => { asked++; return Promise.resolve() } }
      look.down(ev({ pointerType: 'mouse', target: canvas }))
      look.up(ev({}))
      assert.equal(asked, 0, sel)
    } finally {
      globalThis.document = prev
    }
  }
})

test('IDOK-1176 rework: the airport hall counts as an indoor scene for the street guards', () => {
  const doc = dataset => ({ body: { dataset } })
  assert.equal(isIndoorSceneActive(doc({ aptActive: '1' })), true)
  assert.equal(isIndoorSceneActive(doc({ xxgActive: '1' })), true)
  assert.equal(isIndoorSceneActive(doc({})), false)
})
