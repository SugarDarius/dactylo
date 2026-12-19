/**
 * Catalog of all blocks supported by Dactylo.
 *
 * Blocks are the fundamental units of the document.
 * They can own an inline content tree (not a flat string with offsets).
 * In that case, text is stored in text nodes: structural inline elements (soft line breaks, inline code spans, ...)
 * that are typed inline nodes.
 *
 * @todo supports parents/nested blocks
 */

import type { BBM, CBM, DBM, HBM, NBM, PBM, QBM } from './augmentation'
import { DactyloError } from './errors'
import { cloneInlineNode } from './inline-nodes'
import type { InlineNode, NodeId } from './inline-nodes'
import { after, comparePositions } from './position'
import type { PosKey } from './position'
import { generateRandomId } from './random-id'
import type { Brand, DistributiveOmit, Metadata } from './types'
import { assertNever } from './utils'

/**
 * Brand type for block unique IDs.
 *
 * @example
 * ```txt
 * bl_1234567890
 * ```
 */
export type BlockId = Brand<`bl_${string}`, 'BlockId'>

/** Base interface to implement by all existing blocks in Dactylo. */
export interface IBlock<M extends Metadata = Metadata> {
  /** Unique identifier for the block. */
  readonly id: BlockId

  /** Position key of the block. */
  readonly posKey: PosKey

  /**
   * Parent block identifier with nested blocks
   * like list or quotes.
   *
   * `null` for root blocks.
   */
  readonly parentId: BlockId | null

  /** When the block was created.  */
  readonly createdAt: Date

  /** When the block was last updated. */
  readonly updatedAt: Date | null

  /**
   * Custom metadata defined by developers.
   * Useful to store data inside a block to use outside Dactylo itself.
   */
  readonly metadata: M
}

/** Blocks that can own inline content. */
export interface ContentableBlock<
  M extends Metadata = Metadata,
> extends IBlock<M> {
  /**
   * Inline content tree.
   *
   * By design, this array is kept lightweight as an inline sequence
   * to give better mutation performances while staying memory-conscious.
   */
  readonly content: readonly InlineNode[]
}

/** Block representing a heading with markdown level (1-6). */
export interface HeadingBlock extends ContentableBlock<HBM> {
  readonly __type: 'heading'

  /** Level of the heading. */
  readonly level: 1 | 2 | 3 | 4 | 5 | 6
}

/** Block representing a paragraph → default block type. */
export interface ParagraphBlock extends ContentableBlock<PBM> {
  readonly __type: 'paragraph'
}

/** Block representing a quote. */
export interface QuoteBlock extends ContentableBlock<QBM> {
  readonly __type: 'quote'
}

/** Block representing a bullet list item. */
export interface BulletListItemBlock extends ContentableBlock<BBM> {
  readonly __type: 'bullet_list_item'
}

/** Blocks representing a numbered list item. */
export interface NumberedListItemBlock extends ContentableBlock<NBM> {
  readonly __type: 'numbered_list_item'

  /**
   * Variant to use in order to display item marker.
   * @example
   * ```tsx
   * → default:
   *  1.
   *  2.
   * → alpha:
   *  a.
   *  b.
   * → roman:
   *  i.
   *  ii.
   * ```
   */
  readonly variant: 'default' | 'alpha' | 'roman'

  /** Marker numbering for this item (`1.`, `a.`, `ii.`). */
  readonly markerNumbering: string
}

/** Block representing a checkbox list item. */
export interface CheckboxListItemBlock extends ContentableBlock<CBM> {
  readonly __type: 'checkbox_list_item'

  /** Whether the item is checked. */
  readonly checked: boolean
}

/** Block representing a divider. */
export interface DividerBlock extends IBlock<DBM> {
  readonly __type: 'divider'
}

/** Discriminated union of blocks supported by {@link Dactylo}, */
export type Block =
  | HeadingBlock
  | ParagraphBlock
  | QuoteBlock
  | BulletListItemBlock
  | NumberedListItemBlock
  | CheckboxListItemBlock
  | DividerBlock

/** Allowed blocks to own inline content */
export type BlockWithInlineContent =
  | HeadingBlock
  | ParagraphBlock
  | QuoteBlock
  | BulletListItemBlock
  | NumberedListItemBlock
  | CheckboxListItemBlock

