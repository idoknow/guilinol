// IDOK-903 新手引导：存档块合并规则、导航线不穿墙，无需浏览器。
import test from 'node:test'
import assert from 'node:assert/strict'
import {freeRidePending,guidePending,mergeOnboarding,newcomerBlock,passHeld,readOnboarding} from './save-block.ts'
import {CITY_PRESET,ROUTE_TO_COUNTER,ROUTE_TO_DOOR} from './routes.ts'
import {OBSTACLES,PLAYER,WALKABLE} from '../airport-hall/layout.ts'
import {clearAt} from '../airport-hall/collision.ts'
import {SHIZIJIE_ORIGIN} from '../shizijie-zone.ts'
import {sanitizeSave,mergeCloudAndLocalSave,createDefaultSave,cloneSave,resetSaveForTesting,setSaveStorageForTest} from '../game/save.ts'
import {beginNewcomer,claimPass,finishGuide,guideUnfinished} from './pass.ts'
import {mountNewcomer} from './entry.ts'

test('old saves have no block: pass held, no free ride',()=>{
  assert.equal(readOnboarding(undefined),undefined)
  assert.equal(passHeld(undefined),true)
  assert.equal(freeRidePending(undefined),false)
  assert.equal(sanitizeSave(createDefaultSave(1)).save.onboarding,undefined)
})

test('newcomer block survives sanitize and clone',()=>{
  const save = createDefaultSave(1); save.onboarding = newcomerBlock(5)
  const back = cloneSave(sanitizeSave(JSON.parse(JSON.stringify(save))).save)
  assert.deepEqual(back.onboarding,{version:1,pass:'pending',ride:'pending',since:5})
  assert.equal(passHeld(back.onboarding),false)
  assert.equal(freeRidePending(back.onboarding),true)
})

test('merge only moves forward',()=>{
  const fresh = newcomerBlock(5)
  assert.deepEqual(mergeOnboarding(fresh,undefined),fresh)
  assert.deepEqual(mergeOnboarding(undefined,fresh),fresh)
  const held = {...fresh,pass:'held'}, used = {...fresh,ride:'used'}
  assert.deepEqual(mergeOnboarding(held,used),{version:1,pass:'held',ride:'used',since:5})
  const local = createDefaultSave(10); local.onboarding = used
  const cloud = createDefaultSave(20); cloud.onboarding = fresh
  assert.equal(mergeCloudAndLocalSave(local,cloud,30).onboarding.ride,'used')
  // broken fields count as done (never re-lock an old player)
  assert.deepEqual(readOnboarding({pass:'x',ride:1}),{version:1,pass:'held',ride:'used',since:0})
})

test('hall guide lines stay clear of counter, seats, partition',()=>{
  for(const route of [ROUTE_TO_COUNTER,ROUTE_TO_DOOR]) for(let i=1;i<route.length;i++) {
    const a = route[i-1], b = route[i], n = Math.ceil(Math.hypot(b.x-a.x,b.z-a.z)/.25)
    for(let k=0;k<=n;k++) {
      const x = a.x+(b.x-a.x)*k/n, z = a.z+(b.z-a.z)*k/n
      assert.ok(clearAt(WALKABLE,OBSTACLES,PLAYER.radius,x,z),`blocked at ${x.toFixed(2)},${z.toFixed(2)}`)
    }
  }
})

test('city preset is the 十字街 crossing',()=>{
  assert.ok(Math.hypot(CITY_PRESET.x-SHIZIJIE_ORIGIN[0],CITY_PRESET.z-SHIZIJIE_ORIGIN[1])<1)
})

test('guide done only moves forward; old blocks that finished the ride count as done',()=>{
  const fresh = newcomerBlock(5)
  assert.equal(guidePending(undefined),false,'old player')
  assert.equal(guidePending(fresh),true)
  assert.equal(guidePending({...fresh,pass:'held'}),true,'card claimed, taxi not taken yet')
  assert.equal(guidePending({...fresh,pass:'held',ride:'used'}),false,'block written before the guide field existed')
  assert.equal(guidePending({...fresh,guide:'done'}),false,'skipped')
  assert.equal(mergeOnboarding({...fresh,guide:'done'},fresh).guide,'done')
  assert.equal(mergeOnboarding(fresh,{...fresh,guide:'done'}).guide,'done')
  assert.equal('guide' in mergeOnboarding(fresh,fresh),false)
  assert.equal(readOnboarding({...fresh,guide:'weird'}).guide,'done','broken field counts as done')
  const save = createDefaultSave(1); save.onboarding = {...fresh,guide:'done'}
  assert.equal(cloneSave(sanitizeSave(JSON.parse(JSON.stringify(save))).save).onboarding.guide,'done')
})

