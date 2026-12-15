import {
  findNodeInBlockWithInlineContent,
  isBlockWithInlineContent,
} from './blocks'
import type { BlockId, BlockWithInlineContent } from './blocks'
import { warn } from './console'
import { getBlockOrNull } from './document'
import type { EditorContext } from './editor-context'
import {
  canJoinAtMergeSeam,
  createTextNode,
  getInlineNodeTextLength,
  isCaretAtom,
  isInlineNodeWithEditableText,
  isMentionNode,
} from './inline-nodes'
import type { InlineNode, NodeId } from './inline-nodes'
import type { Operation } from './operations'
import {
  buildCollapseEmptyBlockOps,
  buildError,
  OperationsBuilder,
  withTrailingSelectionOp,
} from './operations-builder'
import type {
  BuilderOpsIntent,
  OperationRule,
  OperationsBuilderInitialMetadata,
} from './operations-builder'
import { createCursor } from './selection'
import type { TextCursor } from './selection'

/** Situation when the block or node is missing, or the block has no inline content. */
export interface DeleteInlineNodeOpsMissingTargetSituation {
  readonly kind: 'missing-target'
}

/** Situation when the caller named an inline node in a block. */
export interface DeleteInlineNodeOpsTargetSituation {
  readonly kind: 'target'

  readonly block: BlockWithInlineContent
  readonly index: number
  readonly node: InlineNode
}

/** Situation of a delete-inline-node operation. */
export type DeleteInlineNodeOpsSituation =
  | DeleteInlineNodeOpsMissingTargetSituation
  | DeleteInlineNodeOpsTargetSituation

/** Input given to a delete-inline-node operation. */
export interface DeleteInlineNodeOpsInput {
  readonly blockId: BlockId
  readonly nodeId: NodeId
}

/** Resources for a delete-inline-node operation. */
export interface DeleteInlineNodeOpsResources {
  readonly initialMetadata: OperationsBuilderInitialMetadata
}

/** Delete-inline-node operation rule. */
export type DeleteInlineNodeOpsRule = OperationRule<
  DeleteInlineNodeOpsSituation,
  DeleteInlineNodeOpsInput,
  DeleteInlineNodeOpsResources
>

/** Options for constructing a delete-inline-node operations builder. */
export interface DeleteInlineNodeOpsBuilderOptions {
  readonly initialMetadata: OperationsBuilderInitialMetadata
}

/** Whether the remaining inline content tree still has mentions. */
export function remainingInlineContentTreeHasMentions(
  nodes: readonly InlineNode[],
): boolean {
  for (const node of nodes) {
    if (isMentionNode(node)) {
      return true
    }
  }

  return false
}

/** Whether the remaining inline content tree still has stored text. */
export function remainingInlineContentTreeHasStoredText(
  nodes: readonly InlineNode[],
): boolean {
  for (const node of nodes) {
    if (getInlineNodeTextLength(node) > 0) {
      return true
    }
  }

  return false
}

/** Resolves the caret position after a successful delete, once repair ops are chosen. */
export function resolveDeleteCaretPosition(opts: {
  block: BlockWithInlineContent
  /** Remaining inline content tree after the delete. */
  remaining: readonly InlineNode[]

  /** Offset of the joined node. */
  joinedOffset: number | null

  /** Node ID of the joined node. */
  joinedNodeId: NodeId | null

  /** Node ID of the runway. */
  runwayId: NodeId | null

  /** Node ID of the placeholder. */
  placeholderId: NodeId | null

  /** Previous inline node. */
  prev: InlineNode | undefined

  /** Next inline node. */
  next: InlineNode | undefined
}): TextCursor {
  const {
    block,
    remaining,
    joinedOffset,
    joinedNodeId,
    runwayId,
    placeholderId,
    prev,
    next,
  } = opts

  if (placeholderId) {
    return { blockId: block.id, nodeId: placeholderId, offset: 0 }
  }

  if (runwayId) {
    return { blockId: block.id, nodeId: runwayId, offset: 0 }
  }

  if (joinedNodeId !== null && joinedOffset !== null) {
    return { blockId: block.id, nodeId: joinedNodeId, offset: joinedOffset }
  }

  if (next && isInlineNodeWithEditableText(next)) {
    return { blockId: block.id, nodeId: next.id, offset: 0 }
  }

  if (prev && isInlineNodeWithEditableText(prev)) {
    return {
      blockId: block.id,
      nodeId: prev.id,
      offset: prev.text.length,
    }
  }

  const [first] = remaining
  if (!first) {
    buildError(
      'Delete left the block without a caret target.',
      'DeleteInlineNodeOpsBuilder/resolveDeleteCaretPosition',
    )
  }

  return {
    blockId: block.id,
    nodeId: first.id,
    offset: 0,
  }
}

/** Join two editable neighbors onto the left node. Empty right is a remove only. */
export function buildJoinSeamOps(
  blockId: BlockId,
  left: InlineNode,
  right: InlineNode,
): Operation[] {
  if (
    !isInlineNodeWithEditableText(left) ||
    !isInlineNodeWithEditableText(right)
  ) {
    return []
  }

  const ops: Operation[] = []

  if (right.text.length > 0) {
    ops.push({
      __type: 'insert_text',
      blockId,
      nodeId: left.id,
      offset: left.text.length,
      text: right.text,
    })
  }

  ops.push({
    __type: 'remove_inline_node',
    blockId,
    nodeId: right.id,
    snapshot: right,
  })

  return ops
}

