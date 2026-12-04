import type { ITD } from './augmentation'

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