/** {@link Block} not placed in a document yet: its `posKey` is assigned when it's inserted. */
export type UnpositionedBlock = DistributiveOmit<Block, 'posKey'>

/** Emptiness of a block with inline content. */
export type BlockWithInlineContentEmptiness =
  /** The block owning inline content is empty. */
  | 'empty'
  /** The block owning inline content is not empty. */
  | 'not-empty'
  /**
   * The block was supposed to have inline content but it does not
   * e.g do not exists or is not allowed to have inline content.
   */
  | 'never'

/** Discriminated union of block types.. */
export type BlockType = Block['__type']

/** Returns the label as string of a block type. */
export function getBlockTypeLabel(block: Block): string {
  const type = block.__type
  switch (type) {
    case 'heading': {
      return `Heading ${block.level}`
    }
    case 'paragraph': {
      return 'Paragraph'
    }
    case 'quote': {
      return 'Quote'
    }
    case 'bullet_list_item': {
      return 'Bullet List Item'
    }
    case 'numbered_list_item': {
      return 'Numbered List Item'
    }
    case 'checkbox_list_item': {
      return 'Checkbox List Item'
    }
    case 'divider': {
      return 'Divider'
    }
    default: {
      assertNever(type, { hint: 'Blocks/getBlockTypeLabel' })
    }
  }
}

/** Generates a 24 characters long unique block ID. */
export function generateBlockId(): BlockId {
  return `bl_${generateRandomId(21)}` as BlockId
}

/** Creates a {@link ParagraphBlock}. */
export function createParagraphBlock(opts: {
  content: InlineNode[]
  metadata?: PBM
  posKey: PosKey
  parentId?: BlockId | null
  createdAt?: Date
  updatedAt?: Date | null
}): ParagraphBlock {
  return {
    __type: 'paragraph',
    content: opts.content,
    createdAt: opts.createdAt ?? new Date(),
    id: generateBlockId(),
    metadata: (opts.metadata ?? {}) as PBM,
    parentId: opts.parentId ?? null,
    posKey: opts.posKey,
    updatedAt: opts.updatedAt ?? null,
  }
}

/** Whether the block is a {@link ParagraphBlock}. */
export function isParagraphBlock(
  block: Block | UnpositionedBlock,
): block is ParagraphBlock {
  return block.__type === 'paragraph'
}

/**
 * Creates a {@link ParagraphBlock} after a given existing block.
 * Computes `posKey` of the new block based on the `afterBlock` position.
 */
export function createParagraphBlockAfter(
  afterBlock: Block,
  content: InlineNode[],
  metadata?: PBM,
): ParagraphBlock {
  const posKey = after(afterBlock.posKey)
  return createParagraphBlock({
    content,
    metadata,
    parentId: afterBlock.parentId,
    posKey,
  })
}

/** Creates a {@link QuoteBlock}. */
export function createQuoteBlock(opts: {
  content: InlineNode[]
  metadata?: QBM
  posKey: PosKey
  parentId?: BlockId | null
  createdAt?: Date
  updatedAt?: Date | null
}): QuoteBlock {
  return {
    __type: 'quote',
    content: opts.content,
    createdAt: opts.createdAt ?? new Date(),
    id: generateBlockId(),
    metadata: (opts.metadata ?? {}) as QBM,
    parentId: opts.parentId ?? null,
    posKey: opts.posKey,
    updatedAt: opts.updatedAt ?? null,
  }
}

/** Whether the block is a {@link QuoteBlock}. */
export function isQuoteBlock(
  block: Block | UnpositionedBlock,
): block is QuoteBlock {
  return block.__type === 'quote'
}

/** Creates an {@link HeadingBlock}. */
export function createHeadingBlock(opts: {
  level: 1 | 2 | 3 | 4 | 5 | 6
  content: InlineNode[]
  metadata?: HBM
  posKey: PosKey
  parentId?: BlockId | null
  createdAt?: Date
  updatedAt?: Date | null
}): HeadingBlock {
  return {
    __type: 'heading',
    content: opts.content,
    createdAt: opts.createdAt ?? new Date(),
    id: generateBlockId(),
    level: opts.level,
    metadata: (opts.metadata ?? {}) as HBM,
    parentId: opts.parentId ?? null,
    posKey: opts.posKey,
    updatedAt: opts.updatedAt ?? null,
  }
}

