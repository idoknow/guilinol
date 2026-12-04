import assert from 'node:assert/strict'
import {test} from 'node:test'
import {report} from './ci-report.mjs'
test('200 extra draws fail while timing changes are report-only', () => {
  const route = {counts:{calls:100,triangles:500,geometries:40,textures:15},heap:10,fps:60,frameP95:18,longFramePct:0}
  const sample = {sha:'a', routes:{walk:route,drive:route,fly:route}}
  const base = [sample,sample,sample], head = base.map(s => structuredClone(s))
  head[0].routes.walk.frameP95 = 900
  for (const run of head) run.routes.walk.counts.calls += 200
  const rows = report(base,head)
  assert(rows.filter(r=>r.fail).every(r=>r.metric==='calls'))
  assert(rows.some(r=>r.fail))
  assert(!rows.find(r=>r.route==='walk' && r.metric==='frameP95').identical)
})
