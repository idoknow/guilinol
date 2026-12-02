import {mkdir,writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {chromium} from 'playwright'
import {preview} from 'vite'
import {browserOptions} from './qa-browser.mjs'
import {glHookScript} from './gl-perf.mjs'

const [build,output,phase='after']=process.argv.slice(2)
const poses=[
  ['front',[-140,167,-5726],[-247,170,-5737]],
  ['night',[-169,165,-5704],[-246,174,-5735],20],
  ['entrance',[-198,164,-5710],[-225,164,-5738]],
  ['square',[-87,206,-5660],[-226,160,-5748]],
  ['rear',[-406,212,-5802],[-255,166,-5733]],
  ['north-mouth',[-148,164,-5829],[-160,156,-5746]],
  ['dropoff',[-91,166,-5690],[-154,159,-5748]],
  ['station-plan',[-120,290,-5591],[-230,158,-5732]],
]
await mkdir(output,{recursive:true})
const server=await preview({configFile:false,build:{outDir:resolve(build)},preview:{host:'127.0.0.1',port:0}})
let browser
try {
  browser=await chromium.launch(browserOptions())
  const page=await browser.newPage({viewport:{width:800,height:480},serviceWorkers:'block'})
  await page.addInitScript(glHookScript)
  const token=Buffer.from(JSON.stringify({mode:'fly',x:-140,y:167,z:-5726,lon:110.2986,lat:25.3318,yaw:90,pitch:0,fov:65,alt:167,heading:0,target:null,landmark_id:null,build:'0'.repeat(40)})).toString('base64url')
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?verify&radius=384&flow=0&view=${token}`,{waitUntil:'domcontentloaded'})
  await page.waitForFunction(()=>window.viewer?.stats.readyMs>0,null,{timeout:90000})
  await page.addStyleTag({content:'body * {visibility:hidden!important} canvas {visibility:visible!important} .minimap{display:none!important}'})
  const metrics=[]
  for(const [name,eye,target,hour=12] of poses){
    await page.evaluate(([eye,target,hour])=>{const {camera,clock}=window.viewer;camera.position.set(...eye);camera.lookAt(...target);clock.set(hour)},[eye,target,hour])
    await page.waitForFunction(after=>window.viewer.stats.loaded&&!window.viewer.stats.pending&&(!after||[...window.viewer.stream.landmarks.keys()].some(entry=>entry.id==='guilin_north_station')),phase==='after',{timeout:60000})
    metrics.push(await page.evaluate(async name=>{const calls=[];for(let sample=0;sample<8;sample++){await new Promise(requestAnimationFrame);calls.push(window.viewer.stats.calls)}return {name,calls:calls.sort((left,right)=>left-right)[4],bytes:window.__glPerf.memory().totalBytes}},name))
    await page.screenshot({path:resolve(output,name+'.jpg'),quality:85})
  }
  await writeFile(resolve(output,'metrics.json'),JSON.stringify(metrics))
}finally{await browser?.close();await server.close()}
