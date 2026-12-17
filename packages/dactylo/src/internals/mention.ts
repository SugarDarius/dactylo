import { isBlockWithInlineContent } from './blocks'
import type { DocumentState } from './document'
import type {
  BlockJsonOutput,
  DividerBlockJsonOutput,
  DocumentJsonExportCache,
  InlineNodeJsonOutput,
  LineBreakNodeJsonOutput,
  LinkNodeJsonOutput,
  MentionNodeJsonOutput,
  TextNodeJsonOutput,
} from './document-json-output'
import {
  serializeBlockToJson,
  serializeInlineNodeToJson,
} from './document-json-output'
import { isMentionNode } from './inline-nodes'
import type { MentionUID } from './inline-nodes'
import { assertNever, nonNegativeNumber, omit } from './utils'

/** Inline node JSON output without `discussions`. */
export type InlineNodeJsonOutputWithoutDiscussions =
  | Omit<TextNodeJsonOutput, 'discussions'>
  | Omit<LinkNodeJsonOutput, 'discussions'>
  | Omit<MentionNodeJsonOutput, 'discussions'>
  | LineBreakNodeJsonOutput

/** Block JSON output owning the mention without `discussions`. */
export type BlockJsonOutputWithoutDiscussions = Omit<
  Exclude<BlockJsonOutput, DividerBlockJsonOutput>,
  'content'
> & {
  readonly content: readonly InlineNodeJsonOutputWithoutDiscussions[]
}

/** Neighbor block JSON output without `discussions`. */
export type NeighborBlockJsonOutputWithoutDiscussions =
  | DividerBlockJsonOutput
  | BlockJsonOutputWithoutDiscussions

/**
 * JSON snapshot of a {@link MentionNode} extracted from {@link DocumentState}.
 *
 * Extends {@link MentionNodeJsonOutput} without `discussions` and adds:
 *  - JSON of the {@link BlockWithInlineContent} that owns the mention.
 *  - Index of the mention in the block's inline content tree.
 *  - Adjacent blocks in document tree, up to the requested radius.
 *
 * Owned model properties (`id`, `posKey`, `parentId`, `__type`) are omitted.
 * `uid` is kept and dates are ISO strings.
 * Inline `discussions` are omitted throughout (the mention, its owning block, and neighbors).
 */
export interface MentionWithContext extends Omit<
  MentionNodeJsonOutput,
  'discussions'
> {
  /** JSON of the {@link BlockWithInlineContent} that owns the mention. */
  readonly block: BlockJsonOutputWithoutDiscussions

  /** Index of the mention in the block's inline content tree. */
  readonly index: number

  /**
   * Adjacent blocks in document tree, up to the requested radius.
   * Empty when at document edges.
   */
  readonly neighbors: {
    /** Previous blocks in document tree. */
    readonly prev: readonly NeighborBlockJsonOutputWithoutDiscussions[]

    /** Next blocks in document tree. */
    readonly next: readonly NeighborBlockJsonOutputWithoutDiscussions[]
  }
}

/** Options for extracting a {@link MentionWithContext} against {@link DocumentState}. */
export interface ExtractMentionQuery {
  /**
   * How many blocks to include before and after the mention's block.
   * `0` (default) leaves neighbors empty.
   *
   * @example
   * ```ts
   * neighbors: 0 // 👉🏻  Empty neighbors
   * neighbors: 1 // 👉🏻  Include 1 block before and after the mention
   * neighbors: { prev: 1, next: 2 } // 👉🏻  Include 1 block before and 2 blocks after the mention
   * ```
   */
  readonly neighbors?: number | { prev?: number; next?: number }
}

/**
 * Resolves the block neighbors radii for a mention.
 * Ensures non-negative numbers are used.
 */
export function resolveMentionBlockNeighborsRadii(
  neighbors: ExtractMentionQuery['neighbors'],
): { prev: number; next: number } {
  if (typeof neighbors === 'number') {
    const count = nonNegativeNumber(neighbors)

    return {
      next: count,
      prev: count,
    }
  }

  if (typeof neighbors === 'object') {
    return {
      next: neighbors.next ? nonNegativeNumber(neighbors.next) : 0,
      prev: neighbors.prev ? nonNegativeNumber(neighbors.prev) : 0,
    }
  }

  return {
    next: 0,
    prev: 0,
  }
}

