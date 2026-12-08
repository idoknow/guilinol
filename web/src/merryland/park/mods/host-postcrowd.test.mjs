/**
 * ModHost.postCrowd 转发单测。
 * 改前失败说明：改前 ModHost 没有 postCrowd 方法（typeof host.postCrowd === 'undefined'），调用会抛 TypeError。
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createModHost } from './host.ts'

describe('ModHost.postCrowd', () => {
  it('零插件 host：postCrowd 是函数且调用不抛', () => {
    const host = createModHost({}, [])
    assert.equal(typeof host.postCrowd, 'function')
    assert.doesNotThrow(() => host.postCrowd(0.016, 1, 0))
  })

  it('混合插件按挂入顺序转发，step 与 postCrowd 互不触发且参数原样透传', () => {
    const log = []
    const stepArgs = []
    const postArgs = []

    const modA = {
      id: 'test.a',
      mount: () => ({
        step(dt, t, night) {
          log.push('step:A')
          stepArgs.push(['A', dt, t, night])
        },
        postCrowd(dt, t, night) {
          log.push('post:A')
          postArgs.push(['A', dt, t, night])
        },
      }),
    }
    const modB = {
      id: 'test.b',
      mount: () => ({
        step(dt, t, night) {
          log.push('step:B')
          stepArgs.push(['B', dt, t, night])
        },
      }),
    }
    const modC = {
      id: 'test.c',
      mount: () => ({
        postCrowd(dt, t, night) {
          log.push('post:C')
          postArgs.push(['C', dt, t, night])
        },
      }),
    }
    const modD = {
      id: 'test.d',
      mount: () => ({}),
    }

    const host = createModHost({}, [modA, modB, modC, modD])

    host.step(0.016, 4.2, 0.1)
    assert.deepEqual(log, ['step:A', 'step:B'])
    assert.deepEqual(stepArgs, [
      ['A', 0.016, 4.2, 0.1],
      ['B', 0.016, 4.2, 0.1],
    ])
    assert.equal(postArgs.length, 0)

    host.postCrowd(0.02, 10.5, 0.4)
    assert.deepEqual(log, ['step:A', 'step:B', 'post:A', 'post:C'])
    assert.equal(stepArgs.length, 2)
    assert.deepEqual(postArgs, [
      ['A', 0.02, 10.5, 0.4],
      ['C', 0.02, 10.5, 0.4],
    ])
  })

  it('mount 抛错的插件被跳过，postCrowd 照常转发其他插件', () => {
    const log = []
    const origError = console.error
    console.error = () => {}
    try {
      const host = createModHost({}, [
        {
          id: 'test.ok1',
          mount: () => ({
            postCrowd(dt, t, night) {
              log.push(['ok1', dt, t, night])
            },
          }),
        },
        {
          id: 'test.broken',
          mount() {
            throw new Error('mount boom')
          },
        },
        {
          id: 'test.ok2',
          mount: () => ({
            postCrowd(dt, t, night) {
              log.push(['ok2', dt, t, night])
            },
          }),
        },
      ])

      assert.deepEqual(host.ids, ['test.ok1', 'test.ok2'])
      host.postCrowd(0.02, 10.5, 0.4)
      assert.deepEqual(log, [
        ['ok1', 0.02, 10.5, 0.4],
        ['ok2', 0.02, 10.5, 0.4],
      ])
    } finally {
      console.error = origError
    }
  })

  it('dispose 后 postCrowd 不再转发', () => {
    let calls = 0
    const host = createModHost({}, [
      {
        id: 'test.live',
        mount: () => ({
          postCrowd() {
            calls++
          },
        }),
      },
    ])

    host.postCrowd(0.016, 1, 0)
    assert.equal(calls, 1)

    host.dispose()
    host.postCrowd(0.016, 2, 0)
    assert.equal(calls, 1)
  })
})
