import type { BlockId, BlockWithInlineContent } from './blocks'
import { warn } from './console'
import { collectMatchingDiscussableNodes } from './discussion'
import { getBlockWithInlineContent } from './document'
import type { EditorContext } from './editor-context'
import { removeDiscussion } from './inline-discussions'
import {
  coalesceInlineNodes,
  isDiscussableInlineNode,
  isTextNode,
} from './inline-nodes'
import type { InlineNode, NodeId, TextNode } from './inline-nodes'
import type { Operation } from './operations'
import {
  buildUpdateDiscussableNodeOp,
  OperationsBuilder,
  withTrailingSelectionOp,
} from './operations-builder'
import type { BuilderOpsIntent, OperationRule } from './operations-builder'
import {
  areSelectionsEqual,
  remapAbsorbedNodeSelectionOffsets,
} from './selection'
import type { AbsorbedNodeRemapSelectionOffset } from './selection'

/** Situation when the discussion id is missing from the document. */
export interface RemoveDiscussionOpsNoneSituation {
  readonly kind: 'none'
}

/** Situation when at least one node carries the discussion id. */
export interface RemoveDiscussionOpsByIdSituation {
  readonly kind: 'by-id'

  readonly blockIds: readonly BlockId[]
}

/** Situation of a remove discussion operation. */
export type RemoveDiscussionOpsSituation =
  | RemoveDiscussionOpsNoneSituation
  | RemoveDiscussionOpsByIdSituation

/** Input given to remove a discussion by id. */
export type RemoveDiscussionInput = {
  /** The id of the discussion to remove. */
  readonly id: string

  /**
   * When `true`, push to the undo stack.
   * Defaults to `false`.
   */
  readonly pushToHistory?: boolean
}

/** Remove discussion operation rule. */
export type RemoveDiscussionOpsRule = OperationRule<
  RemoveDiscussionOpsSituation,
  RemoveDiscussionInput
>

/** Strips `id` from a discussable node; leaves other nodes untouched. */
export function stripDiscussionId(node: InlineNode, id: string): InlineNode {
  if (!isDiscussableInlineNode(node)) {
    return node
  }

  return { ...node, discussions: removeDiscussion(node.discussions, id) }
}

/**
 * Emits strip + coalesce ops for one block.
 * Survivors keep their original ids. Absorbed text nodes become
 * `insert_text` on the survivor plus `remove_inline_node`.
 */
export function buildStripDiscussionAndCoalesceOpsForBlock(
  block: BlockWithInlineContent,
  id: string,
): { ops: Operation[]; remap: Map<NodeId, AbsorbedNodeRemapSelectionOffset> } {
  const originalById = new Map(
    block.content.map((node) => [node.id, node] as const),
  )

  const stripped = block.content.map((node) => stripDiscussionId(node, id))
  const coalesced = coalesceInlineNodes(stripped)
  const survivorIds = new Set(coalesced.map((node) => node.id))

  const ops: Operation[] = []
  const remap = new Map<NodeId, AbsorbedNodeRemapSelectionOffset>()

  let index = 0

  while (index < stripped.length) {
    const node = stripped[index]
    if (!node) {
      break
    }

    const original = originalById.get(node.id)
    if (!original) {
      break
    }

    if (!survivorIds.has(node.id)) {
      index += 1
      continue
    }

    const absorbed: TextNode[] = []
    let nextIndex = index + 1

    while (nextIndex < stripped.length) {
      const candidate = stripped[nextIndex]
      if (!candidate || survivorIds.has(candidate.id)) {
        break
      }

      if (isTextNode(candidate)) {
        absorbed.push(candidate)
      }

      nextIndex += 1
    }

    if (isDiscussableInlineNode(original) && isDiscussableInlineNode(node)) {
      const updateOp = buildUpdateDiscussableNodeOp(block.id, original, [
        ...node.discussions,
      ])

      if (updateOp) {
        ops.push(updateOp)
      }
    }

    if (absorbed.length > 0 && isTextNode(original)) {
      let extraOffset = 0
      const extraParts: string[] = []

      for (const absorbedNode of absorbed) {
        remap.set(absorbedNode.id, {
          extraOffset: original.text.length + extraOffset,
          nodeId: original.id,
        })

        extraParts.push(absorbedNode.text)
        extraOffset += absorbedNode.text.length
      }

      const extraText = extraParts.join('')
      if (extraText.length > 0) {
        ops.push({
          __type: 'insert_text',
          blockId: block.id,
          nodeId: original.id,
          offset: original.text.length,
          text: extraText,
        })
      }

      for (const absorbedNode of absorbed.toReversed()) {
        const snapshot = originalById.get(absorbedNode.id)
        if (!snapshot) {
          continue
        }

        ops.push({
          __type: 'remove_inline_node',
          blockId: block.id,
          nodeId: absorbedNode.id,
          snapshot,
        })
      }
    }

    index = nextIndex
  }

  return { ops, remap }
}