/** Drops `discussions` from inline JSON without mutating the export cache. */
export function omitInlineNodeDiscussions(
  node: InlineNodeJsonOutput,
): InlineNodeJsonOutputWithoutDiscussions {
  switch (node.type) {
    case 'line_break': {
      return node
    }
    case 'link': {
      return omit(node, ['discussions'])
    }
    case 'mention': {
      return omit(node, ['discussions'])
    }
    case 'text': {
      return omit(node, ['discussions'])
    }
    default: {
      assertNever(node, {
        hint: 'MentionExtract/omitInlineNodeDiscussions',
      })
    }
  }
}

/** Drops `discussions` from block JSON without mutating the export cache. */
export function omitBlockDiscussions(
  block: BlockJsonOutput,
): NeighborBlockJsonOutputWithoutDiscussions {
  if (block.type === 'divider') {
    return block
  }

  return {
    ...block,
    content: block.content.map(omitInlineNodeDiscussions),
  }
}

/**
 * Resolves the blocks neighbors for the one containing the mention at the given index
 * from {@link DocumentState}'s `blockOrderById` index.
 *
 * Returns a finite number of blocks as neighbors based on `radii` parameter.
 */
export function resolveMentionBlockNeighborsAt(
  state: DocumentState,
  index: number,
  radii: { prev: number; next: number },
  cache: DocumentJsonExportCache,
): {
  next: BlockJsonOutput[]
  prev: BlockJsonOutput[]
} {
  if (radii.prev <= 0 && radii.next <= 0) {
    return { next: [], prev: [] }
  }

  const prev: BlockJsonOutput[] = []
  const next: BlockJsonOutput[] = []

  const prevStart = Math.max(0, index - radii.prev)
  for (let i = prevStart; i < index; i += 1) {
    const id = state.blockOrderById[i]

    const block = id ? state.blocks.get(id) : undefined
    if (block) {
      prev.push(serializeBlockToJson(block, cache))
    }
  }

  const nextEnd = Math.min(state.blockOrderById.length, index + 1 + radii.next)
  for (let i = index + 1; i < nextEnd; i += 1) {
    const id = state.blockOrderById[i]

    const block = id ? state.blocks.get(id) : undefined
    if (block) {
      next.push(serializeBlockToJson(block, cache))
    }
  }

  return { next, prev }
}

/**
 * Extracts a mention by its {@link MentionUID} from {@link DocumentState}
 * and gets the neighbor blocks based on the {@link ExtractMentionQuery} parameter.
 *
 * Returns a JSON {@link MentionWithContext} if found, otherwise `null`.
 *
 * Serializes through {@link DocumentJsonExportCache} so export can reuse
 * that JSON; the returned snapshot omits `discussions`.
 */
export function extractMention(
  state: DocumentState,
  uid: MentionUID,
  cache: DocumentJsonExportCache,
  query: ExtractMentionQuery = {},
): MentionWithContext | null {
  const { prev, next } = resolveMentionBlockNeighborsRadii(query.neighbors)

  for (let i = 0; i < state.blockOrderById.length; i += 1) {
    const blockId = state.blockOrderById[i]
    if (!blockId) {
      continue
    }

    const block = state.blocks.get(blockId)
    if (!block || !isBlockWithInlineContent(block)) {
      continue
    }

    for (const [index, node] of block.content.entries()) {
      if (!isMentionNode(node) || node.uid !== uid) {
        continue
      }

      const mentionJson = serializeInlineNodeToJson(node, cache)
      if (mentionJson.type !== 'mention') {
        continue
      }

      const blockJson = serializeBlockToJson(block, cache)
      if (blockJson.type === 'divider') {
        continue
      }

      const neighbors = resolveMentionBlockNeighborsAt(
        state,
        i,
        { next, prev },
        cache,
      )

      return {
        ...omit(mentionJson, ['discussions']),
        block: {
          ...blockJson,
          content: blockJson.content.map(omitInlineNodeDiscussions),
        },
        index,
        neighbors: {
          next: neighbors.next.map(omitBlockDiscussions),
          prev: neighbors.prev.map(omitBlockDiscussions),
        },
      }
    }
  }

  return null
}
