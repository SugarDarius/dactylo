import type { TNM } from './augmentation'
import { findNodeInBlockWithInlineContent } from './blocks'
import type { BlockId, BlockWithInlineContent } from './blocks'
import { warn } from './console'
import {
  collectTextSpansInRange,
  compareTextCursors,
  getBlockWithInlineContent,
  normalizeRange,
} from './document'
import type { EditorContext } from './editor-context'
import { isTextNode } from './inline-nodes'
import type { NodeId, TextNode } from './inline-nodes'
import type { Operation } from './operations'
import {
  buildSplitTextOp,
  OperationsBuilder,
  rangeCollapsedError,
  resolvePatchMetadata,
  withTrailingSelectionOp,
} from './operations-builder'
import type {
  BuilderOpsIntent,
  OperationRule,
  PatchMetadataPolicy,
} from './operations-builder'
import { createRange, isCursorSelection, isSelectionActive } from './selection'
import type { RangeSelection, TextCursor } from './selection'
import { shallow } from './shallow'
import type { Relax } from './types'

/** Situation with no usable isolate target. */
export interface IsolateTextOpsNoSelectionSituation {
  readonly kind: 'no-selection'
}

/** Situation with a cursor selection. Isolate is a no-op on a caret. */
export interface IsolateTextOpsCursorSelectionSituation {
  readonly kind: 'cursor-selection'
}

/** Situation with an explicit text range on one node. */
export interface IsolateTextOpsExplicitTargetSituation {
  readonly kind: 'explicit-target'

  readonly block: BlockWithInlineContent
  readonly node: TextNode
  readonly from: number
  readonly to: number
}

/** Situation with a range selection. */
export interface IsolateTextOpsRangeSelectionSituation {
  readonly kind: 'range-selection'

  readonly range: RangeSelection
}

/** Situation of an isolate operation. */
export type IsolateTextOpsSituation =
  | IsolateTextOpsNoSelectionSituation
  | IsolateTextOpsCursorSelectionSituation
  | IsolateTextOpsExplicitTargetSituation
  | IsolateTextOpsRangeSelectionSituation

/** Input given to an isolate operation. */
export type IsolateTextOpsInput = Relax<
  | {
      readonly blockId: BlockId
      readonly nodeId: NodeId
      readonly from: number
      readonly to: number
    }
  | {
      readonly at?: RangeSelection | null
    }
> & { readonly metadata?: { value: TNM; policy?: PatchMetadataPolicy } }

/** Isolate operation rule. */
export type IsolateTextOpsRule = OperationRule<
  IsolateTextOpsSituation,
  IsolateTextOpsInput
>

/** Whether the input names one text node range and should ignore the live selection. */
export function isExplicitTargetInput(input: IsolateTextOpsInput): input is {
  blockId: BlockId
  nodeId: NodeId
  from: number
  to: number
  metadata?: { value: TNM; policy?: PatchMetadataPolicy }
} {
  return (
    input.blockId !== undefined &&
    input.nodeId !== undefined &&
    input.from !== undefined &&
    input.to !== undefined
  )
}

/** Metadata bag for the isolated middle. Default policy is merge. */
export function resolveIsolatedMetadata(
  source: TNM,
  metadata: IsolateTextOpsInput['metadata'],
): TNM {
  if (!metadata) {
    return source
  }

  return resolvePatchMetadata(
    source,
    metadata.value,
    metadata.policy ?? 'merge',
  )
}

/**
 * Ops to isolate `[from, to)` on one text node:
 *  - Partial range → split text.
 *  - Whole node with a changed bag → update inline node.
 */
export function isolateSpan(
  block: BlockWithInlineContent,
  node: TextNode,
  from: number,
  to: number,
  metadata: IsolateTextOpsInput['metadata'],
): { ops: Operation[]; nodeId: TextNode['id']; to: number } {
  const nextMetadata = resolveIsolatedMetadata(node.metadata, metadata)
  const split = buildSplitTextOp(block, node, from, to, {
    metadata: nextMetadata,
    discussions: [...node.discussions],
  })

  if (split) {
    return {
      nodeId: split.middle.id,
      ops: [split],
      to: split.middle.text.length,
    }
  }

  if (!shallow(node.metadata, nextMetadata)) {
    return {
      nodeId: node.id,
      ops: [
        {
          __type: 'update_inline_node',
          blockId: block.id,
          patch: {
            ...node,
            metadata: nextMetadata,
            updatedAt: new Date(),
          },
          snapshot: node,
        },
      ],
      to: node.text.length,
    }
  }

  return { nodeId: node.id, ops: [], to: node.text.length }
}

