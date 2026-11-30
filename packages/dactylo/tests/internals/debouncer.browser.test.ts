import { afterEach, describe, expect, test, vi } from 'vitest'

import { Debouncer } from '../../src/internals/debouncer'

afterEach(() => {
  vi.useRealTimers()
})

function setup<S, V>(opts: {
  debounceMs?: number
  snapshot: S
  value: V
  isEqual?: (a: S, b: S) => boolean
}) {
  const current = {
    snapshot: opts.snapshot,
    value: opts.value,
  }
  const emit = vi.fn<(value: V) => void>()
  const getSnapshot = vi.fn(() => current.snapshot)
  const getValue = vi.fn(() => current.value)
  const debouncer = new Debouncer({
    debounceMs: opts.debounceMs,
    emit,
    getSnapshot,
    getValue,
    isEqual: opts.isEqual,
  })

  return { current, debouncer, emit, getSnapshot, getValue }
}

describe('Debouncer', () => {
  test('omitted debounceMs emits synchronously on notify', () => {
    const { debouncer, emit, getValue } = setup({
      snapshot: 'a',
      value: 1,
    })

    debouncer.notify()

    expect(getValue).toHaveBeenCalledTimes(1)
    expect(emit).toHaveBeenCalledExactlyOnceWith(1)
  })

  test('debounceMs 0 emits on each new snapshot', () => {
    const { current, debouncer, emit } = setup({
      debounceMs: 0,
      snapshot: 'a',
      value: 1,
    })

    debouncer.notify()
    current.snapshot = 'b'
    current.value = 2
    debouncer.notify()

    expect(emit).toHaveBeenCalledTimes(2)
    expect(emit).toHaveBeenNthCalledWith(1, 1)
    expect(emit).toHaveBeenNthCalledWith(2, 2)
  })

  test('skips notify when the snapshot is Object.is-equal', () => {
    const { current, debouncer, emit, getValue } = setup({
      snapshot: 'a',
      value: 1,
    })

    debouncer.notify()
    current.value = 2
    debouncer.notify()

    expect(getValue).toHaveBeenCalledTimes(1)
    expect(emit).toHaveBeenCalledExactlyOnceWith(1)
  })

  test('custom isEqual can treat distinct snapshots as unchanged', () => {
    const first = { id: 'a' }
    const { current, debouncer, emit, getValue } = setup({
      isEqual: (left, right) => left.id === right.id,
      snapshot: first,
      value: 1,
    })

    debouncer.notify()
    current.snapshot = { id: 'a' }
    current.value = 2
    debouncer.notify()

    expect(getValue).toHaveBeenCalledTimes(1)
    expect(emit).toHaveBeenCalledExactlyOnceWith(1)
  })

  test('debounces a burst and emits the latest getValue', () => {
    vi.useFakeTimers()
    const { current, debouncer, emit, getValue } = setup({
      debounceMs: 300,
      snapshot: 'a',
      value: 1,
    })

    debouncer.notify()
    current.snapshot = 'b'
    current.value = 2
    debouncer.notify()
    current.snapshot = 'c'
    current.value = 3
    debouncer.notify()

    expect(emit).not.toHaveBeenCalled()
    expect(getValue).not.toHaveBeenCalled()

    vi.advanceTimersByTime(300)

    expect(getValue).toHaveBeenCalledTimes(1)
    expect(emit).toHaveBeenCalledExactlyOnceWith(3)
  })

  test('same snapshot during the wait does not reset the timer', () => {
    vi.useFakeTimers()
    const { debouncer, emit } = setup({
      debounceMs: 300,
      snapshot: 'a',
      value: 1,
    })

    debouncer.notify()
    vi.advanceTimersByTime(200)
    debouncer.notify()
    vi.advanceTimersByTime(100)

    expect(emit).toHaveBeenCalledExactlyOnceWith(1)
  })

  test('a later different snapshot resets the timer', () => {
    vi.useFakeTimers()
    const { current, debouncer, emit } = setup({
      debounceMs: 300,
      snapshot: 'a',
      value: 1,
    })

    debouncer.notify()
    vi.advanceTimersByTime(200)
    current.snapshot = 'b'
    current.value = 2
    debouncer.notify()
    vi.advanceTimersByTime(200)

    expect(emit).not.toHaveBeenCalled()

    vi.advanceTimersByTime(100)

    expect(emit).toHaveBeenCalledExactlyOnceWith(2)
  })

  test('flush emits a pending value once', () => {
    vi.useFakeTimers()
    const { current, debouncer, emit } = setup({
      debounceMs: 300,
      snapshot: 'a',
      value: 1,
    })

    debouncer.notify()
    current.snapshot = 'b'
    current.value = 2
    debouncer.notify()
    debouncer.flush()
    debouncer.flush()

    expect(emit).toHaveBeenCalledExactlyOnceWith(2)

    vi.advanceTimersByTime(300)

    expect(emit).toHaveBeenCalledTimes(1)
  })

  test('flush is a no-op when no timer is pending', () => {
    const { debouncer, emit, getValue } = setup({
      snapshot: 'a',
      value: 1,
    })

    debouncer.flush()
    debouncer.notify()
    debouncer.flush()

    expect(getValue).toHaveBeenCalledTimes(1)
    expect(emit).toHaveBeenCalledExactlyOnceWith(1)
  })
})