/** Unique block ids of matching anchors, in document order. */
export function collectAffectedBlockIds(
  context: EditorContext,
  id: string,
): BlockId[] {
  const nodes = collectMatchingDiscussableNodes(
    context.state,
    (discussion) => discussion.id === id,
  )

  const blockIds: BlockId[] = []
  const seen = new Set<BlockId>()

  for (const { blockId } of nodes) {
    if (seen.has(blockId)) {
      continue
    }

    seen.add(blockId)
    blockIds.push(blockId)
  }

  return blockIds
}

/** Rules for removing a discussion by id. */
export const byIdRules: RemoveDiscussionOpsRule[] = [
  {
    /**
     * 💡 Caller named a discussion id that currently sits on at least one node.
     * 🎯 Strip that id, then coalesce adjacent text nodes that now match.
     */
    build: ({ context, input, situation }): Operation[] | null => {
      if (situation.kind !== 'by-id') {
        return null
      }

      const { blockIds } = situation
      const ops: Operation[] = []
      const remap = new Map<NodeId, AbsorbedNodeRemapSelectionOffset>()

      for (const blockId of blockIds) {
        const block = getBlockWithInlineContent(context.state, blockId)
        const built = buildStripDiscussionAndCoalesceOpsForBlock(
          block,
          input.id,
        )

        ops.push(...built.ops)

        for (const [nodeId, target] of built.remap) {
          remap.set(nodeId, target)
        }
      }

      if (ops.length <= 0) {
        return null
      }

      const nextSelection = remapAbsorbedNodeSelectionOffsets(
        context.selection,
        remap,
      )
      if (
        nextSelection === null ||
        areSelectionsEqual(nextSelection, context.selection)
      ) {
        return ops
      }

      return withTrailingSelectionOp(ops, nextSelection, context.selection)
    },
    name: 'by-id/remove-discussion',
    when: ({ situation }): boolean => situation.kind === 'by-id',
  },
]

/** Remove discussion operations builder. */
export class RemoveDiscussionOpsBuilder extends OperationsBuilder<
  RemoveDiscussionOpsSituation,
  RemoveDiscussionInput
> {
  constructor() {
    super({ name: 'remove-discussion-ops-builder' })
  }

  /** Describes the {@link RemoveDiscussionOpsSituation}. */
  describe(
    context: EditorContext,
    input: RemoveDiscussionInput,
  ): RemoveDiscussionOpsSituation {
    const blockIds = collectAffectedBlockIds(context, input.id)
    if (blockIds.length === 0) {
      return { kind: 'none' }
    }

    return { blockIds, kind: 'by-id' }
  }

  /** Builds ops to remove a discussion by id and coalesce adjacent text nodes. */
  build(
    context: EditorContext,
    input: RemoveDiscussionInput,
  ): BuilderOpsIntent | null {
    const situation = this.describe(context, input)
    if (situation.kind === 'none') {
      return null
    }

    const match = this.iterRules({
      context,
      input,
      resources: null,
      rules: byIdRules,
      situation,
    }).next()
    if (match.done) {
      warn(
        'No rule applied for the given situation and input.',
        'RemoveDiscussionOpsBuilder/build',
      )
      return null
    }

    const ops = match.value({
      context,
      input,
      resources: null,
      situation,
    })

    if (ops === null) {
      return null
    }

    return {
      label: 'by-id',
      ops,
      ...(input.pushToHistory === true ? {} : { skipHistory: true }),
    }
  }
}