function memoryStore() {
  const map = new Map()
  return {getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,String(v)),removeItem:k=>map.delete(k)}
}
function resumeHost({pass}={}) {
  setSaveStorageForTest(memoryStore()); resetSaveForTesting(100)
  assert.equal(beginNewcomer(1),true)
  if(pass) claimPass(2)
  const state = {indoor:false,foot:false,settled:false,arrivals:true,entered:[]}
  const host = {
    hall:{isIndoor:()=>state.indoor,enter:async at=>{state.entered.push(at); state.indoor = true; return true},setGuide(){},getProbe:()=>({player:()=>null})},
    taxiPhase:()=>'idle',hail(){},onFoot:()=>state.foot,settled:()=>state.settled,atArrivals:()=>state.arrivals,
  }
  return {state,newcomer:mountNewcomer(host)}
}
const flush = ()=>new Promise(r=>setTimeout(r,0))

// 引导界面（./guide）带 CSS，node 里加载不了，只看接着走的决定；它的告警静音
const quiet = t=>t.mock.method(console,'warn',()=>{})

test('re-entering mid-guide waits for the landing to settle, then goes back into the hall',async t=>{
  quiet(t)
  const {state,newcomer} = resumeHost()
  assert.equal(guideUnfinished(),true)
  newcomer.tick(1/60); await flush()
  assert.deepEqual(state.entered,[],'not in the world yet')
  state.foot = true
  newcomer.tick(1/60); await flush()
  assert.deepEqual(state.entered,[],'online position not placed yet')
  state.settled = true
  newcomer.tick(1/60); await flush()
  assert.deepEqual(state.entered,['spawn'],'card not claimed and standing outside T2: back to the carousel')
  newcomer.abort()
})

test('re-entering mid-guide resumes once, also when the online placement never answers',async t=>{
  quiet(t)
  const {state,newcomer} = resumeHost()
  state.foot = true
  for(let i=0;i<16;i++) newcomer.tick(1)
  await flush()
  assert.deepEqual(state.entered,['spawn'],'gave up waiting after the timeout')
  newcomer.abort()
})

test('no hall trip once the card is held, after a skip, after abort, or away from T2',async t=>{
  quiet(t)
  let {state,newcomer} = resumeHost({pass:true})
  Object.assign(state,{foot:true,settled:true}); newcomer.tick(1/60); await flush()
  assert.deepEqual(state.entered,[],'card held: guide resumes outdoors at the taxi step')
  newcomer.abort()

  ;({state,newcomer} = resumeHost())
  assert.equal(finishGuide(3),true); assert.equal(guideUnfinished(),false)
  Object.assign(state,{foot:true,settled:true}); newcomer.tick(1/60); await flush()
  assert.deepEqual(state.entered,[],'skipped guide stays skipped')

  ;({state,newcomer} = resumeHost())
  newcomer.abort()
  Object.assign(state,{foot:true,settled:true}); newcomer.tick(1/60); await flush()
  assert.deepEqual(state.entered,[],'abort (mode switch / title) disarms until the next entry')
  newcomer.arm(); newcomer.tick(1/60); await flush()
  assert.deepEqual(state.entered,['spawn'],'next entry re-arms')
  newcomer.abort()

  ;({state,newcomer} = resumeHost())
  Object.assign(state,{foot:true,settled:true,arrivals:false}); newcomer.tick(1/60); await flush()
  assert.deepEqual(state.entered,[],'walked off into town: no teleport, the guide card points back to the hall')
  newcomer.abort()
})

test('guest pass card falls back to a complete default avatar (IDOK-1176 rework)', async () => {
  const {defaultAvatar} = await import('../../../lib/avatar.ts')
  const a = defaultAvatar(1)
  assert.equal(a.v, 1)
  for (const k of ['body','skin','face','brows','eyes','hair','hairColor']) assert.ok(a[k] !== undefined, k)
  assert.ok(typeof a.look === 'string' && a.look.length > 0, 'look')
})
