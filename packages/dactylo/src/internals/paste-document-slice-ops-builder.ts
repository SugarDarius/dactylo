import {
  findNodeInBlockWithInlineContent,
  isBlockWithInlineContent,
  touchBlock,
} from './blocks'
import type {
  BlockId,
  BlockWithInlineContent,
  UnpositionedBlock,
} from './blocks'
import {
  getBlock,
  getBlockNeighbors,
  getBlockWithInlineContent,
} from './document'
import type { DocumentState } from './document'
import type { DocumentSlice } from './document-slice'
import type { EditorContext } from './editor-context'
import { createBlockAfterHardBreak } from './hard-break-ops-builder'
import {
  getInlineNodeTextLength,
  isEmptyEditableRunway,
  isInlineContentEmpty,
  isInlineNodeWithEditableText,
  isMentionNode,
  joinInlineContentAtMergeSeam,
} from './inline-nodes'
import type {
  InlineNode,
  InlineNodeWithEditableText,
  MentionNode,
} from './inline-nodes'
import type { Operation } from './operations'
import {
  buildError,
  computeSplitTailSnapshot,
  resolvesRemainingInlineNodesAfterForwardTripOps,
} from './operations-builder'
import type { OperationsBuilderInitialMetadata } from './operations-builder'
import { makePosition } from './position'
import type { PosKey } from './position'
import {
  cursorAtBlockEnd,
  cursorAtBlockStart,
  isCursorSelection,
} from './selection'
import type { CursorSelection, TextCursor } from './selection'

/** Collapsed caret where a {@link DocumentSlice} is pasted. */
export interface PasteDocumentSliceCaret {
  /** The cursor at which the slice is pasted. */
  readonly at: TextCursor

  /** Block with inline content owning the caret. */
  readonly block: BlockWithInlineContent

  /** Inline node with editable text owning the caret. */
  readonly node: InlineNodeWithEditableText

  /** Index of the inline node with editable text in the block. */
  readonly index: number
}

/** A {@link MentionNode} pasted from a {@link DocumentSlice}, with the block it landed in. */
export interface PastedMention {
  /** Block owning the pasted mention. */
  readonly blockId: BlockId

  /** The pasted mention. */
  readonly mention: MentionNode
}

/** Document operations pasting a {@link DocumentSlice}, without the trailing selection. */
export interface PasteDocumentSliceOps {
  /** Document operations to apply. */
  readonly ops: Operation[]

  /** Caret after the pasted content. */
  readonly next: CursorSelection

  /** Mentions created by the paste. */
  readonly mentions: PastedMention[]
}

/** Resolves the {@link PasteDocumentSliceCaret} from a collapsed cursor selection. */
export function resolvePasteDocumentSliceCaret(
  context: EditorContext,
): PasteDocumentSliceCaret {
  const { selection, state } = context
  if (!isCursorSelection(selection)) {
    buildError(
      'Pasting a document slice expects a collapsed cursor selection',
      'PasteDocumentSliceOpsBuilder/resolvePasteDocumentSliceCaret',
    )
  }

  const { anchor } = selection
  const block = getBlockWithInlineContent(state, anchor.blockId)
  const found = findNodeInBlockWithInlineContent(block, anchor.nodeId)
  if (!found || !isInlineNodeWithEditableText(found.node)) {
    buildError(
      `Node ${anchor.nodeId} is not an inline node with editable text in block ${block.id}`,
      'PasteDocumentSliceOpsBuilder/resolvePasteDocumentSliceCaret',
    )
  }

  return { at: anchor, block, index: found.index, node: found.node }
}

/**
 * Joins two inline runs at a paste seam.
 * Empty editable runways at the seam are dropped and compatible text is coalesced.
 * Always keeps one node to host the caret.
 *
 * Returns the joined content and the caret at the seam.
 */
function joinAtSeam(
  left: readonly InlineNode[],
  right: readonly InlineNode[],
): { content: InlineNode[]; caret: Omit<TextCursor, 'blockId'> } {
  const head = left.slice(
    0,
    left.findLastIndex((node) => !isEmptyEditableRunway(node)) + 1,
  )
  const keepFrom = right.findIndex((node) => !isEmptyEditableRunway(node))
  const tail = keepFrom === -1 ? [] : right.slice(keepFrom)

  const last = head.at(-1)
  if (last) {
    return {
      caret: { nodeId: last.id, offset: getInlineNodeTextLength(last) },
      content: joinInlineContentAtMergeSeam(head, tail),
    }
  }

  const [host] = tail.length > 0 ? tail : [...left, ...right]
  if (!host) {
    buildError(
      'No inline node to host the caret at the paste seam',
      'PasteDocumentSliceOpsBuilder/joinAtSeam',
    )
  }

  return {
    caret: { nodeId: host.id, offset: 0 },
    content: tail.length > 0 ? tail : [host],
  }
}

/** Collects the mentions of `placed` blocks that come from the pasted blocks. */
function collectPastedMentions(
  pasted: readonly UnpositionedBlock[],
  placed: readonly UnpositionedBlock[],
): PastedMention[] {
  const pastedIds = new Set(
    pasted
      .filter(isBlockWithInlineContent)
      .flatMap((block) => block.content.filter(isMentionNode))
      .map((mention) => mention.id),
  )

  return placed
    .filter(isBlockWithInlineContent)
    .flatMap((block) =>
      block.content
        .filter(
          (node): node is MentionNode =>
            isMentionNode(node) && pastedIds.has(node.id),
        )
        .map((mention) => ({ blockId: block.id, mention })),
    )
}

