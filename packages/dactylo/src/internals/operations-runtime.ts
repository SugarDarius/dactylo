import {
  createBulletListItemBlock,
  createCheckboxListItemBlock,
  createHeadingBlock,
  createNumberedListItemBlock,
  createParagraphBlock,
  createQuoteBlock,
  findNodeInBlockWithInlineContent,
  isBlockWithInlineContent,
  touchBlock,
} from './blocks'
import type { BlockId, BlockWithInlineContent } from './blocks'
import {
  deleteBlock,
  getBlock,
  getBlockNeighbors,
  getBlockWithInlineContent,
  putBlock,
  putBlocks,
} from './document'
import type { DocumentState } from './document'
import {
  updateBlockWithInlineContent,
  withDocumentState,
  withSelection,
} from './editor-context'
import type { EditorContext } from './editor-context'
import { DactyloError } from './errors'
import {
  getInlineNodeTextLength,
  isInlineNodeWithEditableText,
  isLineBreakNode,
  isMentionNode,
  joinInlineContentAtMergeSeam,
} from './inline-nodes'
import type {
  InlineNode,
  InlineNodeWithEditableText,
  NodeId,
} from './inline-nodes'
import type {
  DeleteBlockOp,
  DeleteTextOp,
  InsertBlockOp,
  InsertInlineNodeOp,
  InsertTextOp,
  MergeBlocksOp,
  MoveBlockOp,
  MutateBlockTypeOp,
  Operation,
  RemoveInlineNodeOp,
  SetMarksOp,
  SetSelectionOp,
  SplitBlockOp,
  SplitTextOp,
  UpdateBlockOp,
  UpdateInlineNodeOp,
} from './operations'
import { isPosKey } from './position'
import { sanitizeText } from './sanitize-text'
import type { TextCursor } from './selection'
import { assertNever } from './utils'

// --- Validate ─────────────────────────────────────────------------

/** Throws a validation {@link DactyloError} for a failed op check. */
export function validationError(message: string, op: Operation): never {
  throw DactyloError.from({
    code: 'VALIDATE_TRANSACTION_OPERATIONS',
    hint: 'OperationsRuntime/validateOp',
    message,
    payload: { operation: op },
  })
}

/** Returns a block with accepted inline-content or throws. */
export function requireBlockWithInlineContent(
  state: DocumentState,
  blockId: BlockId,
  op: Operation,
): BlockWithInlineContent {
  const block = getBlock(state, blockId)

  if (!isBlockWithInlineContent(block)) {
    validationError(`Block ${blockId} is not allowed to receive inline ops`, op)
  }

  return block
}

/** Finds an inline node with editable text inside a block or throws. */
export function requireInlineNodeWithEditableText(
  block: BlockWithInlineContent,
  nodeId: NodeId,
  op: Operation,
): { node: InlineNodeWithEditableText; index: number } {
  const found = findNodeInBlockWithInlineContent(block, nodeId)
  if (!found || !isInlineNodeWithEditableText(found.node)) {
    validationError(
      `Inline node with editable text ${nodeId} not found in block ${block.id}`,
      op,
    )
  }

  return { index: found.index, node: found.node }
}

/** Asserts an offset lies within a text node's bounds. */
export function assertOffsetInText(
  offset: number,
  textLength: number,
  op: Operation,
  label: string,
): void {
  if (offset < 0 || offset > textLength) {
    validationError(
      `${label}: Offset ${offset} out of bounds for text length ${textLength}`,
      op,
    )
  }
}

/** Asserts a mark range `[from, to]` lies within a text node's bounds. */
export function assertRangeInText(
  /** Range start (inclusive). */
  from: number,
  /** Range end (exclusive). */
  to: number,
  /** Target node text length. */
  textLength: number,
  op: Operation,
): void {
  if (from < 0 || to < from || to > textLength) {
    validationError(
      `Mark range [${from}, ${to}) out of bounds for text length ${textLength}`,
      op,
    )
  }
}

/** Validates a text cursor by checking its type and offset. */
export function validateTextCursor(
  state: DocumentState,
  cursor: TextCursor,
  op: Operation,
): void {
  const block = requireBlockWithInlineContent(state, cursor.blockId, op)
  const found = findNodeInBlockWithInlineContent(block, cursor.nodeId)

  if (!found) {
    validationError(`Node ${cursor.nodeId} no found in block ${block.id}`, op)
  }

  if (isInlineNodeWithEditableText(found.node)) {
    assertOffsetInText(
      cursor.offset,
      found.node.text.length,
      op,
      'Cursor offset',
    )
    return
  }

  if (isLineBreakNode(found.node)) {
    if (cursor.offset !== 0) {
      validationError(
        `Cursor offset ${cursor.offset} invalid for line_break`,
        op,
      )
    }
    return
  }

  if (isMentionNode(found.node)) {
    const length = getInlineNodeTextLength(found.node)
    if (cursor.offset !== 0 && cursor.offset !== length) {
      validationError(
        `Cursor offset ${cursor.offset} invalid for mention. Must be 0 or ${length}`,
        op,
      )
    }
    return
  }

  validationError(`Cursor node ${cursor.nodeId} must be text, link`, op)
}

