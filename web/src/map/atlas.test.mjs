import assert from 'node:assert/strict'
import test from 'node:test'
import {loadAtlas} from './atlas.ts'

const YIXIAN = {n: '桂林市逸仙中学', k: 'school', a: ['桂林逸仙中学', '桂林市第二中学', '桂林二中', '二中']}

async function atlasWith(places) {
  const data = {extent: [-2048, -2048, 4096, 4096], roads: [], water: [], green: [], buildings: [], places}
  const gz = await new Response(
    new Blob([JSON.stringify(data)]).stream().pipeThrough(new CompressionStream('gzip')),
  ).arrayBuffer()
  const realFetch = globalThis.fetch
  globalThis.fetch = async () => new Response(gz)
  try {
    return await loadAtlas({atlas: {file: 'atlas.bin'}})
  } finally {
    globalThis.fetch = realFetch
  }
}

test('IDOK-844: stale atlas landing point for 桂林市逸仙中学 is rewritten to the north gate road', async () => {
  const atlas = await atlasWith([{...YIXIAN, x: -1562, z: 1876}])
  for (const query of ['桂林市逸仙中学', '桂林二中', '逸仙中学']) {
    const [hit] = atlas.search(query)
    assert.deepEqual([hit.n, hit.x, hit.z], ['桂林市逸仙中学', -1811, 1628], query)
  }
})

test('a rebuilt atlas already at the gate is left untouched', async () => {
  const atlas = await atlasWith([{...YIXIAN, x: -1811, z: 1628}])
  const [hit] = atlas.search('桂林市逸仙中学')
  assert.deepEqual([hit.x, hit.z], [-1811, 1628])
})

test('the rewrite only matches the stale Yixian point', async () => {
  const atlas = await atlasWith([
    {n: '桂林市培智学校', k: 'school', x: -1562, z: 1876},
    {...YIXIAN, x: -1700, z: 1700},
  ])
  assert.deepEqual(
    atlas.search('桂林市培智学校').map(p => [p.x, p.z]),
    [[-1562, 1876]],
  )
  assert.deepEqual(
    atlas.search('桂林市逸仙中学').map(p => [p.x, p.z]),
    [[-1700, 1700]],
  )
})
