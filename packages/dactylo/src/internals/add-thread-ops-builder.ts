import type { ITD } from './augmentation'
import { findNodeInBlockWithInlineContent } from './blocks'
import type { BlockId, BlockWithInlineContent } from './blocks'
import { warn } from './console'
import {
  collectCommentableSpansInRange,
  compareTextCursors,
  getBlockWithInlineContent,
  normalizeRange,
} from './document'
import type { EditorContext } from './editor-context'
import { createInlineThread, upsertThread } from './inline-threads'
import { isCommentableInlineNode } from './nodes'
import type { CommentableInlineNode, NodeId } from './nodes'
import type { Operation } from './operations'
import {
  buildStampThreadsSpanOps,
  OperationsBuilder,
  rangeCollapsedError,
  withTrailingSelectionOp,
} from './operations-builder'
import type { BuilderOpsIntent, OperationRule } from './operations-builder'
import { createRange, isCursorSelection, isSelectionActive } from './selection'
import type { RangeSelection, TextCursor } from './selection'
import type { Relax } from './types'

/** Situation with no usable add-thread target. */
export interface AddThreadOpsNoSelectionSituation {
  readonly kind: 'no-selection'
}

/** Situation with a cursor selection. Add thread is a no-op on a caret. */
export interface AddThreadOpsCursorSelectionSituation {
  readonly kind: 'cursor-selection'
}

/** Situation with an explicit range on one commentable node. */
export interface AddThreadOpsExplicitTargetSituation {
  readonly kind: 'explicit-target'

  readonly block: BlockWithInlineContent
  readonly node: CommentableInlineNode
  readonly from: number
  readonly to: number
}

/** Situation with a range selection. */
export interface AddThreadOpsRangeSelectionSituation {
  readonly kind: 'range-selection'

  readonly range: RangeSelection
}

/** Situation of an add thread operation. */
export type AddThreadOpsSituation =
  | AddThreadOpsNoSelectionSituation
  | AddThreadOpsCursorSelectionSituation
  | AddThreadOpsExplicitTargetSituation
  | AddThreadOpsRangeSelectionSituation

/** Input given to add a thread on inline nodes. */
export type AddThreadInput = Relax<
  | {
      readonly blockId: BlockId
      readonly nodeId: NodeId
      readonly from: number
      readonly to: number
    }
  | {
      readonly at?: RangeSelection | null
    }
> & {
  /** Thread to add. */
  readonly thread: {
    readonly id: string
    readonly resolved?: boolean
    readonly data?: ITD
  }

  /**
   * When `false`, skip the undo stack.
   * Defaults to `true`.
   */
  readonly pushToHistory?: boolean
}

/** Add thread operation rule. */
export type AddThreadOpsRule = OperationRule<
  AddThreadOpsSituation,
  AddThreadInput
>

/** Whether the input names one commentable node range and should ignore the live selection. */
export function isExplicitTargetInput(input: AddThreadInput): input is {
  blockId: BlockId
  nodeId: NodeId
  from: number
  to: number
  thread: {
    id: string
    resolved?: boolean
    data?: ITD
  }
  pushToHistory?: boolean
} {
  return (
    input.blockId !== undefined &&
    input.nodeId !== undefined &&
    input.from !== undefined &&
    input.to !== undefined
  )
}

/** Rules for an explicit commentable node range. */
export const explicitTargetRules: AddThreadOpsRule[] = [
  {
    /**
     * 💡 Caller named a commentable node range.
     * 🎯 Split that range when needed, then stamp the thread on the middle
     *    (or on the whole mention — mentions are atomic).
     */
    build: ({ context, situation, input }): Operation[] | null => {
      if (situation.kind !== 'explicit-target') {
        return null
      }

      const { block, node, from, to } = situation
      const thread = createInlineThread(input.thread)
      const stamped = buildStampThreadsSpanOps(
        block,
        node,
        from,
        to,
        upsertThread(node.threads, thread),
      )
      if (stamped.ops.length <= 0) {
        return null
      }

      /** Zero-length nodes (mentions) cannot be range-selected: keep the selection. */
      if (stamped.to <= 0) {
        return stamped.ops
      }

      return withTrailingSelectionOp(
        stamped.ops,
        createRange(
          { blockId: block.id, nodeId: stamped.nodeId, offset: 0 },
          { blockId: block.id, nodeId: stamped.nodeId, offset: stamped.to },
        ),
        context.selection,
      )
    },
    name: 'explicit/add-thread/on-node',
    when: ({ situation }): boolean => situation.kind === 'explicit-target',
  },
]