/** Whether the block is a {@link HeadingBlock}. */
export function isHeadingBlock(
  block: Block | UnpositionedBlock,
): block is HeadingBlock {
  return block.__type === 'heading'
}

/** Creates a {@link BulletListItemBlock}. */
export function createBulletListItemBlock(opts: {
  content: InlineNode[]
  metadata?: BBM
  posKey: PosKey
  parentId?: BlockId | null
  createdAt?: Date
  updatedAt?: Date | null
}): BulletListItemBlock {
  return {
    __type: 'bullet_list_item',
    content: opts.content,
    createdAt: opts.createdAt ?? new Date(),
    id: generateBlockId(),
    metadata: (opts.metadata ?? {}) as BBM,
    parentId: opts.parentId ?? null,
    posKey: opts.posKey,
    updatedAt: opts.updatedAt ?? null,
  }
}

/** Whether the block is a {@link BulletListItemBlock}. */
export function isBulletListItemBlock(
  block: Block | UnpositionedBlock,
): block is BulletListItemBlock {
  return block.__type === 'bullet_list_item'
}

/** Creates a {@link NumberedListItemBlock}. */
export function createNumberedListItemBlock(opts: {
  content: InlineNode[]
  metadata?: NBM
  posKey: PosKey
  parentId?: BlockId | null
  variant?: 'default' | 'alpha' | 'roman'
  markerNumbering?: string
  createdAt?: Date
  updatedAt?: Date | null
}): NumberedListItemBlock {
  const variant = opts.variant ?? 'default'
  const markerNumbering =
    opts.markerNumbering ??
    (variant === 'alpha' ? 'a.' : variant === 'roman' ? 'i.' : '1.')

  return {
    __type: 'numbered_list_item',
    content: opts.content,
    createdAt: opts.createdAt ?? new Date(),
    id: generateBlockId(),
    markerNumbering,
    metadata: (opts.metadata ?? {}) as NBM,
    parentId: opts.parentId ?? null,
    posKey: opts.posKey,
    updatedAt: opts.updatedAt ?? null,
    variant,
  }
}

/** Whether the blocks is a {@link NumberedListItemBlock}. */
export function isNumberedListItemBlock(
  block: Block | UnpositionedBlock,
): block is NumberedListItemBlock {
  return block.__type === 'numbered_list_item'
}

/** Creates a {@link CheckboxListItemBlock}. */
export function createCheckboxListItemBlock(opts: {
  content: InlineNode[]
  metadata?: CBM
  posKey: PosKey
  parentId?: BlockId | null
  checked?: boolean
  createdAt?: Date
  updatedAt?: Date | null
}): CheckboxListItemBlock {
  return {
    __type: 'checkbox_list_item',
    checked: opts.checked ?? false,
    content: opts.content,
    createdAt: opts.createdAt ?? new Date(),
    id: generateBlockId(),
    metadata: (opts.metadata ?? {}) as CBM,
    parentId: opts.parentId ?? null,
    posKey: opts.posKey,
    updatedAt: opts.updatedAt ?? null,
  }
}

/** Whether the block is a {@link CheckboxListItemBlock}. */
export function isCheckboxListItemBlock(
  block: Block | UnpositionedBlock,
): block is CheckboxListItemBlock {
  return block.__type === 'checkbox_list_item'
}

/** Creates a {@link DividerBlock}. */
export function createDividerBlock(opts: {
  metadata?: DBM
  posKey: PosKey
  parentId?: BlockId | null
  createdAt?: Date
  updatedAt?: Date | null
}): DividerBlock {
  return {
    __type: 'divider',
    createdAt: opts.createdAt ?? new Date(),
    id: generateBlockId(),
    metadata: (opts.metadata ?? {}) as DBM,
    parentId: opts.parentId ?? null,
    posKey: opts.posKey,
    updatedAt: opts.updatedAt ?? null,
  }
}

/** Whether the block is a {@link DividerBlock}. */
export function isDividerBlock(block: Block): block is DividerBlock {
  return block.__type === 'divider'
}

