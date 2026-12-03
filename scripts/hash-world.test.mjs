import assert from 'node:assert/strict'
import {mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {runInNewContext} from 'node:vm'
import {hashWorld} from './hash-world.mjs'
import {roadIndex,selectWorld,worldUrl} from '../web/src/world-url.ts'

test('successive snapshots through a path-only cache', async context=>{
  const root = mkdtempSync(join(tmpdir(),'world-url-'))
  context.after(()=>rmSync(root,{recursive:true,force:true}))
  const cache = new Map()
  const stored = new Map()
  let misses = 0
  let previous
  for (const revision of ['first','second']) {
    const dist = join(root,revision)
    for (const dir of ['world/roads','admin','sw']) mkdirSync(join(dist,dir),{recursive:true})
    for (const [file,content] of Object.entries({
      'world/manifest.json':'{"version":4,"chunks":[{"file":"changed.glc"},{"file":"same.glc"}]}', 'world/changed.glc':revision,
      'world/same.glc':'unchanged', 'world/opening.bin':'opening', 'world/roads/cells.json':'["1_2"]','world/roads/1_2.json.gz':'road',
      'index.html':'<head><link href="./world/opening.bin"></head>', 'admin/index.html':'<head></head>',
      'precache-manifest.json':JSON.stringify({build:'build',world:{core:['/world/manifest.json'],tiles:['/world/changed.glc']}}),
      'sw/build':readFileSync(new URL('../web/sw.js',import.meta.url),'utf8').replace('__BUILD__','build'),
    })) writeFileSync(join(dist,file),content)
    hashWorld(dist)
    const html = readFileSync(join(dist,'index.html'),'utf8')
    const manifestUrl = html.match(/name="world-manifest.json" content="([^"]+)"/)[1]
    selectWorld(JSON.parse(readFileSync(join(dist,manifestUrl))))
    const changed = worldUrl('changed.glc'), same = worldUrl('same.glc')
    context.mock.method(globalThis,'fetch',async url=>new Response(readFileSync(join(dist,url))))
    assert.deepEqual(await roadIndex('roads/cells.json'),['1_2'])
    assert.match(worldUrl('roads/1_2.json.gz'),/\/roads\/[a-f0-9]{8}\/1_2.json.gz/)
    function request(url) {
      if (!cache.has(url)) { misses++; cache.set(url,readFileSync(join(dist,url),'utf8')) }
      return cache.get(url)
    }
    assert.equal(request(changed),revision)
    assert.equal(request(same),'unchanged')
    assert.ok(html.includes(`href="${worldUrl('opening.bin')}"`))
    const sw = readFileSync(join(dist,'sw/build'),'utf8')
    assert.ok(sw.includes(changed) && sw.includes(manifestUrl))
    const handlers = {}, removed = [], origin = 'https://world.test'
    const generation = 'glol-world-v1'
    runInNewContext(sw, {URL, self:{location:{origin}, clients:{claim(){}}, addEventListener:(kind,fn)=>handlers[kind]=fn}, caches:{
      keys:async()=>['glol-build',generation], delete:async key=>removed.push(key),
      open:async key=>{assert.equal(key,generation); return {keys:async()=>[...stored.keys()].map(url=>({url})),delete:async req=>stored.delete(req.url),match:async url=>stored.get(url)}},
    }})
    let result
    handlers.activate({waitUntil:promise=>{result=promise}}); await result
    assert.deepEqual(removed,[])
    if (previous) {
      assert.notEqual(previous.changed,changed); assert.notEqual(previous.manifestUrl,manifestUrl)
      assert.equal(previous.same,same); assert.equal(misses,3)
      assert.equal(stored.has(origin+previous.changed),false)
      assert.equal(stored.has(origin+previous.manifestUrl),false)
      handlers.fetch({request:new Request(origin+same),respondWith:promise=>{result=promise}})
      assert.equal(await result,'visited tile')
    }
    stored.set(origin+same,'visited tile'); stored.set(origin+changed,revision); stored.set(origin+manifestUrl,'offline manifest')
    handlers.fetch({request:new Request(origin+manifestUrl),respondWith:promise=>{result=promise}})
    assert.equal(await result,'offline manifest')
    previous = {changed,same,manifestUrl}
    assert.equal(readFileSync(join(dist,'world/changed.glc'),'utf8'),revision)
  }
  selectWorld({}); assert.equal(worldUrl('changed.glc'),'/world/changed.glc')
})
