import { isBlockWithInlineContent } from './blocks'
import type { BlockId } from './blocks'
import type { DocumentState } from './document'
import { serializeInlineDiscussionToJson } from './document-json-output'
import type { InlineDiscussionJsonOutput } from './document-json-output'
import type { InlineDiscussion } from './inline-discussions'
import { isDiscussableInlineNode, isMentionNode } from './inline-nodes'
import type { DiscussableInlineNode, NodeId } from './inline-nodes'

/** A run of collecting discussions from a {@link DiscussableInlineNode}. */
export interface CollectedDiscussionRun {
  /** The {@link Block} that owns the {@link DiscussableInlineNode}. */
  readonly blockId: BlockId

  /** The {@link DiscussableInlineNode} that carries the discussions. */
  readonly node: DiscussableInlineNode

  /** The discussions carried by the {@link DiscussableInlineNode}. */
  readonly discussions: readonly InlineDiscussion[]
}

/** Accumulator for collected discussions. */
export interface CollectedDiscussionAccumulator {
  /** The JSON snapshot of the {@link DiscussableInlineNode} that carries the discussions. */
  readonly snapshot: InlineDiscussionJsonOutput

  /** The text of the {@link DiscussableInlineNode} that carries the discussions. */
  readonly texts: string[]

  /** The anchors that carry the discussions. */
  readonly anchors: DiscussionAnchor[]
}

/** Callback to resolve the text of mentions by entity id. */
export type ResolveMentionsTextCallback = (
  entityIds: readonly string[],
) => Readonly<Record<string, string>>

/** Gets the text of a {@link DiscussableInlineNode} with mentions resolved. */
export function getNodeText(
  node: DiscussableInlineNode,
  mentionsTexts: Readonly<Record<string, string>>,
): string {
  if (isMentionNode(node)) {
    return mentionsTexts[node.entity.id] ?? ''
  }
  return node.text
}

/** {@link DiscussableInlineNode} carrying a discussion. */
export interface DiscussionAnchor {
  /** The {@link Block} that owns the {@link DiscussableInlineNode}. */
  readonly blockId: BlockId

  /** The {@link DiscussableInlineNode} that carries the discussion. */
  readonly nodeId: NodeId
}

/**
 * JSON snapshot of a {@link InlineDiscussion} extracted from {@link DocumentState}.
 *
 * Extends {@link InlineDiscussionJsonOutput} and adds:
 *  - Concatenated text of anchored `text` / `link` nodes, in document order.
 *  - Inline nodes that currently carry this discussion id.
 */
export interface DiscussionWithContext extends InlineDiscussionJsonOutput {
  /**
   * Concatenated text of anchored `text` / `link` nodes, in document order.
   * Mentions contribute `''` — Dactylo does not own mention rendering
   * so it's up to developers to resolve and provide the text for mentions by entity id.
   */
  readonly text: string

  /** Inline nodes that currently carry this discussion id. */
  readonly anchors: readonly DiscussionAnchor[]
}

/** Options for collecting discussions against {@link DocumentState}. */
export interface CollectDiscussionsQuery {
  /** Whether to include **only** unresolved discussions. */
  readonly unresolved?: boolean
}

/**
 * Collects discussions from {@link DocumentState}
 * and gets the anchors that carry the discussions.
 *
 * Resolves the text of anchored `text` / `link` nodes, in document order.
 * Mentions' texts resolve through the `resolveMentionsText` function provided by developers.
 *
 * Returns a JSON {@link DiscussionWithContext} as index by discussion id.
 */
export function collectDiscussions(
  state: DocumentState,
  opts: {
    resolveMentionsText?: ResolveMentionsTextCallback
    query: CollectDiscussionsQuery
  },
): Map<string, DiscussionWithContext> {
  const { resolveMentionsText, query } = opts
  const { unresolved = false } = query

  const runs: CollectedDiscussionRun[] = []
  const mentionEntityIds = new Set<string>()

  const indexById = new Map<string, DiscussionWithContext>()

  for (const blockId of state.blockOrderById) {
    const block = state.blocks.get(blockId)
    if (!block || !isBlockWithInlineContent(block)) {
      continue
    }

    for (const node of block.content) {
      if (!isDiscussableInlineNode(node) || node.discussions.length <= 0) {
        continue
      }

      const discussions = unresolved
        ? node.discussions.filter((discussion) => !discussion.resolved)
        : node.discussions
      if (discussions.length <= 0) {
        continue
      }

      runs.push({ blockId: block.id, discussions, node })

      if (isMentionNode(node)) {
        mentionEntityIds.add(node.entity.id)
      }
    }
  }

  const mentionsTexts =
    mentionEntityIds.size > 0 && resolveMentionsText
      ? resolveMentionsText([...mentionEntityIds])
      : {}

  const accumulatorsById = new Map<string, CollectedDiscussionAccumulator>()

  for (const run of runs) {
    const text = getNodeText(run.node, mentionsTexts)
    const anchor: DiscussionAnchor = {
      blockId: run.blockId,
      nodeId: run.node.id,
    }

    for (const discussion of run.discussions) {
      const existing = accumulatorsById.get(discussion.id)
      if (!existing) {
        accumulatorsById.set(discussion.id, {
          anchors: [anchor],
          snapshot: serializeInlineDiscussionToJson(discussion),
          texts: [text],
        })
        continue
      }

      existing.texts.push(text)
      existing.anchors.push(anchor)
    }
  }

  for (const accumulator of accumulatorsById.values()) {
    indexById.set(accumulator.snapshot.id, {
      ...accumulator.snapshot,
      text: accumulator.texts.join(''),
      anchors: accumulator.anchors,
    })
  }

  return indexById
}