/**
 * Validates an {@link InsertBlockOp} operation.
 * Order is given by position key at apply time.
 * `afterBlockId` may target a block not yet re-rendered during undo.
 */
export function validateInsertBlockOp(
  context: EditorContext,
  op: InsertBlockOp,
): void | never {
  const { state } = context
  if (state.blocks.has(op.block.id)) {
    validationError(`Block ${op.block.id} already exists in document`, op)
  }
}

/** Validates an {@link UpdateBlockOp} operation. */
export function validateUpdateBlockOp(
  context: EditorContext,
  op: UpdateBlockOp,
): void | never {
  if (op.patch.id !== op.snapshot.id) {
    validationError(
      `Patch block ID ${op.patch.id} does not match snapshot block ID ${op.snapshot.id}`,
      op,
    )
  }

  const source = getBlock(context.state, op.patch.id)

  if (
    op.patch.__type !== op.snapshot.__type ||
    op.patch.__type !== source.__type
  ) {
    validationError(
      `Cannot change block type from ${source.__type} to ${op.patch.__type} while updating`,
      op,
    )
  }

  if (
    op.patch.posKey !== op.snapshot.posKey ||
    op.patch.parentId !== op.snapshot.parentId ||
    op.patch.createdAt !== op.snapshot.createdAt
  ) {
    validationError(
      `Cannot change identity fields of block ${op.patch.id} while updating`,
      op,
    )
  }
}

/** Validates a {@link DeleteBlockOp} operation. */
export function validateDeleteBlockOp(
  context: EditorContext,
  op: DeleteBlockOp,
): void | never {
  if (op.snapshot.id !== op.blockId) {
    validationError(
      `Snapshot block ID ${op.snapshot.id} does not match deleted block ID ${op.blockId}`,
      op,
    )
  }

  if (op.snapshot.id !== op.blockId) {
    validationError(
      `Snapshot block ID ${op.snapshot.id} does not match deleted block ID ${op.blockId}`,
      op,
    )
  }

  if (context.state.blockOrderById.length === 1) {
    validationError(`Cannot delete last block in document`, op)
  }
}

/** Validates a {@link MoveBlockOp} operation. */
export function validateMoveBlockOp(
  context: EditorContext,
  op: MoveBlockOp,
): void | never {
  getBlock(context.state, op.blockId)

  if (op.afterBlockId === op.blockId) {
    validationError(`Cannot move block ${op.blockId} after itself`, op)
  }

  if (op.afterBlockId !== null && !context.state.blocks.has(op.afterBlockId)) {
    validationError(`Block ${op.afterBlockId} not found in document`, op)
  }

  if (!isPosKey(op.posKey)) {
    validationError(`Invalid posKey for move_block`, op)
  }
}

/** Validates a {@link SplitBlockOp} operation. */
export function validateSplitBlockOp(
  context: EditorContext,
  op: SplitBlockOp,
): void | never {
  const block = requireBlockWithInlineContent(context.state, op.blockId, op)
  const { node } = requireInlineNodeWithEditableText(block, op.atNodeId, op)

  assertOffsetInText(op.atOffset, node.text.length, op, 'Split block offset')

  if (context.state.blocks.has(op.newBlock.id)) {
    validationError(
      `New block ${op.newBlock.id} already exists in document`,
      op,
    )
  }
}

/**
 * Validates a {@link MergeBlocksOp} operation.
 * Both blocks exists where snapshot match the live source,
 * Join caret exist on the live target.
 */
export function validateMergeBlocksOp(
  context: EditorContext,
  op: MergeBlocksOp,
): void | never {
  if (op.sourceBlockId === op.targetBlockId) {
    validationError(`Source and target block IDs cannot be the same`, op)
  }

  const target = requireBlockWithInlineContent(
    context.state,
    op.targetBlockId,
    op,
  )

  const source = requireBlockWithInlineContent(
    context.state,
    op.sourceBlockId,
    op,
  )

  if (op.sourceSnapshot.id !== op.sourceBlockId) {
    validationError(`Snapshot id mismatch for ${op.sourceBlockId}`, op)
  }

  if (op.mergedTailSnapshot.length !== source.content.length) {
    validationError(
      `mergedTailSnapshot length does not match source block content`,
      op,
    )
  }

  for (let i = 0; i < source.content.length; i += 1) {
    if (op.mergedTailSnapshot[i]?.id !== source.content[i]?.id) {
      validationError(
        `mergedTailSnapshot does not match source block content`,
        op,
      )
    }
  }

  const splitNode = findNodeInBlockWithInlineContent(target, op.splitAtNodeId)
  if (!splitNode) {
    validationError(
      `Node ${op.splitAtNodeId} not found in target block ${op.targetBlockId}`,
      op,
    )
  }

  if (isInlineNodeWithEditableText(splitNode.node)) {
    assertOffsetInText(
      op.splitAtOffset,
      splitNode.node.text.length,
      op,
      'Merge split offset',
    )
  } else if (op.splitAtOffset !== 0) {
    validationError(
      `Merge split offset ${op.splitAtOffset} invalid for non-text node`,
      op,
    )
  }
}