/** Rules for an explicit node target. */
export const targetRules: DeleteInlineNodeOpsRule[] = [
  {
    /**
     * 💡 Caller named a node.
     * 🎯 Remove it, join the seam, keep a text runway after a line break or
     *    mention, and collapse leftover empty structure to one unmarked text node.
     */
    build: ({ context, situation, resources }): Operation[] | null => {
      if (situation.kind !== 'target') {
        return null
      }

      const { block, index, node } = situation
      const ops: Operation[] = [
        {
          __type: 'remove_inline_node',
          blockId: block.id,
          nodeId: node.id,
          snapshot: node,
        },
      ]

      let remaining: InlineNode[] = [
        ...block.content.slice(0, index),
        ...block.content.slice(index + 1),
      ]

      const left = remaining[index - 1]
      const right = remaining[index]

      let joinedOffset: number | null = null
      let joinedNodeId: NodeId | null = null

      if (left && right && canJoinAtMergeSeam(left, right)) {
        ops.push(...buildJoinSeamOps(block.id, left, right))

        joinedOffset = isInlineNodeWithEditableText(left) ? left.text.length : 0
        joinedNodeId = left.id

        remaining = [
          ...remaining.slice(0, index - 1),
          left,
          ...remaining.slice(index + 1),
        ]
      }

      let runwayId: NodeId | null = null

      const prev = remaining[index - 1]
      const next = remaining[index]

      const remainingHasMentions =
        remainingInlineContentTreeHasMentions(remaining)

      if (
        !joinedNodeId &&
        prev &&
        isCaretAtom(prev) &&
        (next === undefined || !isInlineNodeWithEditableText(next)) &&
        (remainingHasMentions ||
          remainingInlineContentTreeHasStoredText(remaining))
      ) {
        const runway = createTextNode({
          metadata: resources.initialMetadata.text,
          text: '',
        })

        ops.push({
          __type: 'insert_inline_node',
          afterNodeId: prev.id,
          blockId: block.id,
          node: runway,
        })

        runwayId = runway.id

        remaining = [
          ...remaining.slice(0, index),
          runway,
          ...remaining.slice(index),
        ]
      }

      const last = remaining[remaining.length - 1]
      if (
        last &&
        isCaretAtom(last) &&
        (remainingHasMentions ||
          remainingInlineContentTreeHasStoredText(remaining))
      ) {
        const runway = createTextNode({
          metadata: resources.initialMetadata.text,
          text: '',
        })

        ops.push({
          __type: 'insert_inline_node',
          afterNodeId: last.id,
          blockId: block.id,
          node: runway,
        })

        if (runwayId === null) {
          runwayId = runway.id
        }

        remaining = [...remaining, runway]
      }

      let placeholderId: NodeId | null = null

      if (!remainingHasMentions) {
        const collapsed = buildCollapseEmptyBlockOps(
          block,
          remaining,
          resources.initialMetadata.text,
        )
        if (collapsed) {
          ops.push(...collapsed.ops)
          placeholderId = collapsed.placeholder.id
        }
      }

      const caret = resolveDeleteCaretPosition({
        block,
        joinedNodeId,
        joinedOffset,
        next,
        placeholderId,
        prev,
        remaining,
        runwayId,
      })

      return withTrailingSelectionOp(
        ops,
        createCursor(caret),
        context.selection,
      )
    },
    name: 'target/delete/on-node',
    when: ({ situation }): boolean => situation.kind === 'target',
  },
]

/** Delete-inline-node operations builder. */
export class DeleteInlineNodeOpsBuilder extends OperationsBuilder<
  DeleteInlineNodeOpsSituation,
  DeleteInlineNodeOpsInput,
  DeleteInlineNodeOpsResources
> {
  readonly #initialMetadata: OperationsBuilderInitialMetadata

  constructor(options: DeleteInlineNodeOpsBuilderOptions) {
    super({ name: 'delete-inline-node-ops-builder' })
    this.#initialMetadata = options.initialMetadata
  }

  /** Describes the {@link DeleteInlineNodeOpsSituation}. */
  describe(
    context: EditorContext,
    input: DeleteInlineNodeOpsInput,
  ): DeleteInlineNodeOpsSituation {
    const block = getBlockOrNull(context.state, input.blockId)
    if (!block || !isBlockWithInlineContent(block)) {
      return { kind: 'missing-target' }
    }

    const found = findNodeInBlockWithInlineContent(block, input.nodeId)
    if (!found) {
      return { kind: 'missing-target' }
    }

    return {
      block,
      index: found.index,
      kind: 'target',
      node: found.node,
    }
  }

  /** Builds ops to delete an inline node. */
  build(
    context: EditorContext,
    input: DeleteInlineNodeOpsInput,
  ): BuilderOpsIntent | null {
    const situation = this.describe(context, input)

    if (situation.kind === 'missing-target') {
      return null
    }

    const match = this.iterRules({
      context,
      input,
      resources: { initialMetadata: this.#initialMetadata },
      rules: targetRules,
      situation,
    }).next()
    if (match.done) {
      warn(
        'No rule applied for the given situation and input.',
        'DeleteInlineNodeOpsBuilder/build',
      )
      return null
    }

    const ops = match.value({
      context,
      input,
      resources: { initialMetadata: this.#initialMetadata },
      situation,
    })

    if (ops === null) {
      return null
    }

    return {
      label: 'on-node',
      ops,
    }
  }
}
