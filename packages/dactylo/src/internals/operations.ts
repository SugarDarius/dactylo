/**
 * Catalog of all operations supported by Dactylo.
 *
 * Operations are the public mutation vocabulary for Dactylo.
 * Each features (user typing, pasting, Enter key, markdown shortcuts, Ai Edits, undo/redo, ...)
 * decomposes into this finite set of operations.
 *
 * Properties each operation must have:
 *
 * | Property     | Requirement                                          |
 * |--------------|------------------------------------------------------|
 * | Serializable | JSON-safe for logging and Ai                         |
 * | Pure apply   | `(state, op) → state`                                |
 * | Invertible   | Enables undo/redo (op ∘ invert(op) = id)             |
 * | ID-based     | References always blocks or nodes by Id, not indexes |
 * | Small        | Prefer minimal fields for memory and efficiency      |
 */

import type { BBM, CBM, HBM, NBM, PBM, QBM, TNM } from './augmentation'
import type {
  Block,
  BlockId,
  BlockWithInlineContent,
  HeadingBlock,
  NumberedListItemBlock,
} from './blocks'
import type { Marks } from './marks'
import type { InlineNode, NodeId, TextNode } from './nodes'
import type { PosKey } from './position'
import type { Selection } from './selection'

/** Inserts a block at the given position (fractional index). */
export interface InsertBlockOp {
  readonly __type: 'insert_block'

  /** Block to insert. */
  readonly block: Block

  /**
   * Position where the block is inserted.
   * If set to `null`, then the block is inserted
   * directly at the beginning of the document.
   */
  readonly afterBlockId: BlockId | null
}

/** Replaces an existing block with a same-identity patched copy. */
export interface UpdateBlockOp {
  readonly __type: 'update_block'

  /** Patched Block. */
  readonly patch: Block

  /** Snapshot before patch for undo. */
  readonly snapshot: Block
}

/** Deletes a block at the given position (fractional index). */
export interface DeleteBlockOp {
  readonly __type: 'delete_block'

  /** ID of the block to delete. */
  readonly blockId: BlockId

  /** Snapshot for undo - full block as it was before deletion. */
  readonly snapshot: Block

  /**
   * Position where the block is deleted for undo re-insertion.     * If set to `null`, then the block is deleted
   * directly at the beginning of the document.
   */
  readonly afterBlockId: BlockId | null
}

/** Moves an existing block to a new fractional index (reorder). */
export interface MoveBlockOp {
  readonly __type: 'move_block'

  /** ID of the block being moved. */
  readonly blockId: BlockId

  /**
   * Neighbor the block is placed after.
   * `null` means the start of the document.
   * Stored for logging / AI; apply uses `posKey`.
   */
  readonly afterBlockId: BlockId | null

  /** New posKey computed at build time. */
  readonly posKey: PosKey
}

/** Splits a block into two at a cursor position (Enter key). */
// @todo: update to compute before applying the split.
export interface SplitBlockOp {
  readonly __type: 'split_block'

  /** Block to split. */
  readonly blockId: BlockId

  /** Text node ID where the split occurs. */
  readonly atNodeId: NodeId

  /** Character offset within `atNodeId` where content is divided. */
  readonly atOffset: number

  /** New block created by the split (already constructed with posKey). */
  readonly newBlock: BlockWithInlineContent

  /**
   * Inline nodes moved to `newBlock` (tail content after split).
   * Stored for undo inversion.
   */
  readonly tailSnapshot: readonly InlineNode[]
}

/** Merges a source block's content into a target block (Backspace at block start). */
// @todo: update to compute before applying the merge.
export interface MergeBlocksOp {
  readonly __type: 'merge_blocks'

  /** Block receiving merged content. */
  readonly targetBlockId: BlockId

  /** Block whose content is merged in and then deleted. */
  readonly sourceBlockId: BlockId

  /** Full source block snapshot before merge (for undo). */
  readonly sourceSnapshot: BlockWithInlineContent

