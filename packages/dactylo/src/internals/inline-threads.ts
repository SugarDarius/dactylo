import type { ITD } from './augmentation'
import { shallow } from './shallow'

/**
 * One thread sitting on an inline node.
 *
 * Dactylo stores enough to paint and to overlap:
 *  - who the thread is
 *  - whether it is resolved
 *  - and a JSON structured data to store with the thread.
 */
export interface InlineThread {
  /** Developer-provided id for this thread. */
  readonly id: string

  /** Whether the thread is resolved. */
  readonly resolved: boolean

  /**
   * Developer-provided additional JSON structured data to store with the thread.
   * Defaults to `{}`.
   */
  readonly data: ITD
}

/** Creates an inline thread. */
export function createInlineThread(opts: {
  id: string
  resolved?: boolean
  data?: ITD
}): InlineThread {
  return {
    id: opts.id,
    resolved: opts.resolved ?? false,
    data: opts.data ?? ({} as ITD),
  }
}

/** Checks if two arrays of inline threads are equal. */
export function areThreadsEqual(
  a: readonly InlineThread[],
  b: readonly InlineThread[],
): boolean {
  if (a.length !== b.length) {
    return false
  }

  if (a.length === 0 && b.length === 0) {
    return true
  }

  const byId = new Map<string, InlineThread>(b.map((t) => [t.id, t]))

  for (const thread of a) {
    const bThread = byId.get(thread.id)
    if (!bThread) {
      return false
    }

    if (
      thread.resolved !== bThread.resolved ||
      !shallow(thread.data, bThread.data)
    ) {
      return false
    }
  }

  return true
}

/**
 * Insert or replace by `id`.
 * Overlap on a node that already has this thread updates resolved/data
 * instead of pushing a duplicate.
 */
export function upsertThread(
  threads: readonly InlineThread[],
  next: InlineThread,
): InlineThread[] {
  const index = threads.findIndex((thread) => thread.id === next.id)
  if (index === -1) {
    return [...threads, next]
  }

  const current = threads[index]
  if (
    current &&
    current.resolved === next.resolved &&
    shallow(current.data, next.data)
  ) {
    return [...threads]
  }

  const copy = [...threads]
  copy[index] = next

  return copy
}
