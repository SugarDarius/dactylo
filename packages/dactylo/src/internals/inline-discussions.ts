import type { IDD } from './augmentation'
import { shallow } from './shallow'

/**
 * One discussion sitting on an inline node.
 *
 * Dactylo stores enough to paint and to overlap:
 *  - who the discussion is
 *  - whether it is resolved
 *  - and a JSON structured data to store with the discussion.
 */
export interface InlineDiscussion {
  /** Developer-provided id for this discussion. */
  readonly id: string

  /** Whether the discussion is resolved. */
  readonly resolved: boolean

  /**
   * Developer-provided additional JSON structured data to store with the discussion.
   * Defaults to `{}`.
   */
  readonly data: IDD

  /** When the discussion was created.  */
  readonly createdAt: Date

  /** When the discussion was last updated. */
  readonly updatedAt: Date | null
}

/** Creates an inline discussion. */
export function createInlineDiscussion(opts: {
  id: string
  resolved?: boolean
  data?: IDD
  createdAt?: Date
  updatedAt?: Date | null
}): InlineDiscussion {
  return {
    id: opts.id,
    resolved: opts.resolved ?? false,
    data: opts.data ?? ({} as IDD),
    createdAt: opts.createdAt ?? new Date(),
    updatedAt: opts.updatedAt ?? null,
  }
}

/** Checks if two arrays of inline discussions are equal. */
export function areDiscussionsEqual(
  a: readonly InlineDiscussion[],
  b: readonly InlineDiscussion[],
): boolean {
  if (a.length !== b.length) {
    return false
  }

  if (a.length === 0 && b.length === 0) {
    return true
  }

  const byId = new Map<string, InlineDiscussion>(b.map((t) => [t.id, t]))

  for (const discussion of a) {
    const bDiscussion = byId.get(discussion.id)
    if (!bDiscussion) {
      return false
    }

    if (
      discussion.resolved !== bDiscussion.resolved ||
      !shallow(discussion.data, bDiscussion.data)
    ) {
      return false
    }
  }

  return true
}

/**
 * Insert or replace a discussion by `id`.
 * Overlap on a node that already has this discussions updates
 * resolved/data instead of pushing a duplicate.
 */
export function upsertDiscussion(
  discussions: readonly InlineDiscussion[],
  next: InlineDiscussion,
): InlineDiscussion[] {
  const index = discussions.findIndex((discussion) => discussion.id === next.id)
  if (index === -1) {
    return [...discussions, next]
  }

  const current = discussions[index]
  if (
    current &&
    current.resolved === next.resolved &&
    shallow(current.data, next.data)
  ) {
    return [...discussions]
  }

  const copy = [...discussions]
  copy[index] = next

  return copy
}

/** Drops the discussion with `id`. Missing id leaves the list unchanged. */
export function removeDiscussion(
  discussions: readonly InlineDiscussion[],
  id: string,
): InlineDiscussion[] {
  return discussions.filter((discussion) => discussion.id !== id)
}