  /** Copy of source inline content before deletion (for undo). */
  readonly mergedTailSnapshot: InlineNode[]

  /** Inline node ID with editable text in target where undo split must occur. */
  readonly splitAtNodeId: NodeId

  /** Character offset within `splitAtNodeId` for undo split. */
  readonly splitAtOffset: number
}

/**
 * Mutates a block type into another one (e.g from paragraph to heading).
 * Applies only to blocks with inline content.
 */
export interface MutateBlockTypeOp {
  readonly __type: 'mutate_block_type'

  /** ID of the block to mutate. */
  readonly blockId: BlockId

  /** Snapshot of the block with inline content before the mutation. */
  readonly snapshot: BlockWithInlineContent

  /** Describes the mutation to apply. */
  readonly spec:
    | {
        readonly kind: 'to_heading'

        /** Level of the heading. */
        readonly level: HeadingBlock['level']

        /**
         * New metadata applied to the block after the type mutation.
         * Defaults to initial metadata for {@link HeadingBlock} with
         * the given augmented type {@link HBM}.
         */
        readonly metadata: HBM
      }
    | {
        kind: 'to_paragraph'

        /**
         * New metadata applied to the block after the type mutation.
         * Defaults to initial metadata for {@link ParagraphBlock} with
         * the given augmented type {@link PBM}.
         */
        readonly metadata: PBM
      }
    | {
        readonly kind: 'to_quote'

        /**
         * New metadata applied to the block after the type mutation.
         * Defaults to initial metadata for {@link QuoteBlock} with
         * the given augmented type {@link QBM}.
         */
        readonly metadata: QBM
      }
    | {
        readonly kind: 'to_bullet_list_item'

        /**
         * New metadata applied to the block after the type mutation.
         * Defaults to initial metadata for {@link BulletListItemBlock} with
         * the given augmented type {@link BBM}.
         */
        readonly metadata: BBM
      }
    | {
        readonly kind: 'to_numbered_list_item'

        /** Variant to use in order to display item marker. */
        readonly variant: NumberedListItemBlock['variant']

        /** Marker numbering for this item (`1.`, `a.`, `ii.`). */
        readonly markerNumbering: string

        /**
         * New metadata applied to the block after the type mutation.
         * Defaults to initial metadata for {@link NumberedListItemBlock} with
         * the given augmented type {@link NBM}.
         */
        readonly metadata: NBM
      }
    | {
        readonly kind: 'to_checkbox_list_item'

        /** Whether the item is checked. */
        readonly checked?: boolean

        /**
         * New metadata applied to the block after the type mutation.
         * Defaults to initial metadata for {@link CheckboxListItemBlock} with
         * the given augmented type {@link CBM}.
         */
        readonly metadata: CBM
      }
}

/** Inserts a text into an existing text node at a character offset.  */
export interface InsertTextOp {
  readonly __type: 'insert_text'

  /** Block containing the target text node. */
  readonly blockId: BlockId

  /** Text node receiving the insertion. */
  readonly nodeId: NodeId

  /** Character offset within the text node. */
  readonly offset: number

  /** Text string to insert. */
  readonly text: string
}

/** Deletes a run of characters from a text node. */
export interface DeleteTextOp {
  readonly __type: 'delete_text'

  /** Block containing the target text node. */
  readonly blockId: BlockId

  /** Text node from which text is removed. */
  readonly nodeId: NodeId

  /** Character offset where removal starts. */
  readonly offset: number

  /** Number of characters to remove. */
  readonly length: number

  /** Removed text and marks stored for undo. */
  readonly snapshot: {
    /** Substring removed from the text node. */
    readonly text: string
  }
}

/** Inserts a structural inline node (line break, link, mention) at a content index. */
export interface InsertInlineNodeOp {
  readonly __type: 'insert_inline_node'

  /** Block containing the target inline node. */
  readonly blockId: BlockId