/** Validates a {@link MutateBlockTypeOp} operation. */
export function validateMutateBlockTypeOp(
  context: EditorContext,
  op: MutateBlockTypeOp,
): void | never {
  requireBlockWithInlineContent(context.state, op.blockId, op)
  if (op.snapshot.id !== op.blockId) {
    validationError(
      `Snapshot block ID ${op.snapshot.id} does not match mutated block ID ${op.blockId}`,
      op,
    )
  }
}

/** Validates an {@link InsertTextOp} operation. */
export function validateInsertTextOp(
  context: EditorContext,
  op: InsertTextOp,
): void | never {
  if (op.text.length === 0) {
    validationError('Cannot insert an empty text', op)
  }
  const block = requireBlockWithInlineContent(context.state, op.blockId, op)
  const { node } = requireInlineNodeWithEditableText(block, op.nodeId, op)

  assertOffsetInText(op.offset, node.text.length, op, 'Insert text offset')
}

/** Validates a {@link DeleteTextOp} operation. */
export function validateDeleteTextOp(
  context: EditorContext,
  op: DeleteTextOp,
): void | never {
  const block = requireBlockWithInlineContent(context.state, op.blockId, op)
  const { node } = requireInlineNodeWithEditableText(block, op.nodeId, op)

  if (op.length < 0 || op.offset + op.length > node.text.length) {
    validationError('Remove range out of bounds', op)
  }
}

/** Validates a {@link InsertInlineNodeOp} operation. */
export function validateInsertInlineNodeOp(
  context: EditorContext,
  op: InsertInlineNodeOp,
): void | never {
  const block = requireBlockWithInlineContent(context.state, op.blockId, op)
  if (op.afterNodeId === null) {
    return
  }

  const found = findNodeInBlockWithInlineContent(block, op.afterNodeId)
  if (!found) {
    validationError(`Node ${op.afterNodeId} not found in block ${block.id}`, op)
  }
}

/** Validates a {@link RemoveInlineNodeOp} operation. */
export function validateRemoveInlineNodeOp(
  context: EditorContext,
  op: RemoveInlineNodeOp,
): void | never {
  const block = requireBlockWithInlineContent(context.state, op.blockId, op)

  const found = findNodeInBlockWithInlineContent(block, op.nodeId)
  if (!found) {
    validationError(`Node ${op.nodeId} not found in block ${block.id}`, op)
  }

  if (op.snapshot.id !== op.nodeId) {
    validationError(
      `Snapshot node ID ${op.snapshot.id} does not match removed node ID ${op.nodeId}`,
      op,
    )
  }
}

/** Validates a {@link SetMarksOp} operation. */
export function validateSetMarksOp(
  context: EditorContext,
  op: SetMarksOp,
): void | never {
  const block = requireBlockWithInlineContent(context.state, op.blockId, op)
  const { node } = requireInlineNodeWithEditableText(block, op.nodeId, op)

  assertRangeInText(op.from, op.to, node.text.length, op)
}

/** Whether `[from, to)` is a proper sub-range of a node's text. */
function isProperSubRange(textLen: number, from: number, to: number): boolean {
  return from !== to && !(from === 0 && to === textLen)
}

/** Validates a {@link SplitTextOp} operation. */
export function validateSplitTextOp(
  context: EditorContext,
  op: SplitTextOp,
): void | never {
  const block = requireBlockWithInlineContent(context.state, op.blockId, op)
  const { node } = requireInlineNodeWithEditableText(block, op.nodeId, op)

  assertRangeInText(op.from, op.to, node.text.length, op)

  if (!isProperSubRange(node.text.length, op.from, op.to)) {
    validationError('split_text requires a proper sub-range', op)
  }

  if (op.middle.__type !== node.__type) {
    validationError('middle must keep the original node kind', op)
  }

  if (op.middle.text !== node.text.slice(op.from, op.to)) {
    validationError('middle.text does not match sliced range', op)
  }

  if (op.from === 0 && op.middle.id !== op.nodeId) {
    validationError('from === 0 must keep the original node id on middle', op)
  }

  if (op.from > 0 && op.middle.id === op.nodeId) {
    validationError('interior split must mint a new middle id', op)
  }

  const afterText = node.text.slice(op.to)
  if (afterText.length === 0) {
    if (op.after !== null) {
      validationError('after must be null when to is the node end', op)
    }
    return
  }

  if (!op.after || op.after.text !== afterText) {
    validationError('after.text does not match suffix', op)
  }

  if (op.after.__type !== node.__type) {
    validationError('after must keep the original node kind', op)
  }
}

