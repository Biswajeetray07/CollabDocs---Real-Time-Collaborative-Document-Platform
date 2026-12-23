import { afterEach, describe, expect, it, vi } from 'vitest'
import { chooseModel, chosenModel, lockModel, whenFree } from './model-choice'

afterEach(() => vi.useRealTimers())

describe('the model menu', () => {
  it('starts on Auto and keeps what you choose', () => {
    expect(chosenModel()).toBe('auto')
    chooseModel('qwen')
    expect(chosenModel()).toBe('qwen')
  })

  it('says when a model can be used again', () => {
    const noon = new Date(2026, 11, 24, 12, 0)
    expect(whenFree(25, noon)).toBe('in less than a minute')
    expect(whenFree(3 * 3600, noon)).toMatch(/^at /)
    expect(whenFree(20 * 3600, noon)).toMatch(/^tomorrow at /)
  })

  it('returns the same text when it locks a model', () => {
    vi.useFakeTimers()
    expect(lockModel('qwen', 30)).toBe('in less than a minute')
    vi.runAllTimers()
  })
})
