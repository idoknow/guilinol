// Quick storyboard probe: node scripts/promo/probe-poses.mjs poses.json out-prefix [hour]
import {chromium} from 'playwright'
import {preview} from 'vite'
import {readFile, writeFile} from 'node:fs/promises'
import {browserOptions} from '../qa-browser.mjs'
const [posesFile, prefix, hour='17.6', W='960', H='540'] = process.argv.slice(2)
const poses = JSON.parse(await readFile(posesFile,'utf8'))
const server = await preview({root:'web',configFile:'web/vite.config.ts',preview:{host:'127.0.0.1',port:0}})
const base = `http://127.0.0.1:${server.httpServer.address().port}/`
const browser = await chromium.launch(browserOptions())
const page = await browser.newPage({viewport:{width:+W,height:+H}})
await page.addInitScript(()=>{const g=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(t,o){if(/webgl/.test(t))o={...(o||{}),preserveDrawingBuffer:true};return g.call(this,t,o)}})
await page.clock.install({time:new Date('2026-11-23T08:00:00+08:00')})
await page.goto(base+`?verify&smoke=0&flow=0&traffic=0&time=${hour}&radius=1400`)
const pump=async(fn,ms)=>{const e=Date.now()+ms;while(Date.now()<e){await page.clock.runFor(34);if(await page.evaluate(fn).catch(()=>false))return true;await new Promise(r=>setTimeout(r,25))}return false}
await pump(()=>window.viewer?.stats.firstMs>0,240000)
await page.addStyleTag({content:'body>*:not(canvas){display:none!important}'})
for(const [i,p] of poses.entries()){
  await page.evaluate(p=>{const v=window.viewer,c=v.camera;c.position.set(...p.eye);c.lookAt(...p.look);c.fov=p.fov??50;c.updateProjectionMatrix();c.layers.disable(2);v.clock.hour=p.hour??v.clock.hour;v.clock.flowing=false},p)
  for(let k=0;k<4;k++)await page.clock.runFor(34)
  await pump(()=>{const v=window.viewer;return !v.stats.pending&&!(v.stream.forest?.pending?.size)},120000)
  for(let k=0;k<3;k++)await page.clock.runFor(34)
  const d=await page.evaluate(()=>document.querySelector('canvas').toDataURL('image/jpeg',.85))
  await writeFile(`${prefix}-${String(i).padStart(2,'0')}.jpg`,Buffer.from(d.split(',')[1],'base64'))
  console.log('pose',i,JSON.stringify(p.eye))
}
await browser.close(); await server.close()
