import {
  findNodeInBlockWithInlineContent,
  isBlockWithInlineContent,
} from './blocks'
import type { BlockId, BlockWithInlineContent } from './blocks'
import { warn } from './console'
import { compareTextCursors, getBlockOrNull, normalizeRange } from './document'
import type { EditorContext } from './editor-context'
import {
  createFromInlineWithEditableText,
  createLineBreakNode,
  createLinkNode,
  createMentionNode,
  createTextNode,
  isCaretAtom,
  isEmptyEditableRunway,
  isInlineNodeWithEditableText,
  isMentionNode,
} from './inline-nodes'
import type {
  InlineNode,
  InlineNodeWithEditableText,
  MentionNode,
  NodeId,
} from './inline-nodes'
import { createBaseMarks } from './marks'
import type { Operation } from './operations'
import {
  buildDeleteRangeCrossBlockIntent,
  buildDeleteRangeWithinBlockIntent,
  buildDeleteTextRunIntent,
  OperationsBuilder,
  rangeCollapsedError,
  resolvesRemainingInlineNodesAfterInBlockRange,
  withTrailingSelectionOp,
} from './operations-builder'
import type {
  BuilderDeleteTextIntent,
  BuilderOpsIntent,
  InsertInlineNodeSpec,
  OperationRule,
  OperationsBuilderInitialMetadata,
} from './operations-builder'
import {
  createCursor,
  getRangeSelectionTopology,
  isCursorSelection,
  isSelectionActive,
} from './selection'
import type {
  CursorSelection,
  RangeSelection,
  Selection,
  TextCursor,
} from './selection'
import type { Relax } from './types'
import { assertNever } from './utils'

/** Situation when the block, node, offset, or selection cannot host an insert. */
export interface InsertInlineNodeOpsMissingTargetSituation {
  readonly kind: 'missing-target'
}

/** Situation when the caller named an editable-text offset. */
export interface InsertInlineNodeOpsExplicitTargetSituation {
  readonly kind: 'explicit-target'

  readonly at: TextCursor
  readonly block: BlockWithInlineContent
  readonly index: number
  readonly node: InlineNodeWithEditableText
}

/** Situation with a cursor selection. */
export interface InsertInlineNodeOpsCursorSelectionSituation {
  readonly kind: 'cursor-selection'

  readonly at: TextCursor
  readonly block: BlockWithInlineContent
  readonly index: number
  readonly node: InlineNodeWithEditableText
}

/** Situation with a range selection. */
export interface InsertInlineNodeOpsRangeSelectionSituation {
  readonly kind: 'range-selection'

  readonly range: RangeSelection
  readonly topology:
    | {
        readonly kind: 'same-node'
        readonly block: BlockWithInlineContent
        readonly node: InlineNodeWithEditableText
        readonly index: number
      }
    | {
        readonly kind: 'same-block'
        readonly block: BlockWithInlineContent
      }
    | {
        readonly kind: 'cross-block'
        readonly startBlock: BlockWithInlineContent
        readonly endBlock: BlockWithInlineContent
      }
}

/** Situation of an insert-inline-node operation. */
export type InsertInlineNodeOpsSituation =
  | InsertInlineNodeOpsMissingTargetSituation
  | InsertInlineNodeOpsExplicitTargetSituation
  | InsertInlineNodeOpsCursorSelectionSituation
  | InsertInlineNodeOpsRangeSelectionSituation

/** Input given to an insert-inline-node operation. */
export type InsertInlineNodeOpsInput = Relax<
  | {
      readonly spec: InsertInlineNodeSpec
      readonly blockId: BlockId
      readonly nodeId: NodeId
      readonly offset: number
    }
  | {
      readonly spec: InsertInlineNodeSpec
      readonly at?: Selection | null
    }
>

/** Resources for an insert-inline-node operation. */
export interface InsertInlineNodeOpsResources {
  readonly initialMetadata: OperationsBuilderInitialMetadata
  readonly inserted: InlineNode
}

/** Result of building insert-inline-node ops. */
export interface InsertInlineNodeOpsResult {
  readonly intent: BuilderOpsIntent
  readonly nodeId: NodeId
  readonly mentionGroups: { blockId: BlockId; mentions: MentionNode[] }[]
}