/** Validates a {@link UpdateInlineNodeOp} operation. */
export function validateUpdateInlineNodeMetadataOp(
  context: EditorContext,
  op: UpdateInlineNodeOp,
): void | never {
  if (op.patch.id !== op.snapshot.id) {
    validationError(
      `Patch inline node ID ${op.patch.id} does not match snapshot inline node ID ${op.snapshot.id}`,
      op,
    )
  }

  if (op.patch.__type !== op.snapshot.__type) {
    validationError(
      `Cannot change inline node type from ${op.snapshot.__type} to ${op.patch.__type} while updating`,
      op,
    )
  }

  if (op.patch.createdAt !== op.snapshot.createdAt) {
    validationError(
      `Cannot change inline node identity fields of ${op.patch.id} while updating`,
      op,
    )
  }

  if (
    isMentionNode(op.patch) &&
    isMentionNode(op.snapshot) &&
    op.patch.uid !== op.snapshot.uid
  ) {
    validationError(
      `Cannot change inline node identity fields of ${op.patch.id} while updating`,
      op,
    )
  }

  const block = requireBlockWithInlineContent(context.state, op.blockId, op)
  const found = findNodeInBlockWithInlineContent(block, op.patch.id)

  if (!found) {
    validationError(
      `Inline node ${op.patch.id} not found in block ${block.id}`,
      op,
    )
  }
}

/** Validates a {@link SetSelectionOp} operation. */
export function validateSetSelectionOp(
  context: EditorContext,
  op: SetSelectionOp,
): void | never {
  if (op.next !== null) {
    if (op.next.__type === 'cursor') {
      validateTextCursor(context.state, op.next.anchor, op)
    } else if (op.next.__type === 'range') {
      validateTextCursor(context.state, op.next.anchor, op)
      validateTextCursor(context.state, op.next.focus, op)
    }
  }
}

/**
 * Validates an operation against {@link EditorContext} and invariant rules.
 * Throws a {@link DactyloError} on failure.
 */
export function validateOp(context: EditorContext, op: Operation): void {
  const type = op.__type
  switch (type) {
    case 'insert_block': {
      validateInsertBlockOp(context, op)
      break
    }
    case 'update_block': {
      validateUpdateBlockOp(context, op)
      break
    }
    case 'delete_block': {
      validateDeleteBlockOp(context, op)
      break
    }
    case 'move_block': {
      validateMoveBlockOp(context, op)
      break
    }
    case 'split_block': {
      validateSplitBlockOp(context, op)
      break
    }
    case 'merge_blocks': {
      validateMergeBlocksOp(context, op)
      break
    }
    case 'mutate_block_type': {
      validateMutateBlockTypeOp(context, op)
      break
    }

    case 'insert_text': {
      validateInsertTextOp(context, op)
      break
    }
    case 'delete_text': {
      validateDeleteTextOp(context, op)
      break
    }
    case 'insert_inline_node': {
      validateInsertInlineNodeOp(context, op)
      break
    }
    case 'update_inline_node': {
      validateUpdateInlineNodeMetadataOp(context, op)
      break
    }
    case 'remove_inline_node': {
      validateRemoveInlineNodeOp(context, op)
      break
    }
    case 'set_marks': {
      validateSetMarksOp(context, op)
      break
    }
    case 'split_text': {
      validateSplitTextOp(context, op)
      break
    }

    case 'set_selection': {
      validateSetSelectionOp(context, op)
      break
    }
    default: {
      assertNever(type, { hint: 'OperationsRuntime/validateOp' })
    }
  }
}

// --- Apply ─────────────────────────────────────────---------------

/** Throws an apply {@link DactyloError} for a failed op check. */
export function applyError(message: string, op: Operation): never {
  throw DactyloError.from({
    code: 'APPLY_TRANSACTION_OPERATIONS',
    hint: 'OperationsRuntime/applyOp',
    message,
    payload: { operation: op },
  })
}

/** Applies an {@link InsertBlockOp} operation to {@link EditorContext}. */
export function applyInsertBlockOp(
  context: EditorContext,
  op: InsertBlockOp,
): EditorContext {
  const state = putBlock(context.state, op.block)
  return withDocumentState(context, state)
}

/** Applies an {@link UpdateBlockOp} operation to {@link EditorContext}. */
export function applyUpdateBlockOp(
  context: EditorContext,
  op: UpdateBlockOp,
): EditorContext {
  const state = putBlock(context.state, op.patch)
  return withDocumentState(context, state)
}

/** Applies a {@link DeleteBlockOp} operation to {@link EditorContext}. */
export function applyDeleteBlockOp(
  context: EditorContext,
  op: DeleteBlockOp,
): EditorContext {
  const state = deleteBlock(context.state, op.blockId)
  return withDocumentState(context, state)
}

/** Applies a {@link MoveBlockOp} operation to {@link EditorContext}. */
export function applyMoveBlockOp(
  context: EditorContext,
  op: MoveBlockOp,
): EditorContext {
  const block = getBlock(context.state, op.blockId)
  const next = touchBlock({ ...block, posKey: op.posKey })

  const state = putBlock(context.state, next)

  return withDocumentState(context, state)
}

