import assert from 'node:assert/strict'
import {test} from 'node:test'
import {desktopBudget} from './budget.mjs'

test('C-tier frame budgets distinguish median draws from the tail and reject missing values', () => {
  const window = {fps:60,frameP95:17,longFrames:0,calls:165,triangles:900000,textures:100,gpuMiB:300,heapMiB:150}
  const runs = [1,2,3].map(() => {
    const route = {firstMs:2000,playableMs:3000,windows:[{...window},{...window},{...window}]}
    return {routes:{walk:route,drive:structuredClone(route)}}
  })
  assert(desktopBudget(runs).every(r => r.pass))
  runs[2].routes.walk.windows[2].calls = 401
  delete runs[0].routes.drive.windows[1].heapMiB
  assert.deepEqual(desktopBudget(runs).filter(r => !r.pass).map(r => r.name), ['calls p95','heapMiB p95'])
})