/** Rules for range selection. */
export const rangeRules: AddThreadOpsRule[] = [
  {
    /**
     * 💡 Selection is a range.
     * 🎯 Stamp the thread on every commentable span (text, link, mention).
     *    Line breaks stay put. Empty span lists are a no-op, not an error.
     */
    build: ({ context, situation, input }): Operation[] | null => {
      if (situation.kind !== 'range-selection') {
        return null
      }

      const { range } = situation
      const spans = collectCommentableSpansInRange(context.state, range)
      if (spans.length <= 0) {
        return null
      }

      const thread = createInlineThread(input.thread)
      const ops: Operation[] = []

      let nextAnchor: TextCursor = range.anchor
      let nextFocus: TextCursor = range.focus

      for (const span of spans) {
        const block = getBlockWithInlineContent(context.state, span.blockId)
        const found = findNodeInBlockWithInlineContent(block, span.nodeId)
        if (!found || !isCommentableInlineNode(found.node)) {
          continue
        }

        const stamped = buildStampThreadsSpanOps(
          block,
          found.node,
          span.from,
          span.to,
          upsertThread(found.node.threads, thread),
        )
        ops.push(...stamped.ops)

        if (
          span.blockId === range.anchor.blockId &&
          span.nodeId === range.anchor.nodeId
        ) {
          nextAnchor = {
            blockId: span.blockId,
            nodeId: stamped.nodeId,
            offset: 0,
          }
        }

        if (
          span.blockId === range.focus.blockId &&
          span.nodeId === range.focus.nodeId
        ) {
          nextFocus = {
            blockId: span.blockId,
            nodeId: stamped.nodeId,
            offset: stamped.to,
          }
        }
      }

      if (ops.length <= 0) {
        return null
      }

      return withTrailingSelectionOp(
        ops,
        createRange(nextAnchor, nextFocus),
        context.selection,
      )
    },
    name: 'range/add-thread/on-selection',
    when: ({ situation }): boolean => situation.kind === 'range-selection',
  },
]

/** Add thread operations builder. */
export class AddThreadOpsBuilder extends OperationsBuilder<
  AddThreadOpsSituation,
  AddThreadInput
> {
  constructor() {
    super({ name: 'add-thread-ops-builder' })
  }

  /** Describes the {@link AddThreadOpsSituation}. */
  describe(
    context: EditorContext,
    input: AddThreadInput,
  ): AddThreadOpsSituation {
    if (isExplicitTargetInput(input)) {
      const block = getBlockWithInlineContent(context.state, input.blockId)
      const found = findNodeInBlockWithInlineContent(block, input.nodeId)

      if (!found || !isCommentableInlineNode(found.node)) {
        return { kind: 'no-selection' }
      }

      return {
        block,
        from: input.from,
        kind: 'explicit-target',
        node: found.node,
        to: input.to,
      }
    }

    const selection = input.at === undefined ? context.selection : input.at
    if (!isSelectionActive(selection)) {
      return { kind: 'no-selection' }
    }

    if (isCursorSelection(selection)) {
      return { kind: 'cursor-selection' }
    }

    const normalized = normalizeRange(context.state, selection)
    const { anchor, focus } = normalized

    if (compareTextCursors(context.state, anchor, focus) >= 0) {
      rangeCollapsedError(
        'Range selection is collapsed; expected anchor to precede focus.',
        'AddThreadOpsBuilder/describe',
      )
    }

    return { kind: 'range-selection', range: normalized }
  }

  /** Builds ops to add a thread on inline nodes. */
  build(
    context: EditorContext,
    input: AddThreadInput,
  ): BuilderOpsIntent | null {
    const situation = this.describe(context, input)
    const { kind } = situation

    if (kind === 'no-selection' || kind === 'cursor-selection') {
      return null
    }

    const isExplicitKind = kind === 'explicit-target'
    const rules = isExplicitKind ? explicitTargetRules : rangeRules

    const match = this.iterRules({
      context,
      input,
      resources: null,
      rules,
      situation,
    }).next()
    if (match.done) {
      warn(
        'No rule applied for the given situation and input.',
        'AddThreadOpsBuilder/build',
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
      label: isExplicitKind ? 'on-node' : 'on-selection',
      ops,
      ...(input.pushToHistory === false ? { skipHistory: true } : {}),
    }
  }
}
