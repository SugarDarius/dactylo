import type { IDD } from './augmentation'
import { findNodeInBlockWithInlineContent } from './blocks'
import type { BlockId, BlockWithInlineContent } from './blocks'
import { warn } from './console'
import { collectMatchingDiscussableNodes } from './discussion'
import {
  collectDiscussableSpansInRange,
  compareTextCursors,
  getBlockWithInlineContent,
  normalizeRange,
} from './document'
import type { EditorContext } from './editor-context'
import { DactyloError } from './errors'
import { createInlineDiscussion, upsertDiscussion } from './inline-discussions'
import { isDiscussableInlineNode } from './inline-nodes'
import type { DiscussableInlineNode, NodeId } from './inline-nodes'
import type { Operation } from './operations'
import {
  buildStampDiscussionsSpanOps,
  OperationsBuilder,
  rangeCollapsedError,
  withTrailingSelectionOp,
} from './operations-builder'
import type { BuilderOpsIntent, OperationRule } from './operations-builder'
import { createRange, isCursorSelection, isSelectionActive } from './selection'
import type { RangeSelection, TextCursor } from './selection'
import type { Relax } from './types'

/** Situation with no usable add-discussion target. */
export interface AddDiscussionOpsNoSelectionSituation {
  readonly kind: 'no-selection'
}

/** Situation with a cursor selection. Add discussion is a no-op on a caret. */
export interface AddDiscussionOpsCursorSelectionSituation {
  readonly kind: 'cursor-selection'
}

/** Situation with an explicit range on one discussable node. */
export interface AddDiscussionOpsExplicitTargetSituation {
  readonly kind: 'explicit-target'

  readonly block: BlockWithInlineContent
  readonly node: DiscussableInlineNode
  readonly from: number
  readonly to: number
}

/** Situation with a range selection. */
export interface AddDiscussionOpsRangeSelectionSituation {
  readonly kind: 'range-selection'

  readonly range: RangeSelection
}

/** Situation of an add discussion operation. */
export type AddDiscussionOpsSituation =
  | AddDiscussionOpsNoSelectionSituation
  | AddDiscussionOpsCursorSelectionSituation
  | AddDiscussionOpsExplicitTargetSituation
  | AddDiscussionOpsRangeSelectionSituation

/** Input given to add a discussion on inline nodes. */
export type AddDiscussionInput = Relax<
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
  /** Discussion to add. */
  readonly discussion: {
    readonly id: string
    readonly resolved?: boolean
    readonly data?: IDD
  }

  /**
   * When `false`, skip pushing to the undo stack.
   * Defaults to `true`.
   */
  readonly pushToHistory?: boolean
}

/** Add discussion operation rule. */
export type AddDiscussionOpsRule = OperationRule<
  AddDiscussionOpsSituation,
  AddDiscussionInput
>

/** Whether the input names one discussable node range and should ignore the live selection. */
export function isExplicitTargetInput(input: AddDiscussionInput): input is {
  blockId: BlockId
  nodeId: NodeId
  from: number
  to: number
  discussion: {
    id: string
    resolved?: boolean
    data?: IDD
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

/** Rules for an explicit discussable node range. */
export const explicitTargetRules: AddDiscussionOpsRule[] = [
  {
    /**
     * 💡 Caller named a discussable node range.
     * 🎯 Split that range when needed, then stamp the discussion on the middle
     *    (or on the whole mention — mentions are atomic).
     */
    build: ({ context, situation, input }): Operation[] | null => {
      if (situation.kind !== 'explicit-target') {
        return null
      }

      const { block, node, from, to } = situation
      const discussion = createInlineDiscussion(input.discussion)
      const stamped = buildStampDiscussionsSpanOps(
        block,
        node,
        from,
        to,
        upsertDiscussion(node.discussions, discussion),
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
    name: 'explicit/add-discussion/on-node',
    when: ({ situation }): boolean => situation.kind === 'explicit-target',
  },
]

/** Rules for range selection. */
export const rangeRules: AddDiscussionOpsRule[] = [
  {
    /**
     * 💡 Selection is a range.
     * 🎯 Stamp the discussion on every discussable span (text, link, mention).
     *    Line breaks stay put. Empty span lists are a no-op, not an error.
     */
    build: ({ context, situation, input }): Operation[] | null => {
      if (situation.kind !== 'range-selection') {
        return null
      }

      const { range } = situation
      const spans = collectDiscussableSpansInRange(context.state, range)
      if (spans.length <= 0) {
        return null
      }

      const discussion = createInlineDiscussion(input.discussion)
      const ops: Operation[] = []

      let nextAnchor: TextCursor = range.anchor
      let nextFocus: TextCursor = range.focus

      for (const span of spans) {
        const block = getBlockWithInlineContent(context.state, span.blockId)
        const found = findNodeInBlockWithInlineContent(block, span.nodeId)
        if (!found || !isDiscussableInlineNode(found.node)) {
          continue
        }

        const stamped = buildStampDiscussionsSpanOps(
          block,
          found.node,
          span.from,
          span.to,
          upsertDiscussion(found.node.discussions, discussion),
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
    name: 'range/add-discussion/on-selection',
    when: ({ situation }): boolean => situation.kind === 'range-selection',
  },
]

/** Add discussion operations builder. */
export class AddDiscussionOpsBuilder extends OperationsBuilder<
  AddDiscussionOpsSituation,
  AddDiscussionInput
> {
  constructor() {
    super({ name: 'add-discussion-ops-builder' })
  }

  /** Describes the {@link AddDiscussionOpsSituation}. */
  describe(
    context: EditorContext,
    input: AddDiscussionInput,
  ): AddDiscussionOpsSituation {
    if (isExplicitTargetInput(input)) {
      const block = getBlockWithInlineContent(context.state, input.blockId)
      const found = findNodeInBlockWithInlineContent(block, input.nodeId)

      if (!found || !isDiscussableInlineNode(found.node)) {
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
        'AddDiscussionOpsBuilder/describe',
      )
    }

    return { kind: 'range-selection', range: normalized }
  }

  /** Builds ops to add a discussion on inline nodes. */
  build(
    context: EditorContext,
    input: AddDiscussionInput,
  ): BuilderOpsIntent | null {
    const situation = this.describe(context, input)
    const { kind } = situation

    if (kind === 'no-selection' || kind === 'cursor-selection') {
      return null
    }

    const existing = collectMatchingDiscussableNodes(
      context.state,
      (discussion) => discussion.id === input.discussion.id,
    )

    if (existing.length > 0) {
      throw DactyloError.from({
        code: 'DISCUSSIONS_INVARIANT_VIOLATION',
        hint: 'AddDiscussionOpsBuilder/build',
        message: `Discussion id "${input.discussion.id}" already exists in the document.`,
        payload: { id: input.discussion.id },
      })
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
        'AddDiscussionOpsBuilder/build',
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