/** Insert-inline-node operation rule. */
export type InsertInlineNodeOpsRule = OperationRule<
  InsertInlineNodeOpsSituation,
  InsertInlineNodeOpsInput,
  InsertInlineNodeOpsResources
>

/** Options for constructing an insert-inline-node operations builder. */
export interface InsertInlineNodeOpsBuilderOptions {
  readonly initialMetadata: OperationsBuilderInitialMetadata
}

/** Whether the input names one editable-text offset and should ignore the live selection. */
export function isExplicitInsertInlineNodeTarget(
  input: InsertInlineNodeOpsInput,
): input is {
  spec: InsertInlineNodeSpec
  blockId: BlockId
  nodeId: NodeId
  offset: number
} {
  return (
    input.blockId !== undefined &&
    input.nodeId !== undefined &&
    input.offset !== undefined
  )
}

/** Builds an {@link InlineNode} from an insert spec. */
export function createInlineNodeFromInsertSpec(
  spec: InsertInlineNodeSpec,
  initialMetadata: OperationsBuilderInitialMetadata,
): InlineNode {
  const { type } = spec

  switch (type) {
    case 'text': {
      return createTextNode({
        marks: { ...createBaseMarks(), ...spec.marks },
        metadata: spec.metadata ?? initialMetadata.text,
        text: spec.text ?? '',
      })
    }
    case 'link': {
      return createLinkNode({
        marks: { ...createBaseMarks(), ...spec.marks },
        metadata: spec.metadata ?? initialMetadata.link,
        text: spec.text,
        url: spec.url,
      })
    }
    case 'mention': {
      return createMentionNode({
        entity: spec.entity,
        metadata: spec.metadata ?? initialMetadata.mentions,
      })
    }
    case 'line_break': {
      return createLineBreakNode({
        metadata: spec.metadata ?? initialMetadata.lineBreak,
      })
    }
    default: {
      assertNever(type, {
        hint: 'InsertInlineNodeOpsBuilder/createInlineNodeFromInsertSpec',
      })
    }
  }
}

/** Whether the block is a single empty editable placeholder. */
export function isSoleEmptyPlaceholder(block: BlockWithInlineContent): boolean {
  const [only] = block.content
  return (
    block.content.length === 1 &&
    only !== undefined &&
    isEmptyEditableRunway(only)
  )
}

/** Caret offset at the end of an inserted text or link node. */
export function insertedEditableOffset(node: InlineNode): number {
  return isInlineNodeWithEditableText(node) ? node.text.length : 0
}

/** Host after a range delete, including collapse when the delete intent already did it. */
export function resolveHostAfterDelete(
  sourceBlock: BlockWithInlineContent,
  deleteIntent: BuilderDeleteTextIntent,
  remaining: readonly InlineNode[],
): {
  at: TextCursor
  block: BlockWithInlineContent
  index: number
  node: InlineNodeWithEditableText
} | null {
  if (deleteIntent.caretBlock) {
    const found = findNodeInBlockWithInlineContent(
      deleteIntent.caretBlock,
      deleteIntent.caret.nodeId,
    )
    if (!found || !isInlineNodeWithEditableText(found.node)) {
      return null
    }

    return {
      at: deleteIntent.caret,
      block: deleteIntent.caretBlock,
      index: found.index,
      node: found.node,
    }
  }

  const placeholderOp = deleteIntent.ops.find(
    (op) =>
      op.__type === 'insert_inline_node' &&
      op.node.id === deleteIntent.caret.nodeId,
  )
  if (
    placeholderOp?.__type === 'insert_inline_node' &&
    isInlineNodeWithEditableText(placeholderOp.node)
  ) {
    const postBlock: BlockWithInlineContent = {
      ...sourceBlock,
      content: [placeholderOp.node],
    }
    return {
      at: deleteIntent.caret,
      block: postBlock,
      index: 0,
      node: placeholderOp.node,
    }
  }

  const postBlock: BlockWithInlineContent = {
    ...sourceBlock,
    content: [...remaining],
  }
  const found = findNodeInBlockWithInlineContent(
    postBlock,
    deleteIntent.caret.nodeId,
  )
  if (!found || !isInlineNodeWithEditableText(found.node)) {
    return null
  }

  return {
    at: deleteIntent.caret,
    block: postBlock,
    index: found.index,
    node: found.node,
  }
}

