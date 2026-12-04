import assert from 'node:assert/strict'
import {test} from 'node:test'
import {member, marker, alreadyPosted, summarize} from './watch.mjs'

test('membership lookup uses organization membership and propagates API failures', () => {
  assert(member('someone', args => assert.deepEqual(args, ['api','--silent','orgs/idoknow/members/someone'])))
  const fail = status => () => {throw Object.assign(new Error('gh'), {stderr:'HTTP ' + status})}
  assert.equal(member('outside',fail(404)), false)
  assert.throws(() => member('unknown',fail(403)))
})

test('reuse requires this reporter and the exact head revision', () => {
  const pr = {base:{sha:'a'.repeat(40)},head:{sha:'b'.repeat(40)}}
  const tag = marker(pr)
  const comments = [{user:{login:'worker'},body:tag + '\nreport'}]
  assert(alreadyPosted(comments,'worker',tag))
  assert(!alreadyPosted(comments,'other',tag))
  pr.base.sha = 'd'.repeat(40)
  assert(alreadyPosted(comments,'worker',marker(pr)))
  pr.head.sha = 'c'.repeat(40)
  assert(!alreadyPosted(comments,'worker',marker(pr)))
  pr.head.sha = 'invalid'
  assert.throws(() => marker(pr))
})

test('summary uses three independent measurements and keeps noisy metrics visible', () => {
  const runs = [100,103,180].map(calls => {
    const metrics = {calls,triangles:20000,fps:60,frameP95:17,longFramePct:0,heap:80}
    return {sha:'x',routes:{walk:metrics,drive:metrics,fly:metrics}}
  })
  const {summary,noisy} = summarize(runs)
  assert.equal(summary.routes.drive.calls,103)
  assert.deepEqual(noisy,['walk/calls','drive/calls','fly/calls'])
  assert.throws(() => summarize(runs.slice(1)))
  runs[1].sha = 'y'
  assert.throws(() => summarize(runs))
})