/** Applies a {@link SplitBlockOp} operation to {@link EditorContext}. */
export function applySplitBlockOp(
  context: EditorContext,
  op: SplitBlockOp,
): EditorContext {
  const block = getBlockWithInlineContent(context.state, op.blockId)

  const found = findNodeInBlockWithInlineContent(block, op.atNodeId)
  if (!found) {
    applyError(`Node ${op.atNodeId} not found in block ${block.id}`, op)
  }

  const { node, index } = found
  const content = [...block.content]

  const type = node.__type
  switch (type) {
    case 'text':
    case 'link': {
      const headText = node.text.slice(0, op.atOffset)

      const headNodes: InlineNode[] = content.slice(0, index)
      if (headText.length > 0 || headNodes.length === 0) {
        headNodes.push({ ...node, text: headText, updatedAt: new Date() })
      }

      const updatedOriginal = touchBlock({
        ...block,
        content: headNodes,
      })

      const state = putBlocks(context.state, [updatedOriginal, op.newBlock])
      return withDocumentState(context, state)
    }
    case 'line_break':
    case 'mention': {
      return applyError(`Split tail is not allowed on ${type} node`, op)
    }
    default: {
      assertNever(type, {
        hint: 'OperationsRuntime/applySplitBlockOp',
      })
    }
  }
}

/**
 * Applies a {@link MergeBlocksOp} operation to {@link EditorContext}.
 * Appends source content onto the target, joining adjacent matching text
 * at the seam, then deletes the source block.
 */
export function applyMergeBlocksOp(
  context: EditorContext,
  op: MergeBlocksOp,
): EditorContext {
  const target = getBlockWithInlineContent(context.state, op.targetBlockId)
  const source = getBlockWithInlineContent(context.state, op.sourceBlockId)

  const mergedContent = joinInlineContentAtMergeSeam(
    target.content,
    source.content,
  )

  /**
   * Invariant UX:
   * When merging blocks, the metadata from the `source` block
   * are ignored in favor of the `target` block metadata:
   *[target_metadata] > [source_metadata]
   */
  const updatedTarget = touchBlock({
    ...target,
    content: mergedContent,
  })

  let state = putBlock(context.state, updatedTarget)
  state = deleteBlock(state, op.sourceBlockId)

  return withDocumentState(context, state)
}

/** Applies a {@link MutateBlockTypeOp} operation to {@link EditorContext}. */
export function applyMutateBlockTypeOp(
  context: EditorContext,
  op: MutateBlockTypeOp,
): EditorContext {
  const prev = getBlockWithInlineContent(context.state, op.blockId)

  const { kind } = op.spec
  switch (kind) {
    case 'to_heading': {
      const next = createHeadingBlock({
        content: [...prev.content],
        level: op.spec.level,
        metadata: op.spec.metadata,
        parentId: prev.parentId,
        posKey: prev.posKey,
      })

      return withDocumentState(
        context,
        putBlock(
          context.state,
          touchBlock({ ...next, createdAt: prev.createdAt, id: prev.id }),
        ),
      )
    }
    case 'to_paragraph': {
      const next = createParagraphBlock({
        content: [...prev.content],
        metadata: op.spec.metadata,
        parentId: prev.parentId,
        posKey: prev.posKey,
      })

      return withDocumentState(
        context,
        putBlock(
          context.state,
          touchBlock({ ...next, createdAt: prev.createdAt, id: prev.id }),
        ),
      )
    }
    case 'to_quote': {
      const next = createQuoteBlock({
        content: [...prev.content],
        metadata: op.spec.metadata,
        parentId: prev.parentId,
        posKey: prev.posKey,
      })

      return withDocumentState(
        context,
        putBlock(
          context.state,
          touchBlock({ ...next, createdAt: prev.createdAt, id: prev.id }),
        ),
      )
    }
    case 'to_bullet_list_item': {
      const next = createBulletListItemBlock({
        content: [...prev.content],
        metadata: op.spec.metadata,
        parentId: prev.parentId,
        posKey: prev.posKey,
      })

      return withDocumentState(
        context,
        putBlock(
          context.state,
          touchBlock({ ...next, createdAt: prev.createdAt, id: prev.id }),
        ),
      )
    }
    case 'to_numbered_list_item': {
      const next = createNumberedListItemBlock({
        content: [...prev.content],
        markerNumbering: op.spec.markerNumbering,
        metadata: op.spec.metadata,
        parentId: prev.parentId,
        posKey: prev.posKey,
        variant: op.spec.variant,
      })

      return withDocumentState(
        context,
        putBlock(
          context.state,
          touchBlock({ ...next, createdAt: prev.createdAt, id: prev.id }),
        ),
      )
    }
    case 'to_checkbox_list_item': {
      const next = createCheckboxListItemBlock({
        checked: op.spec.checked,
        content: [...prev.content],
        metadata: op.spec.metadata,
        parentId: prev.parentId,
        posKey: prev.posKey,
      })

      return withDocumentState(
        context,
        putBlock(
          context.state,
          touchBlock({ ...next, createdAt: prev.createdAt, id: prev.id }),
        ),
      )
    }
    default: {
      assertNever(kind, {
        hint: 'OperationsRuntime/applyMutateBlockTypeOp',
      })
    }
  }
}