/** Inserts `inserted` at a caret inside an editable-text node, repairing caret-atom runways. */
export function buildInsertAtCaretOps(opts: {
  block: BlockWithInlineContent
  node: InlineNodeWithEditableText
  index: number
  at: TextCursor
  inserted: InlineNode
  initialMetadata: OperationsBuilderInitialMetadata
}): { ops: Operation[]; next: CursorSelection } {
  const { block, node, index, at, inserted, initialMetadata } = opts
  const atom = isCaretAtom(inserted)

  if (isSoleEmptyPlaceholder(block)) {
    if (atom) {
      return {
        next: createCursor({
          blockId: block.id,
          nodeId: node.id,
          offset: 0,
        }),
        ops: [
          {
            __type: 'insert_inline_node',
            afterNodeId: null,
            blockId: block.id,
            node: inserted,
          },
        ],
      }
    }

    return {
      next: createCursor({
        blockId: block.id,
        nodeId: inserted.id,
        offset: insertedEditableOffset(inserted),
      }),
      ops: [
        {
          __type: 'remove_inline_node',
          blockId: block.id,
          nodeId: node.id,
          snapshot: node,
        },
        {
          __type: 'insert_inline_node',
          afterNodeId: null,
          blockId: block.id,
          node: inserted,
        },
      ],
    }
  }

  const prev = block.content[index - 1]
  const next = block.content[index + 1]

  if (at.offset === 0) {
    const ops: Operation[] = [
      {
        __type: 'insert_inline_node',
        afterNodeId: prev?.id ?? null,
        blockId: block.id,
        node: inserted,
      },
    ]

    if (atom) {
      return {
        next: createCursor({
          blockId: block.id,
          nodeId: node.id,
          offset: 0,
        }),
        ops,
      }
    }

    return {
      next: createCursor({
        blockId: block.id,
        nodeId: inserted.id,
        offset: insertedEditableOffset(inserted),
      }),
      ops,
    }
  }

  if (at.offset === node.text.length) {
    const ops: Operation[] = [
      {
        __type: 'insert_inline_node',
        afterNodeId: node.id,
        blockId: block.id,
        node: inserted,
      },
    ]

    if (atom) {
      if (next && isInlineNodeWithEditableText(next)) {
        return {
          next: createCursor({
            blockId: block.id,
            nodeId: next.id,
            offset: 0,
          }),
          ops,
        }
      }

      const runway = createTextNode({
        metadata: initialMetadata.text,
        text: '',
      })
      ops.push({
        __type: 'insert_inline_node',
        afterNodeId: inserted.id,
        blockId: block.id,
        node: runway,
      })

      return {
        next: createCursor({
          blockId: block.id,
          nodeId: runway.id,
          offset: 0,
        }),
        ops,
      }
    }

    return {
      next: createCursor({
        blockId: block.id,
        nodeId: inserted.id,
        offset: insertedEditableOffset(inserted),
      }),
      ops,
    }
  }

  const tailText = node.text.slice(at.offset)
  const ops: Operation[] = []

  if (tailText.length > 0) {
    ops.push({
      __type: 'delete_text',
      blockId: block.id,
      length: tailText.length,
      nodeId: node.id,
      offset: at.offset,
      snapshot: { text: tailText },
    })
  }

  ops.push({
    __type: 'insert_inline_node',
    afterNodeId: node.id,
    blockId: block.id,
    node: inserted,
  })

  if (atom) {
    const suffix =
      tailText.length > 0
        ? createFromInlineWithEditableText(node, { text: tailText })
        : createTextNode({
            metadata: initialMetadata.text,
            text: '',
          })
    ops.push({
      __type: 'insert_inline_node',
      afterNodeId: inserted.id,
      blockId: block.id,
      node: suffix,
    })

    return {
      next: createCursor({
        blockId: block.id,
        nodeId: suffix.id,
        offset: 0,
      }),
      ops,
    }
  }

  if (tailText.length > 0) {
    ops.push({
      __type: 'insert_inline_node',
      afterNodeId: inserted.id,
      blockId: block.id,
      node: createFromInlineWithEditableText(node, { text: tailText }),
    })
  }

  return {
    next: createCursor({
      blockId: block.id,
      nodeId: inserted.id,
      offset: insertedEditableOffset(inserted),
    }),
    ops,
  }
}