/**
 * Builds the operations placing `placed` blocks where `source` stands.
 *
 * `source` is updated when its identity is kept in `placed`, otherwise deleted
 * after the insertions so the document is never empty.
 * Other blocks are inserted around it with fractional positions.
 */
function buildPlaceBlocksOps(
  state: DocumentState,
  source: BlockWithInlineContent,
  placed: readonly UnpositionedBlock[],
): Operation[] {
  const { prev, next } = getBlockNeighbors(state, source.id)
  const prevPosKey = prev ? getBlock(state, prev).posKey : undefined
  const nextPosKey = next ? getBlock(state, next).posKey : undefined

  const sourceIndex = placed.findIndex((block) => block.id === source.id)
  const kept = sourceIndex !== -1

  let lo: PosKey | undefined = kept ? prevPosKey : source.posKey
  let afterBlockId: BlockId | null = kept ? prev : source.id

  const ops: Operation[] = []
  for (const [index, block] of placed.entries()) {
    if (block.id === source.id) {
      ops.push({
        __type: 'update_block',
        patch: { ...block, posKey: source.posKey },
        snapshot: source,
      })
      lo = source.posKey
    } else {
      const posKey = makePosition(
        lo,
        index < sourceIndex ? source.posKey : nextPosKey,
      )
      ops.push({
        __type: 'insert_block',
        afterBlockId,
        block: { ...block, posKey },
      })
      lo = posKey
    }

    afterBlockId = block.id
  }

  if (!kept) {
    ops.push({
      __type: 'delete_block',
      afterBlockId: prev,
      blockId: source.id,
      snapshot: source,
    })
  }

  return ops
}

/**
 * Builds operations to paste a {@link DocumentSlice} at a collapsed caret.
 *
 * The caret block is split in a head (before the caret) and a tail (after the caret):
 * ```md
 * open start   → first pasted block inline content merges into the head
 * closed start → first pasted block is placed after the head
 * open end     → the tail merges into the last pasted block
 * closed end   → the tail stays in a block of the caret block type
 * ```
 *
 * The caret block identity is kept by the head (or the tail when the head is empty),
 * so a closed slice pasted into an empty block replaces it.
 * A single open block is an inline paste: its content is inserted at the caret.
 */
export function buildPasteDocumentSliceOpsAtCaret(
  state: DocumentState,
  slice: DocumentSlice,
  caret: PasteDocumentSliceCaret,
  initialMetadata: OperationsBuilderInitialMetadata,
): PasteDocumentSliceOps {
  const { at, block, node, index } = caret
  const pasted = slice.blocks
  const first = pasted.at(0)
  const last = pasted.at(-1)

  if (!first || !last) {
    buildError(
      'Cannot paste an empty document slice',
      'PasteDocumentSliceOpsBuilder/buildPasteDocumentSliceOpsAtCaret',
    )
  }

  const head = resolvesRemainingInlineNodesAfterForwardTripOps(block, at)
  const tail = computeSplitTailSnapshot(block, { index, node }, at.offset)

  const mergesStart = slice.openStart && isBlockWithInlineContent(first)
  const mergesEnd =
    pasted.length > 1 && slice.openEnd && isBlockWithInlineContent(last)

  /** The caret block identity holds the first piece of its own content, others get a new block. */
  const placed: UnpositionedBlock[] = []
  const holder = (content: InlineNode[]): UnpositionedBlock =>
    placed.some((placedBlock) => placedBlock.id === block.id)
      ? createBlockAfterHardBreak(block, content, block.posKey, initialMetadata)
      : touchBlock({ ...block, content })

  if (pasted.length === 1 && mergesStart) {
    const joined = joinAtSeam(joinAtSeam(head, first.content).content, tail)
    placed.push(holder(joined.content))

    return {
      mentions: collectPastedMentions(pasted, placed),
      next: {
        __type: 'cursor',
        anchor: { blockId: block.id, ...joined.caret },
      },
      ops: buildPlaceBlocksOps(state, block, placed),
    }
  }

  if (mergesStart) {
    placed.push(holder(joinAtSeam(head, first.content).content))
  } else {
    if (!isInlineContentEmpty(head)) {
      placed.push(holder(joinAtSeam(head, []).content))
    }
    placed.push(first)
  }

  placed.push(...pasted.slice(1, -1))

  let next: CursorSelection | null = null
  if (mergesEnd) {
    const joined = joinAtSeam(last.content, tail)
    placed.push({ ...last, content: joined.content })
    next = { __type: 'cursor', anchor: { blockId: last.id, ...joined.caret } }
  } else {
    if (pasted.length > 1) {
      placed.push(last)
    }

    /** The tail keeps its own block, which also hosts the caret when only dividers were pasted. */
    const lastIndex = placed.length - 1
    if (!isInlineContentEmpty(tail) || !placed.some(isBlockWithInlineContent)) {
      placed.push(holder(joinAtSeam([], tail).content))
    }

    const before = placed
      .slice(0, lastIndex + 1)
      .findLast(isBlockWithInlineContent)
    const after = placed.slice(lastIndex + 1).find(isBlockWithInlineContent)
    next = before
      ? cursorAtBlockEnd(before.id, before)
      : after
        ? cursorAtBlockStart(after.id, after)
        : null
  }

  if (next === null) {
    buildError(
      'No block with inline content to host the caret after paste',
      'PasteDocumentSliceOpsBuilder/buildPasteDocumentSliceOpsAtCaret',
    )
  }

  return {
    mentions: collectPastedMentions(pasted, placed),
    next,
    ops: buildPlaceBlocksOps(state, block, placed),
  }
}