/** Applies an {@link InsertTextOp} operation to {@link EditorContext}. */
export function applyInsertTextOp(
  context: EditorContext,
  op: InsertTextOp,
): EditorContext {
  const block = getBlockWithInlineContent(context.state, op.blockId)
  const content = [...block.content]

  const found = findNodeInBlockWithInlineContent(block, op.nodeId)
  if (!found) {
    applyError(`Node ${op.nodeId} not found in block ${block.id}`, op)
  }

  const { node, index } = found
  if (!isInlineNodeWithEditableText(node)) {
    applyError('`insert_text` target must be a text node', op)
  }

  const before = node.text.slice(0, op.offset)
  const after = node.text.slice(op.offset)

  const sanitized = sanitizeText(op.text)
  const text = before + sanitized + after

  content[index] = {
    ...node,
    text,
    updatedAt: new Date(),
  }

  return updateBlockWithInlineContent(context, op.blockId, content)
}

/** Applies a {@link DeleteTextOp} operation to {@link EditorContext}. */
export function applyDeleteTextOp(
  context: EditorContext,
  op: DeleteTextOp,
): EditorContext {
  const block = getBlockWithInlineContent(context.state, op.blockId)
  const content = [...block.content]

  const found = findNodeInBlockWithInlineContent(block, op.nodeId)
  if (!found) {
    applyError(`Node ${op.nodeId} not found in block ${block.id}`, op)
  }

  const { node, index } = found

  if (!isInlineNodeWithEditableText(node)) {
    applyError(
      '`delete_text` target must be an inline node with editable text',
      op,
    )
  }

  const before = node.text.slice(0, op.offset)
  const after = node.text.slice(op.offset + op.length)

  const text = before + after

  content[index] = {
    ...node,
    text,
    updatedAt: new Date(),
  }

  return updateBlockWithInlineContent(context, op.blockId, content)
}

/** Applies a {@link InsertInlineNodeOp} operation to {@link EditorContext}. */
export function applyInsertInlineNodeOp(
  context: EditorContext,
  op: InsertInlineNodeOp,
): EditorContext {
  const block = getBlockWithInlineContent(context.state, op.blockId)
  let index = 0

  if (op.afterNodeId !== null) {
    const found = findNodeInBlockWithInlineContent(block, op.afterNodeId)
    if (!found) {
      applyError(`Node ${op.afterNodeId} not found in block ${block.id}`, op)
    }

    index = found.index + 1
  }

  const content = [...block.content]
  content.splice(index, 0, op.node)

  return updateBlockWithInlineContent(context, op.blockId, content)
}

/** Applies a {@link RemoveInlineNodeOp} operation to {@link EditorContext}. */
export function applyRemoveInlineNodeOp(
  context: EditorContext,
  op: RemoveInlineNodeOp,
): EditorContext {
  const block = getBlockWithInlineContent(context.state, op.blockId)

  const found = findNodeInBlockWithInlineContent(block, op.nodeId)
  if (!found) {
    applyError(`Node ${op.nodeId} not found in block ${op.blockId}`, op)
  }

  const { index } = found

  const content = [...block.content]
  content.splice(index, 1)

  return updateBlockWithInlineContent(context, op.blockId, content)
}

/** Applies a {@link SetMarksOp} operation to {@link EditorContext}. */
export function applySetMarksOp(
  context: EditorContext,
  op: SetMarksOp,
): EditorContext {
  const block = getBlockWithInlineContent(context.state, op.blockId)
  const content = [...block.content]

  const found = findNodeInBlockWithInlineContent(block, op.nodeId)
  if (!found) {
    applyError(`Node ${op.nodeId} not found in block ${block.id}`, op)
  }

  const { node, index } = found
  /** We don't apply op on non-editable text nodes. */
  if (!isInlineNodeWithEditableText(node)) {
    return context
  }

  /**
   * Partial-range marks are split in {@link MarksOpsBuilder} via structural ops.
   * Engine only applies whole-node mark updates (range equals full node text).
   */
  if (op.from !== 0 || op.to !== node.text.length) {
    applyError(
      'Partial `set_marks` must be preceded by structural split ops from MarksOpsBuilder',
      op,
    )
  }

  content[index] = {
    ...node,
    marks: op.nextMarks,
    updatedAt: new Date(),
  }

  return updateBlockWithInlineContent(context, op.blockId, content)
}

