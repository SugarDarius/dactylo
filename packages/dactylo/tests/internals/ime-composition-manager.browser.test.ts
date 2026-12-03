import { describe, expect, test, vi } from 'vitest'

import { IMECompositionManager } from '../../src/internals/ime-composition-manager'

function makeManager(opts?: {
  shouldCommit?: (text: string) => [true, string] | [false, null]
}) {
  const afterCommit = vi.fn<(payload: string) => void>()
  const manager = new IMECompositionManager<string>({
    afterCommit,
    shouldCommit: opts?.shouldCommit ?? ((text) => [true, text]),
  })

  return { afterCommit, manager }
}

describe('IMECompositionManager', () => {
  test('flush commits the last pending string once', () => {
    const { afterCommit, manager } = makeManager()

    manager.setPendingText('n')
    manager.setPendingText('に')
    manager.setPendingText('日本語')

    expect(manager.flush()).toBe(true)
    expect(afterCommit).toHaveBeenCalledExactlyOnceWith('日本語')
    expect(manager.lastFlushedText).toBe('日本語')
    expect(manager.pendingText).toBeNull()

    expect(manager.flush()).toBe(true)
    expect(afterCommit).toHaveBeenCalledTimes(1)
  })

  test('flush of empty pending text does not commit', () => {
    const { afterCommit, manager } = makeManager()

    manager.setPendingText('n')
    manager.setPendingText('')

    expect(manager.flush()).toBe(false)
    expect(afterCommit).not.toHaveBeenCalled()
    expect(manager.lastFlushedText).toBeNull()
  })

  test('shouldCommit false skips afterCommit', () => {
    const { afterCommit, manager } = makeManager({
      shouldCommit: () => [false, null],
    })

    manager.setPendingText('日本語')

    expect(manager.flush()).toBe(false)
    expect(afterCommit).not.toHaveBeenCalled()
    expect(manager.lastFlushedText).toBeNull()
  })

  test('setComposing(false) flushes pending text', () => {
    const { afterCommit, manager } = makeManager()

    manager.setComposing(true)
    manager.setPendingText('é')
    manager.setComposing(false)

    expect(manager.isComposing).toBe(false)
    expect(afterCommit).toHaveBeenCalledExactlyOnceWith('é')
  })

  test('opening a session resets a previous flush so a new composition can commit', () => {
    const { afterCommit, manager } = makeManager()

    manager.setComposing(true)
    manager.setPendingText('あ')
    manager.setComposing(false)

    manager.setComposing(true)
    manager.setPendingText('い')
    manager.setComposing(false)

    expect(afterCommit).toHaveBeenNthCalledWith(1, 'あ')
    expect(afterCommit).toHaveBeenNthCalledWith(2, 'い')
    expect(afterCommit).toHaveBeenCalledTimes(2)
  })

  test('notifies when the session opens and closes', () => {
    const { manager } = makeManager()
    const listener = vi.fn()
    manager.observable.subscribe(listener)

    manager.setComposing(true)
    manager.setComposing(false)

    expect(listener).toHaveBeenNthCalledWith(1, { isComposing: true })
    expect(listener).toHaveBeenNthCalledWith(2, { isComposing: false })
  })
})
