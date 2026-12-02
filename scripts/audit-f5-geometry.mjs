import {mkdtemp, readFile, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {build, preview} from 'vite'
import {chromium} from 'playwright'

const dir=process.argv[2]
if(!dir) throw Error('Pass the directory containing the pinned world/ and landmarks/ assets')
const pins={
  'world/roads/-2_-1.json.gz':'f4f724b1aaf8b5ffb48804bf3f7c467cb31f74443302e7cb4e3642346ad1af3a',
  'street-furniture/bus-stops.json':'f45af2ed0a238380f0b50190778bc184d0922aeb89f83d47c2ddf288293a8b56',
  'world/manifest.json':'168b164aa6c3b81c772f27714bcf21c0a43f2aa5ecdf4e9f7dc88eba27a376bd',
  'world/102_38.glc':'b9058f15b4726a4f49557d2d1286c5daaaa82dd3a18672222b8064edf8b9b669',
  'world/parts/102_38.191fe8de5378.json.gz':'b92daa2a7bc614c04453fbc2eb486914a0d2c2c809f1e878437f765cf3edd153',
  'landmarks/nikoniko.glb':'53594d33d061a3b498e20a11e18a72af812e6c2e8f5a3ad7a868ec481b9bc2e6',
}
const assets=new Map()
for(const [path,hash] of Object.entries(pins)){
  const bytes=await readFile(join(dir,path))
  if(createHash('sha256').update(bytes).digest('hex')!==hash)throw Error(`Hash mismatch: ${path}`)
  assets.set('/'+path,bytes)
}
const outDir=await mkdtemp(join(tmpdir(),'f5-geometry-'))
let server,browser
try{
  const external=/\/(capture-page|session-mark(?:-dom|-pass)?|fingerprint|cheat-capture|rt\/(?:combat-config|travel-sites)\.json)$/
  const config={configFile:false,publicDir:false,logLevel:'error',build:{outDir,minify:false,rollupOptions:{external,input:'scripts/f5-geometry-client.js',preserveEntrySignatures:'strict',output:{entryFileNames:'audit.js'}}}}
  await build(config)
  server=await preview({...config,preview:{host:'127.0.0.1',port:0}})
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
  const page=await browser.newPage(),origin=`http://127.0.0.1:${server.httpServer.address().port}`
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url())
    if(url.origin!==origin)return route.abort()
    if(assets.has(url.pathname))return route.fulfill({body:assets.get(url.pathname)})
    if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html>'})
    return route.continue()
  })
  await page.goto(origin+'/?cityUpgrade=0')
  console.log(JSON.stringify(await page.evaluate(async()=> (await import('/audit.js')).audit()),null,2))
}finally{await browser?.close();await server?.close();await rm(outDir,{recursive:true,force:true})}