/** Applies a {@link SplitTextOp} operation to {@link EditorContext}. */
export function applySplitTextOp(
  context: EditorContext,
  op: SplitTextOp,
): EditorContext {
  const block = getBlockWithInlineContent(context.state, op.blockId)
  const found = findNodeInBlockWithInlineContent(block, op.nodeId)
  if (!found) {
    applyError(`Node ${op.nodeId} not found in block ${block.id}`, op)
  }

  const { node, index } = found
  if (!isInlineNodeWithEditableText(node)) {
    applyError(
      '`split_text` target must be an inline node with editable text',
      op,
    )
  }

  const content = [...block.content]

  if (op.from === 0) {
    content[index] = {
      ...node,
      metadata: op.middle.metadata,
      text: op.middle.text,
      discussions: op.middle.discussions,
      updatedAt: new Date(),
    }

    if (op.after) {
      content.splice(index + 1, 0, op.after)
    }
  } else {
    content[index] = {
      ...node,
      text: node.text.slice(0, op.from),
      updatedAt: new Date(),
    }

    content.splice(
      index + 1,
      0,
      ...(op.after ? [op.middle, op.after] : [op.middle]),
    )
  }

  return updateBlockWithInlineContent(context, op.blockId, content)
}

/** Applies a {@link UpdateInlineNodeOp} operation to {@link EditorContext}. */
export function applyUpdateInlineNodeOp(
  context: EditorContext,
  op: UpdateInlineNodeOp,
): EditorContext {
  const block = getBlockWithInlineContent(context.state, op.blockId)
  const found = findNodeInBlockWithInlineContent(block, op.patch.id)

  if (!found) {
    applyError(`Inline node ${op.patch.id} not found in block ${block.id}`, op)
  }

  const content = [...block.content]
  content[found.index] = {
    ...op.patch,
    updatedAt: new Date(),
  }

  return updateBlockWithInlineContent(context, op.blockId, content)
}

/**
 * Applies an operation to the {@link EditorContext} document state.
 * Throws a {@link DactyloError} on failure.
 */
export function applyOp(context: EditorContext, op: Operation): EditorContext {
  const type = op.__type
  switch (type) {
    case 'insert_block': {
      return applyInsertBlockOp(context, op)
    }
    case 'update_block': {
      return applyUpdateBlockOp(context, op)
    }
    case 'delete_block': {
      return applyDeleteBlockOp(context, op)
    }
    case 'move_block': {
      return applyMoveBlockOp(context, op)
    }
    case 'split_block': {
      return applySplitBlockOp(context, op)
    }
    case 'merge_blocks': {
      return applyMergeBlocksOp(context, op)
    }
    case 'mutate_block_type': {
      return applyMutateBlockTypeOp(context, op)
    }
    case 'insert_text': {
      return applyInsertTextOp(context, op)
    }
    case 'delete_text': {
      return applyDeleteTextOp(context, op)
    }
    case 'insert_inline_node': {
      return applyInsertInlineNodeOp(context, op)
    }
    case 'update_inline_node': {
      return applyUpdateInlineNodeOp(context, op)
    }
    case 'remove_inline_node': {
      return applyRemoveInlineNodeOp(context, op)
    }
    case 'set_marks': {
      return applySetMarksOp(context, op)
    }
    case 'split_text': {
      return applySplitTextOp(context, op)
    }
    case 'set_selection': {
      return withSelection(context, op.next)
    }
    default: {
      assertNever(type, { hint: 'OperationsRuntime/validateOp' })
    }
  }
}

// --- Invert -───────────────────────────────────────---------------

/** Throws a validation {@link DactyloError} for a failed op inversion. */
export function invertError(message: string, op: Operation): never {
  throw DactyloError.from({
    code: 'INVERT_TRANSACTION_OPERATIONS',
    hint: 'OperationsRuntime/invertOp',
    message,
    payload: { op },
  })
}