/** Wraps insert-at-caret ops with a trailing selection. */
function buildCaretInsertOps(
  block: BlockWithInlineContent,
  node: InlineNodeWithEditableText,
  index: number,
  at: TextCursor,
  resources: InsertInlineNodeOpsResources,
  prev: Selection | null,
): Operation[] {
  const { ops, next } = buildInsertAtCaretOps({
    at,
    block,
    index,
    initialMetadata: resources.initialMetadata,
    inserted: resources.inserted,
    node,
  })

  return withTrailingSelectionOp(ops, next, prev)
}

/** Appends insert-at-caret ops after a range delete. */
function buildDeleteThenInsertOps(
  deleteIntent: BuilderDeleteTextIntent,
  host: {
    at: TextCursor
    block: BlockWithInlineContent
    index: number
    node: InlineNodeWithEditableText
  },
  resources: InsertInlineNodeOpsResources,
  prev: Selection | null,
): Operation[] {
  const { ops, next } = buildInsertAtCaretOps({
    at: host.at,
    block: host.block,
    index: host.index,
    initialMetadata: resources.initialMetadata,
    inserted: resources.inserted,
    node: host.node,
  })

  return withTrailingSelectionOp([...deleteIntent.ops, ...ops], next, prev)
}

/** Rules for an explicit editable-text offset. */
export const explicitTargetRules: InsertInlineNodeOpsRule[] = [
  {
    /**
     * 💡 Caller named an editable-text offset.
     * 🎯 Insert the spec node at that offset, keeping a text runway after a
     *    mention or line break.
     */
    build: ({ context, situation, resources }): Operation[] | null => {
      if (situation.kind !== 'explicit-target') {
        return null
      }

      const { at, block, index, node } = situation
      return buildCaretInsertOps(
        block,
        node,
        index,
        at,
        resources,
        context.selection,
      )
    },
    name: 'explicit/insert/on-offset',
    when: ({ situation }): boolean => situation.kind === 'explicit-target',
  },
]

/** Rules for cursor selection. */
export const cursorRules: InsertInlineNodeOpsRule[] = [
  {
    /**
     * 💡 Selection is a caret in editable text.
     * 🎯 Insert the spec node at the caret, keeping a text runway after a
     *    mention or line break.
     */
    build: ({ context, situation, resources }): Operation[] | null => {
      if (situation.kind !== 'cursor-selection') {
        return null
      }

      const { at, block, index, node } = situation
      return buildCaretInsertOps(
        block,
        node,
        index,
        at,
        resources,
        context.selection,
      )
    },
    name: 'cursor/insert/at-caret',
    when: ({ situation }): boolean => situation.kind === 'cursor-selection',
  },
]