/** Whether the block is allowed to have inline content. */
export function isBlockWithInlineContent(
  block: Block | UnpositionedBlock,
): block is BlockWithInlineContent {
  return (
    isHeadingBlock(block) ||
    isParagraphBlock(block) ||
    isQuoteBlock(block) ||
    isBulletListItemBlock(block) ||
    isNumberedListItemBlock(block) ||
    isCheckboxListItemBlock(block)
  )
}

/** Returns a shallow copy of a block with a fresh `updatedAt` timestamp. */
export function touchBlock(block: Block): Block {
  return { ...block, updatedAt: new Date() }
}

/** Clones the inline content of an allowed block. */
export function cloneBlockInlineContent(
  content: readonly InlineNode[],
): InlineNode[] {
  const cloned: InlineNode[] = []
  for (const node of content) {
    cloned.push(cloneInlineNode(node))
  }
  return cloned
}

/**
 * Clones a block by:
 *  - Copying properties
 *  - Creating a new identity
 *  - Assigning a new defined `posKey`
 */
export function cloneBlock(source: Block, posKey: PosKey): Block {
  const type = source.__type
  switch (type) {
    case 'paragraph': {
      return createParagraphBlock({
        content: cloneBlockInlineContent(source.content),
        metadata: source.metadata,
        parentId: source.parentId,
        posKey,
      })
    }
    case 'quote': {
      return createQuoteBlock({
        content: cloneBlockInlineContent(source.content),
        metadata: source.metadata,
        parentId: source.parentId,
        posKey,
      })
    }
    case 'heading': {
      return createHeadingBlock({
        content: cloneBlockInlineContent(source.content),
        level: source.level,
        metadata: source.metadata,
        parentId: source.parentId,
        posKey,
      })
    }
    case 'bullet_list_item': {
      return createBulletListItemBlock({
        content: cloneBlockInlineContent(source.content),
        metadata: source.metadata,
        parentId: source.parentId,
        posKey,
      })
    }
    case 'numbered_list_item': {
      return createNumberedListItemBlock({
        content: cloneBlockInlineContent(source.content),
        markerNumbering: source.markerNumbering,
        metadata: source.metadata,
        parentId: source.parentId,
        posKey,
        variant: source.variant,
      })
    }
    case 'checkbox_list_item': {
      return createCheckboxListItemBlock({
        checked: source.checked,
        content: cloneBlockInlineContent(source.content),
        metadata: source.metadata,
        parentId: source.parentId,
        posKey,
      })
    }
    case 'divider': {
      return createDividerBlock({
        metadata: source.metadata,
        parentId: source.parentId,
        posKey,
      })
    }
    default: {
      assertNever(type, { hint: 'Blocks/cloneBlock' })
    }
  }
}

/** Rebuilds block order from a blocks map (after posKey changes). */
export function sortBlockOrder(blocks: ReadonlyMap<BlockId, Block>): BlockId[] {
  return [...blocks.values()]
    .toSorted((a, b) => comparePositions(a.posKey, b.posKey))
    .map((b) => b.id)
}

/** Finds a node inside a block's content array. */
export function findNodeInBlockWithInlineContent(
  block: BlockWithInlineContent,
  nodeId: NodeId,
): { node: InlineNode; index: number } | null {
  const index = block.content.findIndex((n) => n.id === nodeId)
  if (index === -1) {
    return null
  }

  const node = block.content[index]
  if (!node) {
    return null
  }

  return { index, node }
}

/** Finds the first inline node in a block. */
export function findFirstInlineNodeInBlock(
  block: BlockWithInlineContent,
): InlineNode {
  const [first] = block.content
  if (!first) {
    throw DactyloError.from({
      code: 'BLOCK_HAS_NO_CONTENT',
      hint: 'Blocks/findFirstInlineNodeInBlock',
      message: 'No first inline node found in block',
      payload: { block },
    })
  }

  return first
}

/** Finds the last inline node in a block. */
export function findLastInlineNodeInBlock(
  block: BlockWithInlineContent,
): InlineNode {
  const last = block.content[block.content.length - 1]
  if (!last) {
    throw DactyloError.from({
      code: 'UNKNOWN_NODE_IN_BLOCK',
      hint: 'Blocks/findLastInlineNodeInBlock',
      message: 'No last inline node found in block',
      payload: { block },
    })
  }

  return last
}