export function invertOp(context: EditorContext, op: Operation): Operation {
  const type = op.__type
  switch (type) {
    case 'insert_block': {
      return {
        __type: 'delete_block',
        afterBlockId: op.afterBlockId,
        blockId: op.block.id,
        snapshot: op.block,
      }
    }
    case 'update_block': {
      return {
        __type: 'update_block',
        patch: op.snapshot,
        snapshot: op.patch,
      }
    }
    case 'delete_block': {
      return {
        __type: 'insert_block',
        afterBlockId: op.afterBlockId,
        block: op.snapshot,
      }
    }
    case 'move_block': {
      const block = getBlock(context.state, op.blockId)
      const { prev } = getBlockNeighbors(context.state, op.blockId)

      return {
        __type: 'move_block',
        afterBlockId: prev,
        blockId: op.blockId,
        posKey: block.posKey,
      }
    }
    case 'split_block': {
      return {
        __type: 'merge_blocks',
        mergedTailSnapshot: [...op.tailSnapshot],
        sourceBlockId: op.newBlock.id,
        sourceSnapshot: op.newBlock,
        splitAtNodeId: op.atNodeId,
        splitAtOffset: op.atOffset,
        targetBlockId: op.blockId,
      }
    }
    case 'merge_blocks': {
      return {
        __type: 'split_block',
        atNodeId: op.splitAtNodeId,
        atOffset: op.splitAtOffset,
        blockId: op.targetBlockId,
        newBlock: op.sourceSnapshot,
        tailSnapshot: [...op.mergedTailSnapshot],
      }
    }
    case 'mutate_block_type': {
      const snapshotType = op.snapshot.__type
      switch (snapshotType) {
        case 'heading': {
          return {
            __type: 'mutate_block_type',
            blockId: op.blockId,
            snapshot: op.snapshot,
            spec: {
              kind: 'to_heading',
              level: op.snapshot.level,
              metadata: op.snapshot.metadata,
            },
          }
        }
        case 'bullet_list_item': {
          return {
            __type: 'mutate_block_type',
            blockId: op.blockId,
            snapshot: op.snapshot,
            spec: {
              kind: 'to_bullet_list_item',
              metadata: op.snapshot.metadata,
            },
          }
        }
        case 'numbered_list_item': {
          return {
            __type: 'mutate_block_type',
            blockId: op.blockId,
            snapshot: op.snapshot,
            spec: {
              kind: 'to_numbered_list_item',
              markerNumbering: op.snapshot.markerNumbering,
              metadata: op.snapshot.metadata,
              variant: op.snapshot.variant,
            },
          }
        }
        case 'checkbox_list_item': {
          return {
            __type: 'mutate_block_type',
            blockId: op.blockId,
            snapshot: op.snapshot,
            spec: {
              checked: op.snapshot.checked,
              kind: 'to_checkbox_list_item',
              metadata: op.snapshot.metadata,
            },
          }
        }
        case 'paragraph': {
          return {
            __type: 'mutate_block_type',
            blockId: op.blockId,
            snapshot: op.snapshot,
            spec: {
              kind: 'to_paragraph',
              metadata: op.snapshot.metadata,
            },
          }
        }
        case 'quote': {
          return {
            __type: 'mutate_block_type',
            blockId: op.blockId,
            snapshot: op.snapshot,
            spec: { kind: 'to_quote', metadata: op.snapshot.metadata },
          }
        }
        default: {
          return assertNever(snapshotType, {
            hint: 'OperationsRuntime/invertOp/mutate_block_type',
          })
        }
      }
    }
    case 'insert_text': {
      return {
        __type: 'delete_text',
        blockId: op.blockId,
        length: op.text.length,
        nodeId: op.nodeId,
        offset: op.offset,
        snapshot: {
          text: op.text,
        },
      }
    }
    case 'delete_text': {
      return {
        __type: 'insert_text',
        blockId: op.blockId,
        nodeId: op.nodeId,
        offset: op.offset,
        text: op.snapshot.text,
      }
    }
    case 'insert_inline_node': {
      return {
        __type: 'remove_inline_node',
        blockId: op.blockId,
        nodeId: op.node.id,
        snapshot: op.node,
      }
    }
    case 'update_inline_node': {
      return {
        __type: 'update_inline_node',
        blockId: op.blockId,
        patch: op.snapshot,
        snapshot: op.patch,
      }
    }
    case 'remove_inline_node': {
      const block = getBlockWithInlineContent(context.state, op.blockId)
      const found = findNodeInBlockWithInlineContent(block, op.nodeId)
      if (!found) {
        invertError(`Node ${op.nodeId} not found in block ${op.blockId}`, op)
      }

      const { index } = found
      const prevNode = block.content[index - 1]

      return {
        __type: 'insert_inline_node',
        afterNodeId: prevNode ? prevNode.id : null,
        blockId: op.blockId,
        node: op.snapshot,
      }
    }
    case 'set_marks': {
      return {
        __type: 'set_marks',
        blockId: op.blockId,
        from: op.from,
        nextMarks: op.prevMarks,
        nodeId: op.nodeId,
        prevMarks: op.nextMarks,
        to: op.to,
      }
    }
    case 'split_text': {
      const pre = getBlockWithInlineContent(context.state, op.blockId)
      const post = applySplitTextOp(context, op)

      return {
        __type: 'update_block',
        patch: pre,
        snapshot: getBlockWithInlineContent(post.state, op.blockId),
      }
    }
    case 'set_selection': {
      return {
        __type: 'set_selection',
        next: op.prev,
        prev: op.next,
      }
    }
    default: {
      assertNever(type, { hint: 'OperationsRuntime/invertOp' })
    }
  }
}

/**
 * Shared operations runtime for:
 *  - Validating ops: ensuring ops are respecting invariant rules
 *  - Applying ops: updating document state and selection
 *  - Inverting ops: defining inverse ops for undo.
 */
export interface OperationsRuntime {
  /**
   * Validates an operation against {@link EditorContext} and invariant rules.
   * Throws a {@link DactyloError} on failure.
   */
  readonly validateOp: (context: EditorContext, op: Operation) => void

  /**
   * Applies an operation to the {@link EditorContext} document state.
   * Throws a {@link DactyloError} on failure.
   */
  readonly applyOp: (context: EditorContext, op: Operation) => EditorContext

  /** Inverts an operation to produce the inverse operation. */
  readonly invertOp: (context: EditorContext, op: Operation) => Operation
}

/** Makes a {@link OperationsRuntime} to use in an {@link OperationsEngine}. */
export function makeOperationsRuntime(): OperationsRuntime {
  return {
    applyOp,
    invertOp,
    validateOp,
  }
}