/** Rules for range selection. */
export const rangeRules: InsertInlineNodeOpsRule[] = [
  {
    /**
     * 💡 Range lies inside one text or link node.
     * 🎯 Delete the run, then insert at the resulting caret.
     */
    build: ({ situation, resources }): Operation[] | null => {
      if (
        situation.kind !== 'range-selection' ||
        situation.topology.kind !== 'same-node'
      ) {
        return null
      }

      const { range, topology } = situation
      const { block, node } = topology
      const deleteIntent = buildDeleteTextRunIntent(
        block.id,
        node,
        range.anchor.offset,
        range.focus.offset,
      )
      const remaining = resolvesRemainingInlineNodesAfterInBlockRange(
        block,
        range.anchor,
        range.focus,
        false,
      )
      const host = resolveHostAfterDelete(block, deleteIntent, remaining)
      if (!host) {
        return null
      }

      return buildDeleteThenInsertOps(deleteIntent, host, resources, range)
    },
    name: 'range/same-node/delete-then-insert',
    when: ({ situation }): boolean =>
      situation.kind === 'range-selection' &&
      situation.topology.kind === 'same-node',
  },
  {
    /**
     * 💡 Range spans multiple nodes in one block.
     * 🎯 Delete the range, then insert at the resulting caret.
     */
    build: ({ situation, resources }): Operation[] | null => {
      if (
        situation.kind !== 'range-selection' ||
        situation.topology.kind !== 'same-block'
      ) {
        return null
      }

      const { range, topology } = situation
      const { block } = topology
      const deleteIntent = buildDeleteRangeWithinBlockIntent(
        block,
        range.anchor,
        range.focus,
        {
          joinSurvivors: false,
          textMetadata: resources.initialMetadata.text,
        },
      )
      const remaining = resolvesRemainingInlineNodesAfterInBlockRange(
        block,
        range.anchor,
        range.focus,
        false,
      )
      const host = resolveHostAfterDelete(block, deleteIntent, remaining)
      if (!host) {
        return null
      }

      return buildDeleteThenInsertOps(deleteIntent, host, resources, range)
    },
    name: 'range/same-block/delete-then-insert',
    when: ({ situation }): boolean =>
      situation.kind === 'range-selection' &&
      situation.topology.kind === 'same-block',
  },
  {
    /**
     * 💡 Range spans multiple blocks.
     * 🎯 Delete across blocks, then insert at the merge caret.
     */
    build: ({ context, situation, resources }): Operation[] | null => {
      if (
        situation.kind !== 'range-selection' ||
        situation.topology.kind !== 'cross-block'
      ) {
        return null
      }

      const { range, topology } = situation
      const { startBlock, endBlock } = topology
      const deleteIntent = buildDeleteRangeCrossBlockIntent(
        context,
        range,
        startBlock,
        endBlock,
        resources.initialMetadata.text,
      )
      const host = resolveHostAfterDelete(
        startBlock,
        deleteIntent,
        deleteIntent.caretBlock?.content ?? startBlock.content,
      )
      if (!host) {
        return null
      }

      return buildDeleteThenInsertOps(deleteIntent, host, resources, range)
    },
    name: 'range/cross-block/delete-then-insert',
    when: ({ situation }): boolean =>
      situation.kind === 'range-selection' &&
      situation.topology.kind === 'cross-block',
  },
]

/** Insert-inline-node operations builder. */
export class InsertInlineNodeOpsBuilder extends OperationsBuilder<
  InsertInlineNodeOpsSituation,
  InsertInlineNodeOpsInput,
  InsertInlineNodeOpsResources
