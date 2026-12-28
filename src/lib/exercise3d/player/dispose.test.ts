import { describe, it, expect, vi } from 'vitest'
import { ExercisePlayer } from './index'

const h = vi.hoisted(() => ({ dispose: vi.fn(), forceContextLoss: vi.fn() }))

vi.mock('three', async (importOriginal) => ({
  ...(await importOriginal<typeof import('three')>()),
  WebGLRenderer: class {
    dispose = h.dispose
    forceContextLoss = h.forceContextLoss
    setPixelRatio() {}
    setSize() {}
    render() {}
  },
}))

describe('ExercisePlayer.dispose', () => {
  it('releases the renderer and its WebGL context', () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    vi.stubGlobal('requestAnimationFrame', () => 1)
    vi.stubGlobal('cancelAnimationFrame', () => {})
    new ExercisePlayer(document.createElement('canvas'), { data: '/data' }).dispose()
    expect(h.dispose).toHaveBeenCalled()
    expect(h.forceContextLoss).toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
})