  /**
   * Position where the inline node is inserted.
   * If set to `null`, then the inline node is inserted
   * directly at the end of the block.
   */
  readonly afterNodeId: NodeId | null

  /** Inline node to insert. */
  readonly node: InlineNode
}

/** Removes an inline node at a content index. */
export interface RemoveInlineNodeOp {
  readonly __type: 'remove_inline_node'

  /** Block containing the node to remove. */
  readonly blockId: BlockId

  /** Node to remove. */
  readonly nodeId: NodeId

  /** Removed node snapshot for undo. */
  readonly snapshot: InlineNode
}

/** Applies mark changes to a character range within a text node. */
export interface SetMarksOp {
  readonly __type: 'set_marks'

  /** Block containing the target text node. */
  readonly blockId: BlockId

  /** Text node whose marks are updated. */
  readonly nodeId: NodeId

  /** Start offset (inclusive) of the mark range. */
  readonly from: number

  /** End offset (exclusive) of the mark range. */
  readonly to: number

  /** Marks before the change (for undo). */
  readonly prevMarks: Marks

  /** Marks after the change. */
  readonly nextMarks: Marks
}

/**
 * Carves `[from, to)` out of a {@link TextNode} so that run is its own {@link TextNode}.
 *
 * Marks are copied onto every piece.
 * Metadata on `middle` is the isolated run's bag; prefix and suffix keep the original.
 *
 * ID policy matches partial mark splits:
 *  - `from === 0`: `middle` keeps `nodeId`
 *  - otherwise: `middle` is a new node
 *
 * Only a proper sub-range. Whole-node metadata goes through {@link SetTextNodeMetadataOp}.
 */
export interface SplitTextNodeOp {
  readonly __type: 'split_text_node'

  /** Block containing the {@link TextNode} to split. */
  readonly blockId: BlockId

  /** {@link TextNode} to carve. */
  readonly nodeId: NodeId

  /** Start offset (inclusive) of the isolated run. */
  readonly from: number

  /** End offset (exclusive) of the isolated run. */
  readonly to: number

  /**
   * Isolated {@link TextNode}. Same marks as the original.
   * When `from === 0`, `middle.id === nodeId`.
   */
  readonly middle: TextNode

  /** Suffix after `to`, or `null` when `to` is the {@link TextNode} end. */
  readonly after: TextNode | null

  /**
   * Original {@link TextNode} before the cut.
   * Marks are stored even though isolate does not change them —
   * undo and logs should not assume that.
   */
  readonly snapshot: {
    readonly text: string
    readonly marks: Marks
    readonly metadata: TNM
  }
}

/**
 * Replaces metadata on a whole {@link TextNode}.
 *
 * Same job as {@link SetMarksOp}, but for the metadata bag.
 * Isolate uses this when the range already covers the entire node.
 */
export interface SetTextNodeMetadataOp {
  readonly __type: 'set_text_metadata'

  /** Block containing the text node. */
  readonly blockId: BlockId

  /** Text node whose metadata is updated. */
  readonly nodeId: NodeId

  /** Metadata before the change (for undo). */
  readonly prevMetadata: TNM

  /** Metadata after the change. */
  readonly nextMetadata: TNM
}

/** Updates editor selection without mutating document content, */
export interface SetSelectionOp {
  readonly __type: 'set_selection'

  /** Previous selection stored for undo inversion. */
  readonly prev: Selection | null

  /** Next selection to apply after the transaction. */
  readonly next: Selection | null
}

/** Discriminated union of all operations supported by Dactylo. */
export type Operation =
  | InsertBlockOp
  | UpdateBlockOp
  | DeleteBlockOp
  | MoveBlockOp
  | SplitBlockOp
  | MergeBlocksOp
  | MutateBlockTypeOp
  | InsertTextOp
  | DeleteTextOp
  | InsertInlineNodeOp
  | RemoveInlineNodeOp
  | SetMarksOp
  | SplitTextNodeOp
  | SetTextNodeMetadataOp
  | SetSelectionOp