> {
  readonly #initialMetadata: OperationsBuilderInitialMetadata

  constructor(options: InsertInlineNodeOpsBuilderOptions) {
    super({ name: 'insert-inline-node-ops-builder' })
    this.#initialMetadata = options.initialMetadata
  }

  /** Describes the {@link InsertInlineNodeOpsSituation}. */
  describe(
    context: EditorContext,
    input: InsertInlineNodeOpsInput,
  ): InsertInlineNodeOpsSituation {
    if (isExplicitInsertInlineNodeTarget(input)) {
      const block = getBlockOrNull(context.state, input.blockId)
      if (!block || !isBlockWithInlineContent(block)) {
        return { kind: 'missing-target' }
      }

      const found = findNodeInBlockWithInlineContent(block, input.nodeId)
      if (
        !found ||
        !isInlineNodeWithEditableText(found.node) ||
        input.offset < 0 ||
        input.offset > found.node.text.length
      ) {
        return { kind: 'missing-target' }
      }

      return {
        at: {
          blockId: block.id,
          nodeId: found.node.id,
          offset: input.offset,
        },
        block,
        index: found.index,
        kind: 'explicit-target',
        node: found.node,
      }
    }

    const selection = input.at === undefined ? context.selection : input.at
    if (!isSelectionActive(selection)) {
      return { kind: 'missing-target' }
    }

    if (isCursorSelection(selection)) {
      const block = getBlockOrNull(context.state, selection.anchor.blockId)
      if (!block || !isBlockWithInlineContent(block)) {
        return { kind: 'missing-target' }
      }

      const found = findNodeInBlockWithInlineContent(
        block,
        selection.anchor.nodeId,
      )
      if (!found || !isInlineNodeWithEditableText(found.node)) {
        return { kind: 'missing-target' }
      }

      return {
        at: selection.anchor,
        block,
        index: found.index,
        kind: 'cursor-selection',
        node: found.node,
      }
    }

    const normalized = normalizeRange(context.state, selection)
    const { anchor, focus } = normalized

    if (compareTextCursors(context.state, anchor, focus) >= 0) {
      rangeCollapsedError(
        'Range selection is collapsed; expected anchor to precede focus.',
        'InsertInlineNodeOpsBuilder/describe',
      )
    }

    const topology = getRangeSelectionTopology(normalized)
    if (topology === 'same-node') {
      const block = getBlockOrNull(context.state, normalized.anchor.blockId)
      if (!block || !isBlockWithInlineContent(block)) {
        return { kind: 'missing-target' }
      }

      const found = findNodeInBlockWithInlineContent(
        block,
        normalized.anchor.nodeId,
      )
      if (!found || !isInlineNodeWithEditableText(found.node)) {
        return { kind: 'missing-target' }
      }

      return {
        kind: 'range-selection',
        range: normalized,
        topology: {
          block,
          index: found.index,
          kind: 'same-node',
          node: found.node,
        },
      }
    }

    if (topology === 'same-block') {
      const block = getBlockOrNull(context.state, normalized.anchor.blockId)
      if (!block || !isBlockWithInlineContent(block)) {
        return { kind: 'missing-target' }
      }

      return {
        kind: 'range-selection',
        range: normalized,
        topology: { block, kind: 'same-block' },
      }
    }

    const startBlock = getBlockOrNull(context.state, anchor.blockId)
    const endBlock = getBlockOrNull(context.state, focus.blockId)
    if (
      !startBlock ||
      !endBlock ||
      !isBlockWithInlineContent(startBlock) ||
      !isBlockWithInlineContent(endBlock)
    ) {
      return { kind: 'missing-target' }
    }

    return {
      kind: 'range-selection',
      range: normalized,
      topology: { endBlock, kind: 'cross-block', startBlock },
    }
  }

  /** Builds ops to insert an inline node. */
  build(
    context: EditorContext,
    input: InsertInlineNodeOpsInput,
  ): BuilderOpsIntent | null {
    return this.buildInsert(context, input)?.intent ?? null
  }

  /** Builds ops to insert an inline node, with the created node id and mentions. */
  buildInsert(
    context: EditorContext,
    input: InsertInlineNodeOpsInput,
  ): InsertInlineNodeOpsResult | null {
    const situation = this.describe(context, input)

    if (situation.kind === 'missing-target') {
      return null
    }

    const inserted = createInlineNodeFromInsertSpec(
      input.spec,
      this.#initialMetadata,
    )
    const resources: InsertInlineNodeOpsResources = {
      initialMetadata: this.#initialMetadata,
      inserted,
    }

    const isExplicitKind = situation.kind === 'explicit-target'
    const isCursorKind = situation.kind === 'cursor-selection'
    const rules = isExplicitKind
      ? explicitTargetRules
      : isCursorKind
        ? cursorRules
        : rangeRules

    const match = this.iterRules({
      context,
      input,
      resources,
      rules,
      situation,
    }).next()
    if (match.done) {
      warn(
        'No rule applied for the given situation and input.',
        'InsertInlineNodeOpsBuilder/build',
      )
      return null
    }

    const ops = match.value({
      context,
      input,
      resources,
      situation,
    })

    if (ops === null) {
      return null
    }

    const label = isExplicitKind
      ? 'on-explicit'
      : isCursorKind
        ? 'on-caret'
        : 'on-range'

    const blockId =
      situation.kind === 'range-selection'
        ? situation.topology.kind === 'cross-block'
          ? situation.topology.startBlock.id
          : situation.topology.block.id
        : situation.block.id

    return {
      intent: { label, ops },
      mentionGroups: isMentionNode(inserted)
        ? [{ blockId, mentions: [inserted] }]
        : [],
      nodeId: inserted.id,
    }
  }
}