/** Rules for an explicit text range. */
export const explicitTargetRules: IsolateTextOpsRule[] = [
  {
    /**
     * 💡 Caller named a text node range.
     * 🎯 Split that range, or patch metadata when it already is the whole node.
     */
    build: ({ context, situation, input }): Operation[] | null => {
      if (situation.kind !== 'explicit-target') {
        return null
      }

      const { block, node, from, to } = situation
      const isolated = isolateSpan(block, node, from, to, input.metadata)
      if (isolated.ops.length <= 0) {
        return null
      }

      return withTrailingSelectionOp(
        isolated.ops,
        createRange(
          { blockId: block.id, nodeId: isolated.nodeId, offset: 0 },
          { blockId: block.id, nodeId: isolated.nodeId, offset: isolated.to },
        ),
        context.selection,
      )
    },
    name: 'explicit/isolate/on-node',
    when: ({ situation }): boolean => situation.kind === 'explicit-target',
  },
]

/** Rules for range selection. */
export const rangeRules: IsolateTextOpsRule[] = [
  {
    /**
     * 💡 Selection is a range.
     * 🎯 Isolate every text span in the range. Links, mentions, and line
     *    breaks stay put. Empty text-span lists are a no-op, not an error.
     */
    build: ({ context, situation, input }): Operation[] | null => {
      if (situation.kind !== 'range-selection') {
        return null
      }

      const { range } = situation
      const spans = collectTextSpansInRange(context.state, range)
      if (spans.length <= 0) {
        return null
      }

      const ops: Operation[] = []

      let nextAnchor: TextCursor = range.anchor
      let nextFocus: TextCursor = range.focus

      for (const span of spans) {
        const block = getBlockWithInlineContent(context.state, span.blockId)
        const found = findNodeInBlockWithInlineContent(block, span.nodeId)
        if (!found || !isTextNode(found.node)) {
          continue
        }

        const isolated = isolateSpan(
          block,
          found.node,
          span.from,
          span.to,
          input.metadata,
        )
        ops.push(...isolated.ops)

        if (
          span.blockId === range.anchor.blockId &&
          span.nodeId === range.anchor.nodeId
        ) {
          nextAnchor = {
            blockId: span.blockId,
            nodeId: isolated.nodeId,
            offset: 0,
          }
        }

        if (
          span.blockId === range.focus.blockId &&
          span.nodeId === range.focus.nodeId
        ) {
          nextFocus = {
            blockId: span.blockId,
            nodeId: isolated.nodeId,
            offset: isolated.to,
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
    name: 'range/isolate/on-selection',
    when: ({ situation }): boolean => situation.kind === 'range-selection',
  },
]

/** Isolate operations builder. */
export class IsolateTextOpsBuilder extends OperationsBuilder<
  IsolateTextOpsSituation,
  IsolateTextOpsInput
> {
  constructor() {
    super({ name: 'isolate-ops-builder' })
  }

  /** Describes the {@link IsolateTextOpsSituation}. */
  describe(
    context: EditorContext,
    input: IsolateTextOpsInput,
  ): IsolateTextOpsSituation {
    if (isExplicitTargetInput(input)) {
      const block = getBlockWithInlineContent(context.state, input.blockId)
      const found = findNodeInBlockWithInlineContent(block, input.nodeId)
      if (!found || !isTextNode(found.node)) {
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
        'IsolateTextOpsBuilder/describe',
      )
    }

    return { kind: 'range-selection', range: normalized }
  }

  /** Builds ops to isolate a text run. */
  build(
    context: EditorContext,
    input: IsolateTextOpsInput,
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
        'IsolateTextOpsBuilder/build',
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
    }
  }
}
