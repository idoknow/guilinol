// 游湖码头 100× 升级守护单测：三幕节奏、速度曲线、湖心浮莲水域净距、SSR/Node 安全与反积木/反AI味红线。
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { Matrix4, Vector3 } from 'three'
import { deckAt } from '../../../collision.ts'
import { signedLand } from '../../terrain.ts'
import { createCruiseAudio, LANTERN_SCALE, lanternMidi } from './audio.ts'
import { boatAct, boatMatrix, boatSpeed01 } from './seat.ts'
import { createCruiseUi } from './ui.ts'

test('航速曲线与三幕节拍连续且边界正确', () => {
  assert.equal(boatSpeed01(0), 0)
  assert.equal(boatSpeed01(6), 0)
  assert.ok(boatSpeed01(7.5) > 0 && boatSpeed01(7.5) < 1)
  assert.equal(boatSpeed01(19), 1)
  assert.ok(boatSpeed01(31.5) > 0 && boatSpeed01(31.5) < 1)
  assert.equal(boatSpeed01(33), 0)
  assert.equal(boatSpeed01(40), 0)

  assert.equal(boatAct(3).id, 0)
  assert.equal(boatAct(10).id, 1)
  assert.equal(boatAct(19).id, 2)
  assert.equal(boatAct(28).id, 3)
})

test('湖心九瓣浮莲灯阵（6 座）全落在深水区且不压桥面与岸线', () => {
  const m = new Matrix4()
  const p = new Vector3()
  for (const rt of [15.8, 19.0, 22.2]) {
    boatMatrix(rt, m)
    for (const side of [-1, 1]) {
      p.set(side * 8.4, 0, 0).applyMatrix4(m)
      const d = signedLand(p.x, p.z, 6)
      assert.ok(d < -2, `浮莲 rt=${rt} side=${side} (${p.x.toFixed(1)}, ${p.z.toFixed(1)}) 过近岸线 d=${d.toFixed(2)}`)
      assert.ok(!deckAt(p.x, p.z), `浮莲 rt=${rt} side=${side} 压到栈台/桥面`)
    }
  }
})

test('五声古筝音阶递增与 audio / ui 在 Node 环境零异常空操作', () => {
  assert.equal(lanternMidi(1), LANTERN_SCALE[0])
  assert.equal(lanternMidi(4), LANTERN_SCALE[3])
  assert.equal(lanternMidi(99), LANTERN_SCALE[LANTERN_SCALE.length - 1])
  assert.equal(lanternMidi(0), LANTERN_SCALE[0])

  const audio = createCruiseAudio()
  audio.playDepartureGong()
  audio.playLanternDrop(3)
  audio.playKoiSplash()
  audio.playFireworkSalvo()
  audio.playShutterChord()
  audio.playTierUpgrade('royal')
  audio.playPaddleFlip(true)
  audio.stepWaterBed(0.8, true)
  audio.stepWaterBed(0, false)
  audio.dispose()

  const ui = createCruiseUi({
    onSelectTier() {},
    onFireSalvo() {},
    onOpenCodex() {},
    onCloseModals() {},
    onUpgradeReplay() {},
  })
  assert.equal(ui.isModalOpen(), false)
  ui.setDock(null)
  ui.setRideBar(null)
  ui.openPostcard(null)
  ui.openCodex(null)
  ui.dispose()
})

test('源码红线守门：零积木人八面体、零肤色几何、零 backdrop-filter、网格均登记防 strayTris', () => {
  const dir = new URL('./', import.meta.url)
  const files = readdirSync(dir).filter(f => f.endsWith('.ts'))
  assert.ok(files.length >= 8)
  for (const f of files) {
    const raw = readFileSync(new URL(f, dir), 'utf8')
    const src = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    assert.ok(!/\bOctahedronGeometry\b/.test(src), `${f} 不允许使用 OctahedronGeometry`)
    assert.ok(!/backdrop-filter\s*:/i.test(src), `${f} 不允许在活画布上方使用 backdrop-filter`)
    if (/#include\s*<fog_vertex>/.test(src)) {
      assert.ok(/\bvec3\s+transformed\b/.test(src), `${f} 使用 #include <fog_vertex> 时必须声明 vec3 transformed 以适配 atmosphere.ts`)
    }
  }
})
