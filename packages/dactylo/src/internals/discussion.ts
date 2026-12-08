import { isBlockWithInlineContent } from './blocks'
import type { BlockId } from './blocks'
import type { DocumentState } from './document'
import { serializeInlineDiscussionToJson } from './document-json-output'
import type { InlineDiscussionJsonOutput } from './document-json-output'
import type { InlineDiscussion } from './inline-discussions'
import {
  getDiscussableInlineNodeText,
  isDiscussableInlineNode,
  isMentionNode,
} from './inline-nodes'
import type { DiscussableInlineNode, NodeId } from './inline-nodes'

/** Callback to resolve the text of mentions by entity id. */
export type ResolveMentionsTextCallback = (
  entityIds: readonly string[],
) => Readonly<Record<string, string>>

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
 * Discussable inline nodes that carry at least one matching discussion,
 * in document order.
 *
 * Time is linear in the number of inline nodes.
 * That full scan is required: there is no live discussion index.
 */
export function collectMatchingDiscussableNodes(
  state: DocumentState,
  matches: (discussion: InlineDiscussion) => boolean,
): { blockId: BlockId; node: DiscussableInlineNode }[] {
  const nodes: { blockId: BlockId; node: DiscussableInlineNode }[] = []

  for (const blockId of state.blockOrderById) {
    const block = state.blocks.get(blockId)
    if (!block || !isBlockWithInlineContent(block)) {
      continue
    }

    for (const node of block.content) {
      if (!isDiscussableInlineNode(node) || node.discussions.length === 0) {
        continue
      }

      if (!node.discussions.some(matches)) {
        continue
      }

      nodes.push({ blockId: block.id, node })
    }
  }

  return nodes
}

/**
 * Collects discussions from {@link DocumentState} by
 * walking the document and grouping inline discussions by id.
 *
 * One discussion can sit on several consecutive nodes: a range highlight text.
 * This finds those nodes in document order, concatenates their text, and
 * records the anchors.
 *
 * Pass `id` to keep a single discussion. Missing id → `[]`.
 *
 * Mentions contribute `''` unless you pass `resolveMentionsText`:
 * 👉🏻 Dactylo does not own mention rendering, so that callback is how names get filled in.
 * It runs at most once, with the distinct entity ids that actually appear on the collected nodes.
 *
 * Two passes because mention text is unknown until that callback returns,
 * and the callback wants every id in one shot.
 * First {@link collectMatchingDiscussableNodes} remembers the nodes that carry
 * a matching discussion and we gather mention ids,
 * then we resolve text and fold into one {@link DiscussionWithContext} per discussion id.
 *
 * Time is linear in the number of inline nodes plus the (node, discussion) pairs we keep.
 * That full scan is required: there is no live discussion index.
 * Unique discussions come out in order of first appearance.
 *
 * Returns an array of {@link DiscussionWithContext}.
 */
export function collectDiscussions(
  state: DocumentState,
  opts: {
    resolveMentionsText?: ResolveMentionsTextCallback
    query: CollectDiscussionsQuery
    /** When set, only this discussion id is collected. */
    id?: string
  },
): DiscussionWithContext[] {
  const { resolveMentionsText, query, id } = opts
  const { unresolved = false } = query

  const matches = (discussion: InlineDiscussion) => {
    if (id !== undefined && discussion.id !== id) {
      return false
    }
    if (unresolved && discussion.resolved) {
      return false
    }
    return true
  }

  const nodes = collectMatchingDiscussableNodes(state, matches)
  const mentionEntityIds = new Set<string>()

  for (const { node } of nodes) {
    if (isMentionNode(node)) {
      mentionEntityIds.add(node.entity.id)
    }
  }

  const mentionsTexts =
    mentionEntityIds.size > 0 && resolveMentionsText
      ? resolveMentionsText([...mentionEntityIds])
      : {}

  const indexById = new Map<
    string,
    {
      snapshot: InlineDiscussionJsonOutput
      texts: string[]
      anchors: DiscussionAnchor[]
    }
  >()

  for (const { blockId, node } of nodes) {
    const text = getDiscussableInlineNodeText(node, mentionsTexts)
    const anchor: DiscussionAnchor = {
      blockId,
      nodeId: node.id,
    }

    for (const discussion of node.discussions) {
      if (!matches(discussion)) {
        continue
      }

      const existing = indexById.get(discussion.id)
      if (!existing) {
        indexById.set(discussion.id, {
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

  const discussionsWithContext: DiscussionWithContext[] = []
  for (const { snapshot, texts, anchors } of indexById.values()) {
    discussionsWithContext.push({
      ...snapshot,
      text: texts.join(''),
      anchors,
    })
  }

  return discussionsWithContext
}
