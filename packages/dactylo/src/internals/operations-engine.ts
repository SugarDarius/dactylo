import { AddDiscussionOpsBuilder } from './add-discussion-ops-builder'
import type { AddDiscussionInput } from './add-discussion-ops-builder'
import type { IDD, MNED, MNM } from './augmentation'
import { AutolinkOpsBuilder } from './autolink-ops-builder'
import {
  cloneBlock,
  createBulletListItemBlock,
  createCheckboxListItemBlock,
  createDividerBlock,
  createHeadingBlock,
  createNumberedListItemBlock,
  createParagraphBlock,
  createParagraphBlockAfter,
  createQuoteBlock,
  findNodeInBlockWithInlineContent,
  isBlockWithInlineContent,
  isBulletListItemBlock,
  isCheckboxListItemBlock,
  isDividerBlock,
  isHeadingBlock,
  isNumberedListItemBlock,
  isParagraphBlock,
  isQuoteBlock,
  touchBlock,
} from './blocks'
import type { Block, BlockId, BlockType } from './blocks'
import { logOnceIf, warn, warnIf } from './console'
import { DeleteContentForwardOpsBuilder } from './delete-content-forward-ops-builder'
import { DeleteContentOpsBuilder } from './delete-content-ops-builder'
import { DeleteInlineNodeOpsBuilder } from './delete-inline-node-ops-builder'
import type { DeleteInlineNodeOpsInput } from './delete-inline-node-ops-builder'
import { collectMatchingDiscussableNodes } from './discussion'
import {
  computeInsertBlockPosKey,
  createCursorAtDocumentEnd,
  getBlock,
  getBlockIndex,
  getBlockNeighbors,
  getBlockWithInlineContent,
  isBlockWithInlineContentEmpty,
  isDocumentEmpty,
  isMoveBlockNoOp,
  resolveInsertAfterBlockId,
  resolveMarkerNumberingForInsert,
} from './document'
import type { DocumentJsonInput } from './document-json-input'
import {
  createBlockFromJsonInput,
  createInlineContentFromJsonInput,
  validateInlineContent,
} from './document-json-input'
import {
  createBlockFromMarkdownInput,
  parseMarkdownStringToBlocksInput,
} from './document-markdown-input'
import {
  createDocumentSliceFromJson,
  createDocumentSliceFromPlainTextLines,
  isUnformattedDocumentSlice,
} from './document-slice'
import type { DocumentSlice } from './document-slice'
import type { EditorContext } from './editor-context'
import { DactyloError } from './errors'
import { ExitCodeMarkOpsBuilder } from './exit-code-mark-ops-builder'
import { GraphemeOffsetCaret } from './grapheme'
import { HardBreakOpsBuilder } from './hard-break-ops-builder'
import {
  createFromInlineWithEditableText,
  createMentionNode,
  createTextNode,
  getInlineNodeTextLength,
  isInlineNodeWithEditableText,
  isLineBreakNode,
  isLinkNode,
  isMentionNode,
  isTextNode,
  touchInlineNode,
} from './inline-nodes'
import type { InlineNode, MentionNode, NodeId } from './inline-nodes'
import { InsertInlineNodeOpsBuilder } from './insert-inline-node-ops-builder'
import type { InsertInlineNodeOpsInput } from './insert-inline-node-ops-builder'
import {
  buildCursorInsertTextOps,
  InsertTextOpsBuilder,
} from './insert-text-ops-builder'
import { IsolateTextOpsBuilder } from './isolate-text-ops-builder'
import type { IsolateTextOpsInput } from './isolate-text-ops-builder'
import { MarkdownShortcutOpsBuilder } from './markdown-shortcut-ops-builder'
import type { MarkKey } from './marks'
import { MarksOpsBuilder } from './marks-ops-builder'
import {
  formatMarkerNumbering,
  getMarkerNumbering,
  markerNumberingAfterNeighbor,
  parseMarkerNumbering,
} from './numbered-list-marker'
import type { Operation } from './operations'
import {
  buildError,
  buildReindexAfterRemovedNumberedItemOps,
  buildReindexNumberedListItemsOps,
  buildReindexNumberedListRunsOps,
  buildReindexNumberedListSuffixOps,
  buildUpdateDiscussableNodeOp,
  resolvePatchContent,
  resolvePatchMetadata,
  withTrailingSelectionOp,
} from './operations-builder'
import type {
  BuilderOpsIntent,
  InsertBlockSpec,
  InsertOrMoveBlockPosition,
  MutateBlockSpec,
  OperationsBuilderInitialMetadata,
  PatchBlockSpec,
  PatchInlineNodeSpec,
} from './operations-builder'
import { makeOperationsRuntime } from './operations-runtime'
import type { OperationsRuntime } from './operations-runtime'
import {
  buildPasteDocumentSliceOpsAtCaret,
  resolvePasteDocumentSliceCaret,
} from './paste-document-slice-ops-builder'
import type { PastedMention } from './paste-document-slice-ops-builder'
import { PastePlainTextOpsBuilder } from './paste-plain-text-ops-builder'
import { splitPlainText } from './plain-text'
import { makeInitialPosition, makePosition } from './position'
import { RemoveDiscussionOpsBuilder } from './remove-discussion-ops-builder'
import type { RemoveDiscussionInput } from './remove-discussion-ops-builder'
import { sanitizeLinkHref } from './sanitize-link'
import { sanitizeText } from './sanitize-text'
import {
  areSelectionsEqual,
  clampSelectionIntoInlineNode,
  createCursor,
  createRangeSelectingInlineContentInBlock,
  cursorAtBlockEnd,
  isCursorSelection,
  isRangeSelection,
  isSelectionActive,
} from './selection'
import type { Selection } from './selection'
import { SoftBreakOpsBuilder } from './soft-break-ops-builder'
import type { DactyloData, TextPlainData } from './transferred-data'
import { assertNever } from './utils'

/** Warns about a mutate operation being a no-op. */
export function mutateOpsNoOpWarning(
  debug: boolean,
  blockId: BlockId,
  blockType: BlockType,
  hint?: string,
): void {
  warnIf(
    debug,
    `Cannot mutate ${blockType} block ${blockId} because it is already a ${blockType} block${hint ? `: ${hint}` : ''}`,
    'OperationsEngine/mutateOpsNoOpWarning',
  )
}

/** Warns about a patch operation being no-op. */
export function patchOpsNoOpWarning(
  debug: boolean,
  blockId: BlockId,
  targetBlockType: BlockType,
  sourceBlockType: BlockType,
): void {
  warnIf(
    debug,
    `Cannot patch block ${blockId} because source type is ${sourceBlockType} instead of ${targetBlockType}`,
    'OperationsEngine/patchOpsNoOpWarning',
  )
}

/** Warns about an inline-node patch operation being no-op. */
export function patchInlineNodeOpsNoOpWarning(
  debug: boolean,
  blockId: BlockId,
  nodeId: NodeId,
  targetNodeType: InlineNode['__type'],
  sourceNodeType: InlineNode['__type'],
): void {
  warnIf(
    debug,
    `Cannot patch inline node ${nodeId} in block ${blockId} because source type is ${sourceNodeType} instead of ${targetNodeType}`,
    'OperationsEngine/patchInlineNodeOpsNoOpWarning',
  )
}

/** Options for constructing a {@link OperationsEngine} instance. */
export interface OperationsEngineOptions {
  /**
   * Whether to enable debug mode.
   * Defaults to `false`
   */
  readonly debug: boolean

  /** Locales to use when handling text operations. */
  readonly locales: Intl.LocalesArgument

  /** Configuration for autolink detection. */
  readonly autolink: {
    /** Whether to enable autolink detection. */
    readonly enabled: boolean
  }

  /**
   * Initial metadata applied when creating blocks and inline nodes.
   * Defaults to empty bags.
   */
  readonly initialMetadata: OperationsBuilderInitialMetadata
}

/**
 * Engine to build operations to use in {@link TransactionPipeline}.
 * Ops are built based on current state and input events for:
 *  - Validating operations
 *  - Applying operations
 *  - Inverting operations
 *
 * It allows to handle inline composition with mentions and slash command.
 */
export class OperationsEngine {
  /** Whether to enable debug mode. */
  readonly #debug: boolean

  /** Initial metadata applied when creating blocks and inline nodes. */
  readonly #initialMetadata: OperationsBuilderInitialMetadata

  /** Ops  runtime. */
  readonly #opsRuntime: OperationsRuntime

  /** Marks ops builder. */
  readonly #marksOpsBuilder: MarksOpsBuilder

  /** Isolate ops builder. */
  readonly #isolateTextOpsBuilder: IsolateTextOpsBuilder

  /** Markdown shortcut ops builder. */
  readonly #markdownShortcutOpsBuilder: MarkdownShortcutOpsBuilder

  /** Whether autolink detection is enabled. */
  readonly #autolinkEnabled: boolean

  /** Autolink ops builder. */
  readonly #autolinkOpsBuilder: AutolinkOpsBuilder

  /** Insert text ops builder. */
  readonly #insertTextOpsBuilder: InsertTextOpsBuilder

  /** Delete content ops builder. */
  readonly #deleteContentOpsBuilder: DeleteContentOpsBuilder

  /** Delete content forward ops builder. */
  readonly #deleteContentForwardOpsBuilder: DeleteContentForwardOpsBuilder

  /** Paste plain text ops builder. */
  readonly #pastePlainTextOpsBuilder: PastePlainTextOpsBuilder

  /** Soft break ops builder. */
  readonly #softBreakOpsBuilder: SoftBreakOpsBuilder

  /** Hard break ops builder. */
  readonly #hardBreakOpsBuilder: HardBreakOpsBuilder

  /** Exit-code-mark ops builder. */
  readonly #exitCodeMarkOpsBuilder: ExitCodeMarkOpsBuilder

  /** Add discussion ops builder. */
  readonly #addDiscussionOpsBuilder: AddDiscussionOpsBuilder

  /** Remove discussion ops builder. */
  readonly #removeDiscussionOpsBuilder: RemoveDiscussionOpsBuilder

  /** Delete inline node ops builder. */
  readonly #deleteInlineNodeOpsBuilder: DeleteInlineNodeOpsBuilder

  /** Insert inline node ops builder. */
  readonly #insertInlineNodeOpsBuilder: InsertInlineNodeOpsBuilder

  constructor(options: OperationsEngineOptions) {
    this.#debug = options.debug ?? false
    this.#initialMetadata = options.initialMetadata
    this.#autolinkEnabled = options.autolink.enabled
    this.#opsRuntime = makeOperationsRuntime()

    this.#marksOpsBuilder = new MarksOpsBuilder()
    this.#isolateTextOpsBuilder = new IsolateTextOpsBuilder()
    this.#markdownShortcutOpsBuilder = new MarkdownShortcutOpsBuilder({
      autolink: options.autolink,
      initialMetadata: this.#initialMetadata,
    })
    this.#autolinkOpsBuilder = new AutolinkOpsBuilder({
      initialMetadata: this.#initialMetadata,
    })
    this.#insertTextOpsBuilder = new InsertTextOpsBuilder({
      initialMetadata: this.#initialMetadata,
    })
    this.#deleteContentOpsBuilder = new DeleteContentOpsBuilder({
      graphemeOffsetCaret: new GraphemeOffsetCaret({
        locales: options.locales,
      }),
      initialMetadata: this.#initialMetadata,
    })
    this.#deleteContentForwardOpsBuilder = new DeleteContentForwardOpsBuilder({
      graphemeOffsetCaret: new GraphemeOffsetCaret({
        locales: options.locales,
      }),
      initialMetadata: this.#initialMetadata,
    })
    this.#pastePlainTextOpsBuilder = new PastePlainTextOpsBuilder({
      autolink: options.autolink,
      initialMetadata: this.#initialMetadata,
    })
    this.#softBreakOpsBuilder = new SoftBreakOpsBuilder({
      initialMetadata: this.#initialMetadata,
    })
    this.#hardBreakOpsBuilder = new HardBreakOpsBuilder({
      initialMetadata: this.#initialMetadata,
    })
    this.#exitCodeMarkOpsBuilder = new ExitCodeMarkOpsBuilder({
      initialMetadata: this.#initialMetadata,
    })
    this.#addDiscussionOpsBuilder = new AddDiscussionOpsBuilder()
    this.#removeDiscussionOpsBuilder = new RemoveDiscussionOpsBuilder()

    this.#deleteInlineNodeOpsBuilder = new DeleteInlineNodeOpsBuilder({
      initialMetadata: this.#initialMetadata,
    })
    this.#insertInlineNodeOpsBuilder = new InsertInlineNodeOpsBuilder({
      initialMetadata: this.#initialMetadata,
    })
  }

  // --- Runtime ----─────────────────────────────────────────---------

  /** Gets the operations runtime. */
  get runtime(): OperationsRuntime {
    return this.#opsRuntime
  }

  // --- Document operations ──────────────────────────────────────────

  /**
   * Builds operations to initialize an empty document.
   * Creates a single {@link ParagraphBlock} owning a single {@link TextNode}.
   */
  buildInitialEmptyDocumentOps(): BuilderOpsIntent {
    const ops: Operation[] = [
      {
        __type: 'insert_block',
        afterBlockId: null,
        block: createParagraphBlock({
          content: [
            createTextNode({
              metadata: this.#initialMetadata.text,
              text: '',
            }),
          ],
          metadata: this.#initialMetadata.paragraph,
          posKey: makeInitialPosition(),
        }),
      },
    ]

    return { label: 'initialize-empty-document', ops }
  }

  /**
   * Builds operations to initialize a document from a {@link DocumentJsonInput}.
   * When the JSON input is empty, we return a `null` intent.
   *
   * Nested blocks are not supported yet.
   */
  buildInitialDocumentOpsFromJsonInput(
    input: DocumentJsonInput,
  ): BuilderOpsIntent | null {
    const { blocks } = input

    if (blocks.length <= 0) {
      warnIf(
        this.#debug,
        'Initial document from JSON schema is empty.',
        'OperationsEngine/buildInitialDocumentOpsFromJsonInput',
      )
      return null
    }

    const ops: Operation[] = []

    let afterBlockId: BlockId | null = null
    let posKey = makeInitialPosition()

    for (const jsonBlock of blocks) {
      const block = createBlockFromJsonInput(jsonBlock, posKey, {
        initialMetadata: this.#initialMetadata,
      })

      ops.push({
        __type: 'insert_block',
        afterBlockId,
        block,
      })

      afterBlockId = block.id
      posKey = makePosition(posKey)
    }

    return { label: 'initialize-document-from-json', ops }
  }

  /**
   * Builds operations to initialize a document from a Markdown string.
   * When the Markdown string is empty, we return a `null` intent.
   *
   * Nested blocks are not supported yet.
   */
  buildInitialDocumentOpsFromMarkdownString(
    markdown: string,
  ): BuilderOpsIntent | null {
    if (markdown.length <= 0) {
      warnIf(
        this.#debug,
        'Initial document from Markdown string is empty.',
        'OperationsEngine/buildInitialDocumentOpsFromMarkdownString',
      )
      return null
    }

    let afterBlockId: BlockId | null = null
    let posKey = makeInitialPosition()

    const ops: Operation[] = []
    const mdBlocks = parseMarkdownStringToBlocksInput(markdown)

    for (const mdBlock of mdBlocks) {
      const block = createBlockFromMarkdownInput(mdBlock, posKey, {
        initialMetadata: this.#initialMetadata,
      })

      ops.push({
        __type: 'insert_block',
        afterBlockId,
        block,
      })

      afterBlockId = block.id
      posKey = makePosition(posKey)
    }

    return { label: 'initialize-document-from-markdown', ops }
  }

  /**
   * Builds operations to replace the document from a new list of {@link Block}s.
   *
   * Inserts the new blocks after the last existing block, then deletes
   * the originals. Trailing selection is the end of the last new inline
   * block ({@link DividerBlock} are skipped).
   *
   * Returns a tuple containing the operations and the created {@link MentionNode}s
   * grouped by block id.
   */
  #buildReplaceDocumentOpsFromJsonInput(
    context: EditorContext,
    blocks: Block[],
    lastBlockId: BlockId,
    from: 'from-json' | 'from-markdown',
  ): [BuilderOpsIntent, { blockId: BlockId; mentions: MentionNode[] }[]] {
    const { state } = context
    const nextBlocks = [...blocks]

    let previous: {
      markerNumbering: string
      variant: 'default' | 'alpha' | 'roman'
    } | null = null

    for (let index = 0; index < nextBlocks.length; index += 1) {
      const block = nextBlocks[index]
      if (block === undefined || !isNumberedListItemBlock(block)) {
        previous = null
        continue
      }

      if (previous === null || previous.variant !== block.variant) {
        previous = {
          markerNumbering: block.markerNumbering,
          variant: block.variant,
        }
        continue
      }

      const desired = getMarkerNumbering(
        previous.markerNumbering,
        block.variant,
      )
      if (desired !== block.markerNumbering) {
        nextBlocks[index] = { ...block, markerNumbering: desired }
      }
      previous = { markerNumbering: desired, variant: block.variant }
    }

    const ops: Operation[] = []
    let afterBlockId: BlockId = lastBlockId
    const mentionGroups: { blockId: BlockId; mentions: MentionNode[] }[] = []

    for (const nextBlock of nextBlocks) {
      ops.push({
        __type: 'insert_block',
        afterBlockId,
        block: nextBlock,
      })
      afterBlockId = nextBlock.id

      if (!isBlockWithInlineContent(nextBlock)) {
        continue
      }

      const mentions: MentionNode[] = []
      for (const node of nextBlock.content) {
        if (isMentionNode(node)) {
          mentions.push(node)
        }
      }
      if (mentions.length > 0) {
        mentionGroups.push({ blockId: nextBlock.id, mentions })
      }
    }

    for (let index = 0; index < state.blockOrderById.length; index += 1) {
      const blockId = state.blockOrderById[index]
      if (!blockId) {
        throw DactyloError.from({
          code: 'DOCUMENT_INVARIANT_VIOLATION',
          hint: 'DocumentState/buildReplaceDocumentOps',
          message: `Block id ${blockId} is missing in the document.`,
        })
      }

      const block = getBlock(state, blockId)
      ops.push({
        __type: 'delete_block',
        afterBlockId:
          index > 0 ? (state.blockOrderById[index - 1] ?? null) : null,
        blockId,
        snapshot: block,
      })
    }

    let nextSelection = null
    for (let index = nextBlocks.length - 1; index >= 0; index -= 1) {
      const block = nextBlocks[index]
      if (block !== undefined && isBlockWithInlineContent(block)) {
        nextSelection = cursorAtBlockEnd(block.id, block)
        break
      }
    }

    return [
      {
        label: `replace-document-${from}`,
        ops: withTrailingSelectionOp(ops, nextSelection, context.selection),
      },
      mentionGroups,
    ]
  }

  /**
   * Builds operations to replace the document from a {@link DocumentJsonInput}.
   * Empty content does not replace the current document.
   *
   * Returns `null` when the input is empty.
   */
  buildReplaceDocumentOpsFromJsonInput(
    context: EditorContext,
    input: DocumentJsonInput,
  ):
    | [BuilderOpsIntent, { blockId: BlockId; mentions: MentionNode[] }[]]
    | null {
    const { state } = context
    const { blocks } = input

    if (blocks.length <= 0) {
      warnIf(
        this.#debug,
        'Trying to replace document with an empty JSON input. Nothing to apply.',
        'OperationsEngine/buildReplaceDocumentOpsFromJsonInput',
      )

      return null
    }

    const lastBlockId = state.blockOrderById[state.blockOrderById.length - 1]
    if (!lastBlockId) {
      throw DactyloError.from({
        code: 'DOCUMENT_INVARIANT_VIOLATION',
        hint: 'DocumentState/buildReplaceDocumentOpsFromJsonInput',
        message: 'Document owns no blocks.',
      })
    }

    const lastBlock = getBlock(state, lastBlockId)

    const nextBlocks: Block[] = []
    let posKey = makePosition(lastBlock.posKey)

    for (const jsonBlock of blocks) {
      nextBlocks.push(
        createBlockFromJsonInput(jsonBlock, posKey, {
          initialMetadata: this.#initialMetadata,
        }),
      )

      posKey = makePosition(posKey)
    }

    return this.#buildReplaceDocumentOpsFromJsonInput(
      context,
      nextBlocks,
      lastBlockId,
      'from-json',
    )
  }

  /**
   * Builds operations to replace the document from a markdown string.
   * Empty content does not replace the current document.
   *
   * Returns `null` when the input is empty.
   */
  buildReplaceDocumentOpsFromMarkdownString(
    context: EditorContext,
    markdown: string,
  ):
    | [BuilderOpsIntent, { blockId: BlockId; mentions: MentionNode[] }[]]
    | null {
    const { state } = context

    if (markdown.length <= 0) {
      warnIf(
        this.#debug,
        'Trying to replace document with an empty Markdown string. Nothing to apply.',
        'OperationsEngine/buildReplaceDocumentOpsFromMarkdownString',
      )
      return null
    }

    const mdBlocks = parseMarkdownStringToBlocksInput(markdown)
    if (mdBlocks.length <= 0) {
      warnIf(
        this.#debug,
        'Trying to replace document with an empty Markdown string. Nothing to apply.',
        'OperationsEngine/buildReplaceDocumentOpsFromMarkdownString',
      )
      return null
    }

    const lastBlockId = state.blockOrderById[state.blockOrderById.length - 1]
    if (!lastBlockId) {
      throw DactyloError.from({
        code: 'DOCUMENT_INVARIANT_VIOLATION',
        hint: 'DocumentState/buildReplaceDocumentOpsFromMarkdownString',
        message: 'Document owns no blocks.',
      })
    }

    const lastBlock = getBlock(state, lastBlockId)

    const nextBlocks: Block[] = []
    let posKey = makePosition(lastBlock.posKey)

    for (const mdBlock of mdBlocks) {
      nextBlocks.push(
        createBlockFromMarkdownInput(mdBlock, posKey, {
          initialMetadata: this.#initialMetadata,
        }),
      )

      posKey = makePosition(posKey)
    }

    return this.#buildReplaceDocumentOpsFromJsonInput(
      context,
      nextBlocks,
      lastBlockId,
      'from-markdown',
    )
  }

  /**
   * Builds operations to clear the document by resetting the {@link DocumentState}
   * to an empty state: creates a single {@link ParagraphBlock} owning a single {@link TextNode}.
   *
   * Set the trailing selection to the new empty paragraph block.
   *
   * Returns `null` when the document is already empty.
   */
  buildClearDocumentOps(context: EditorContext): BuilderOpsIntent | null {
    const { state } = context

    if (isDocumentEmpty(state)) {
      warnIf(
        this.#debug,
        'Document is already empty.',
        'OperationsEngine/buildClearDocumentOps',
      )
      return null
    }

    const lastBlockId = state.blockOrderById[state.blockOrderById.length - 1]
    if (!lastBlockId) {
      throw DactyloError.from({
        code: 'DOCUMENT_INVARIANT_VIOLATION',
        hint: 'DocumentState/buildClearDocumentOps',
        message: 'Document owns no blocks.',
      })
    }

    const lastBlock = getBlock(state, lastBlockId)

    const text = createTextNode({
      metadata: this.#initialMetadata.text,
      text: '',
    })

    const paragraph = createParagraphBlockAfter(
      lastBlock,
      [text],
      this.#initialMetadata.paragraph,
    )

    const ops: Operation[] = [
      {
        __type: 'insert_block',
        afterBlockId: lastBlockId,
        block: paragraph,
      },
    ]

    for (let index = 0; index < state.blockOrderById.length; index += 1) {
      const blockId = state.blockOrderById[index]
      /** Should never happen */
      if (!blockId) {
        throw DactyloError.from({
          code: 'DOCUMENT_INVARIANT_VIOLATION',
          hint: 'DocumentState/buildClearDocumentOps',
          message: `Block id ${blockId} is missing in the document.`,
        })
      }

      const block = getBlock(state, blockId)
      ops.push({
        __type: 'delete_block',
        afterBlockId:
          index > 0 ? (state.blockOrderById[index - 1] ?? null) : null,
        blockId,
        snapshot: block,
      })
    }

    ops.push()

    return {
      label: 'clear-document',
      ops: withTrailingSelectionOp(
        ops,
        createCursor({
          blockId: paragraph.id,
          nodeId: text.id,
          offset: text.text.length,
        }),
        context.selection,
      ),
    }
  }

  // --- Marks operations ─────────────────────────────────────────----

  /**
   * Builds operations to toggle a mark on or off. */
  buildSetMarksOps(
    context: EditorContext,
    mark: MarkKey,
  ): BuilderOpsIntent | null {
    return this.#marksOpsBuilder.build(context, { mark })
  }

  // --- Markdown operations ──────────────────────────────────────----

  /** Builds operations for markdown shortcuts. */
  buildMarkdownShortcutOps(
    context: EditorContext,
    text: string,
  ): BuilderOpsIntent | null {
    return this.#markdownShortcutOpsBuilder.build(context, { text })
  }

  /** Builds operations for plain-text autolink detection. */
  buildAutolinkOps(
    context: EditorContext,
    text: string,
  ): BuilderOpsIntent | null {
    return this.#autolinkOpsBuilder.build(context, { text })
  }

  // --- Composing operations ─────────────────────────────────────────

  /**
   * Builds operations to insert a mention node after a mention buffer is confirmed.
   * Returns a tuple containing the operations and the created mention node.
   * Returns `null` when we cannot create the mention.
   */
  buildInsertMentionAfterBufferConfirmOps(
    context: EditorContext,
    /** Spec for inserting a mention after confirming buffer. */
    spec: {
      /** Entity related to the mention. */
      entity: { id: string; data: MNED }
      /** Metadata for the mention. */
      metadata?: MNM
      /** Block ID where the mention is being inserted. */
      blockId: BlockId
      /** Node ID where the mention is being inserted. */
      nodeId: NodeId
      /** Trigger offset where the mention is being inserted. */
      triggerOffset: number
      /** Buffered text where the mention is being inserted. */
      bufferedText: string
      /** Character that triggered the mention buffer. */
      character: string
    },
  ): [BuilderOpsIntent, MentionNode] | null {
    if (!isCursorSelection(context.selection)) {
      return null
    }

    const { state } = context
    const {
      blockId,
      entity,
      metadata,
      nodeId,
      triggerOffset,
      character,
      bufferedText,
    } = spec

    const block = getBlockWithInlineContent(state, blockId)
    const found = findNodeInBlockWithInlineContent(block, nodeId)

    if (!found || !isTextNode(found.node)) {
      return null
    }

    const { node } = found

    const opener = node.text.slice(
      triggerOffset,
      triggerOffset + character.length,
    )

    if (opener !== character) {
      return null
    }

    const qLen = character.length + bufferedText.length
    const query = node.text.slice(triggerOffset, triggerOffset + qLen)

    if (query !== character + bufferedText) {
      return null
    }

    const suffix = node.text.slice(triggerOffset + qLen)
    const mention = createMentionNode({
      entity,
      metadata: metadata ?? this.#initialMetadata.mentions,
    })

    let ops: Operation[] = []

    if (triggerOffset === 0) {
      ops.push({
        __type: 'delete_text',
        blockId: block.id,
        length: qLen,
        nodeId: node.id,
        offset: 0,
        snapshot: { text: query },
      })
    } else {
      ops.push({
        __type: 'delete_text',
        blockId: block.id,
        length: node.text.length - triggerOffset,
        nodeId: node.id,
        offset: triggerOffset,
        snapshot: { text: node.text.slice(triggerOffset) },
      })
    }

    ops.push({
      __type: 'insert_inline_node',
      afterNodeId: node.id,
      blockId: block.id,
      node: mention,
    })

    const after =
      suffix.length > 0
        ? createFromInlineWithEditableText(node, {
            marks: node.marks,
            text: suffix,
          })
        : createTextNode({
            metadata: this.#initialMetadata.text,
            text: ' ',
          })

    ops.push({
      __type: 'insert_inline_node',
      afterNodeId: mention.id,
      blockId: block.id,
      node: after,
    })

    ops = withTrailingSelectionOp(
      ops,
      createCursor({
        blockId: block.id,
        nodeId: after.id,
        offset: after.text.length,
      }),
      context.selection,
    )

    return [{ label: 'insert-after-buffer-confirm', ops }, mention]
  }

  /**
   * Builds operations to delete a command trigger buffer opener character and query span.
   * Returns `null` when the opener and query no longer match the document.
   */
  buildDeleteCommandTriggerInlineBufferSpanOps(
    context: EditorContext,
    /** Spec for deleting opener and query span after confirming buffer.  */
    spec: {
      /** Block ID where the command trigger buffer was opened. */
      blockId: BlockId
      /** Node ID where the command trigger buffer was opened. */
      nodeId: NodeId
      /** Trigger offset where the command trigger buffer was opened. */
      triggerOffset: number
      /** Buffered query text after the opener. */
      bufferedText: string
      /** Character that opened the command trigger buffer. */
      character: string
    },
  ): BuilderOpsIntent | null {
    if (!isCursorSelection(context.selection)) {
      return null
    }

    const { state } = context
    const { blockId, nodeId, triggerOffset, character, bufferedText } = spec

    const block = getBlockWithInlineContent(state, blockId)
    const found = findNodeInBlockWithInlineContent(block, nodeId)

    if (!found || !isTextNode(found.node)) {
      return null
    }

    const { node } = found

    const opener = node.text.slice(
      triggerOffset,
      triggerOffset + character.length,
    )

    if (opener !== character) {
      return null
    }

    const qLen = character.length + bufferedText.length
    const query = node.text.slice(triggerOffset, triggerOffset + qLen)

    if (query !== character + bufferedText) {
      return null
    }

    let ops: Operation[] = [
      {
        __type: 'delete_text',
        blockId: block.id,
        length: qLen,
        nodeId: node.id,
        offset: triggerOffset,
        snapshot: { text: query },
      },
    ]

    ops = withTrailingSelectionOp(
      ops,
      createCursor({
        blockId: block.id,
        nodeId: node.id,
        offset: triggerOffset,
      }),
      context.selection,
    )

    return { label: 'delete-command-trigger-inline-buffer-span', ops }
  }

  /**
   * Builds operations to insert an emoji after the emojis trigger buffer is confirmed.
   * Returns `null` when the opener and query no longer match the document.
   */
  buildInsertEmojisAfterBufferConfirmOps(
    context: EditorContext,
    spec: {
      /** Block ID where the emojis trigger buffer was opened. */
      blockId: BlockId
      /** Node ID where the emojis trigger buffer was opened. */
      nodeId: NodeId
      /** Trigger offset where the emojis trigger buffer was opened. */
      triggerOffset: number
      /** Buffered query text after the opener. */
      bufferedText: string
      /** Character that opened the emojis trigger buffer. */
      character: string
      /** Emoji to insert in place of the opener and query. */
      emoji: string
    },
  ): BuilderOpsIntent | null {
    if (!isCursorSelection(context.selection)) {
      return null
    }

    const { state } = context
    const { blockId, nodeId, triggerOffset, character, bufferedText, emoji } =
      spec

    const block = getBlockWithInlineContent(state, blockId)
    const found = findNodeInBlockWithInlineContent(block, nodeId)

    if (!found || !isTextNode(found.node)) {
      return null
    }

    const { node } = found

    const opener = node.text.slice(
      triggerOffset,
      triggerOffset + character.length,
    )

    if (opener !== character) {
      return null
    }

    const qLen = character.length + bufferedText.length
    const query = node.text.slice(triggerOffset, triggerOffset + qLen)

    if (query !== character + bufferedText) {
      return null
    }

    let ops: Operation[] = [
      {
        __type: 'delete_text',
        blockId: block.id,
        length: qLen,
        nodeId: node.id,
        offset: triggerOffset,
        snapshot: { text: query },
      },
      {
        __type: 'insert_text',
        blockId: block.id,
        nodeId: node.id,
        offset: triggerOffset,
        text: emoji,
      },
    ]

    ops = withTrailingSelectionOp(
      ops,
      createCursor({
        blockId: block.id,
        nodeId: node.id,
        offset: triggerOffset + emoji.length,
      }),
      context.selection,
    )

    return { label: 'confirm-emojis-trigger-inline-buffer', ops }
  }

  /** Builds operations to delete content. */
  buildDeleteContentOps(context: EditorContext): BuilderOpsIntent | null {
    return this.#deleteContentOpsBuilder.build(context)
  }

  /** Builds operations to delete content forward. */
  buildDeleteContentForwardOps(
    context: EditorContext,
  ): BuilderOpsIntent | null {
    return this.#deleteContentForwardOpsBuilder.build(context)
  }

  /** Builds operations when user presses `Enter` key as a hard break. */
  buildHardBreakOps(context: EditorContext): BuilderOpsIntent | null {
    return this.#hardBreakOpsBuilder.build(context)
  }

  /** Builds operations when user presses `shift+Enter` key as a soft break. */
  buildSoftBreakOps(context: EditorContext): BuilderOpsIntent | null {
    return this.#softBreakOpsBuilder.build(context)
  }

  /**
   * Builds operations for a pasted plain text. Blank lines are dropped.
   *
   *  - A single unformatted line is inserted at the caret and inherits its marks.
   *  - Otherwise the text is pasted as a {@link DocumentSlice}.
   */
  buildPlainTextPasteOps(
    context: EditorContext,
    /** Plain text data to paste. */
    data: TextPlainData,
    opts: {
      /** Whether markdown is interpreted. */
      readonly markdown: boolean
    },
  ): BuilderOpsIntent | null {
    const lines = splitPlainText(data.text).filter(
      (line) => line.trim().length > 0,
    )
    const slice = createDocumentSliceFromPlainTextLines(lines, {
      autolink: this.#autolinkEnabled,
      initialMetadata: this.#initialMetadata,
      markdown: opts.markdown,
    })

    if (slice.blocks.length === 0 || isUnformattedDocumentSlice(slice)) {
      return this.#pastePlainTextOpsBuilder.build(context, {
        data: { ...data, text: lines[0] ?? data.text },
      })
    }

    const [intent] = this.#buildPasteSliceOps(context, slice) ?? [null]
    return intent
  }

  /** Applies ops to a draft context, so follow-up ops are built against the post-apply document. */
  #applyDraftOps(
    context: EditorContext,
    ops: readonly Operation[],
  ): EditorContext {
    return ops.reduce(
      (draft, op) => this.#opsRuntime.applyOp(draft, op),
      context,
    )
  }

  /**
   * Builds operations to paste the {@link DocumentSlice} of {@link DactyloData} at the selection.
   *
   * Returns the intent and the pasted mentions.
   */
  buildPasteDocumentSliceOps(
    context: EditorContext,
    /** Dactylo data holding the document slice to paste. */
    data: DactyloData,
  ): [BuilderOpsIntent, PastedMention[]] | null {
    return this.#buildPasteSliceOps(
      context,
      createDocumentSliceFromJson(data.data, this.#initialMetadata),
    )
  }

  /**
   * Builds operations to paste a {@link DocumentSlice} at the selection.
   *
   * A range selection is deleted first, as when typing over it, then the slice is pasted
   * at the resulting caret. Numbered lists are re-indexed after the paste.
   *
   * Returns the intent and the pasted mentions.
   */
  #buildPasteSliceOps(
    context: EditorContext,
    slice: DocumentSlice,
  ): [BuilderOpsIntent, PastedMention[]] | null {
    const { selection } = context
    if (!isSelectionActive(selection)) {
      return null
    }

    const deleteIntent = isRangeSelection(selection)
      ? this.buildDeleteContentOps(context)
      : null
    if (isRangeSelection(selection) && deleteIntent === null) {
      return null
    }

    const deleteOps = deleteIntent?.ops ?? []
    const draft = this.#applyDraftOps(context, deleteOps)

    const pasted = buildPasteDocumentSliceOpsAtCaret(
      draft.state,
      slice,
      resolvePasteDocumentSliceCaret(draft),
      this.#initialMetadata,
    )

    const reindexOps = buildReindexNumberedListItemsOps(
      this.#applyDraftOps(draft, pasted.ops).state,
    )

    /** Only one trailing selection op: undo must restore the selection from before the paste. */
    const ops = [
      ...deleteOps.filter((op) => op.__type !== 'set_selection'),
      ...pasted.ops,
      ...reindexOps,
    ]

    return [
      {
        label: 'paste-document-slice',
        ops: withTrailingSelectionOp(ops, pasted.next, selection),
      },
      pasted.mentions,
    ]
  }

  /** Builds ops to exit an inline code run by inserting a trailing space. */
  buildExitCodeMarkOps(context: EditorContext): BuilderOpsIntent | null {
    return this.#exitCodeMarkOpsBuilder.build(context)
  }

  // --- Discussions operations ───────────────────────────────────────

  /** Builds operations to add a discussion to a set of {@link DiscussableInlineNode}. */
  buildAddDiscussionOps(
    context: EditorContext,
    input: AddDiscussionInput,
  ): [BuilderOpsIntent, NodeId[]] | null {
    const intent = this.#addDiscussionOpsBuilder.build(context, input)
    if (intent === null) {
      return null
    }

    const ids: NodeId[] = []
    for (const op of intent.ops) {
      if (op.__type === 'split_text') {
        ids.push(op.middle.id)
      } else if (op.__type === 'update_inline_node') {
        ids.push(op.patch.id)
      }
    }

    return [intent, ids]
  }

  /** Builds operations to patch a discussion by id across all of its anchors. */
  buildPatchDiscussionOps(
    context: EditorContext,
    input: {
      id: string
      resolved?: boolean
      data?: IDD
      pushToHistory?: boolean
    },
  ): BuilderOpsIntent | null {
    const { id, resolved, data, pushToHistory } = input
    const nodes = collectMatchingDiscussableNodes(
      context.state,
      (d) => d.id === id,
    )

    const ops: Operation[] = []

    for (const { blockId, node } of nodes) {
      const next = node.discussions.map((discussion) => {
        if (discussion.id !== id) {
          return discussion
        }

        return {
          ...discussion,
          data: data ?? discussion.data,
          resolved: resolved ?? discussion.resolved,
          updatedAt: new Date(),
        }
      })

      const op = buildUpdateDiscussableNodeOp(blockId, node, next)
      if (op) {
        ops.push(op)
      }
    }

    if (ops.length === 0) {
      return null
    }

    return {
      label: 'by-id',
      ops,
      ...(pushToHistory === true ? {} : { skipHistory: true }),
    }
  }

  /** Builds operations to remove a discussion by id and coalesce adjacent text nodes. */
  buildRemoveDiscussionOps(
    context: EditorContext,
    input: RemoveDiscussionInput,
  ): BuilderOpsIntent | null {
    return this.#removeDiscussionOpsBuilder.build(context, input)
  }

  // --- Selection operations ─────────────────────────────────────────

  /** builds operations to select all content. */
  buildSelectAllOps(context: EditorContext): BuilderOpsIntent | null {
    if (!isSelectionActive(context.selection)) {
      return null
    }

    // @todo: handle range selection later with a structured algorithm to select all blocks from a range.
    if (isRangeSelection(context.selection)) {
      warn('Select all from a range selection is not implemented yet.')
      return null
    }

    const { selection, state } = context
    const { anchor } = selection

    const block = getBlockWithInlineContent(state, anchor.blockId)
    const next = createRangeSelectingInlineContentInBlock(block)

    if (next === null) {
      return null
    }

    const ops: Operation[] = [
      {
        __type: 'set_selection',
        next,
        prev: selection,
      },
    ]

    return { label: 'select-all', ops }
  }

  /** Builds operations to set selection to end of last block in document order. */
  buildPutCursorSelectionAtDocumentEndOps(
    context: EditorContext,
  ): BuilderOpsIntent | null {
    const next = createCursorAtDocumentEnd(context.state)
    if (!next) {
      buildError(
        'Failed to create cursor selection at document end',
        'OperationsEngine/buildPutCursorSelectionAtDocumentEndOps',
      )
    }

    const prev = context.selection

    /** Skip if selection is already at document's end. */
    if (
      prev?.__type === 'cursor' &&
      prev.anchor.blockId === next.anchor.blockId &&
      prev.anchor.nodeId === next.anchor.nodeId &&
      prev.anchor.offset === next.anchor.offset
    ) {
      return null
    }

    const ops: Operation[] = [
      {
        __type: 'set_selection',
        next,
        prev,
      },
    ]

    return { label: 'put-cursor-at-document-end', ops }
  }

  /** Builds operations to update selection. */
  buildUpdateSelectionOps(
    context: EditorContext,
    next: Selection | null,
  ): BuilderOpsIntent | null {
    /** Skip if next selection is equal to current selection. */
    if (areSelectionsEqual(context.selection, next)) {
      return null
    }

    const ops: Operation[] = [
      {
        __type: 'set_selection',
        next,
        prev: context.selection,
      },
    ]

    return { label: 'update', ops }
  }

  /** Builds operations to clear selection. */
  buildClearSelectionOps(context: EditorContext): BuilderOpsIntent | null {
    const { selection } = context

    /** Skip if selection is already set to `null`. */
    if (!selection) {
      return null
    }

    // @todo: handle clear selection on all blocks.
    const ops: Operation[] = [
      {
        __type: 'set_selection',
        next: null,
        prev: selection,
      },
    ]

    return { label: 'clear', ops }
  }

  /**
   * Builds operations to put the caret at the end of an inline-buffer span.
   * Returns `null` when the opener and query no longer match the document.
   */
  buildPutCursorAfterInlineBufferOps(
    context: EditorContext,
    spec: {
      /** Block ID where the inline buffer was opened. */
      blockId: BlockId
      /** Node ID where the inline buffer was opened. */
      nodeId: NodeId
      /** Offset inside the {@link TextNode} where the opener is located. */
      triggerOffset: number
      /** Buffered query text after the opener. */
      bufferedText: string
      /** Character that opened the inline buffer. */
      character: string
    },
  ): BuilderOpsIntent | null {
    const { state } = context
    const { blockId, nodeId, triggerOffset, bufferedText, character } = spec

    const block = state.blocks.get(blockId)
    if (!block || !isBlockWithInlineContent(block)) {
      return null
    }

    const found = findNodeInBlockWithInlineContent(block, nodeId)
    if (!found || !isTextNode(found.node)) {
      return null
    }

    const { node } = found
    const opener = node.text.slice(
      triggerOffset,
      triggerOffset + character.length,
    )

    if (opener !== character) {
      return null
    }

    const qLen = character.length + bufferedText.length
    const query = node.text.slice(triggerOffset, triggerOffset + qLen)

    if (query !== character + bufferedText) {
      return null
    }

    const ops: Operation[] = [
      {
        __type: 'set_selection',
        next: createCursor({
          blockId: block.id,
          nodeId: node.id,
          offset: triggerOffset + qLen,
        }),
        prev: context.selection,
      },
    ]

    return { label: 'put-cursor-after-inline-buffer', ops }
  }

  // --- Blocks operations ─────────────────────────────────────────---

  /**
   * Builds operations to reindex numbered-list markers after a move.
   * `context` must already reflect the post-move document.
   */
  buildReindexNumberedListAfterMoveOps(
    context: EditorContext,
    movedBlockId: BlockId,
  ): BuilderOpsIntent | null {
    const ops = buildReindexNumberedListRunsOps(context.state, movedBlockId)
    if (ops.length === 0) {
      return null
    }

    return { label: 'reindex-numbered-list-markers', ops }
  }

  /** Builds operations to insert a {@link Block} according to the given specification and position. */
  buildInsertBlockOps(
    context: EditorContext,
    spec: InsertBlockSpec,
    pos?: InsertOrMoveBlockPosition,
  ): [BuilderOpsIntent, BlockId, MentionNode[] | null] | null {
    const { state, selection } = context

    /** Do not insert if `pos` isn't given or selection is not active. */
    if (pos === undefined && !isSelectionActive(selection)) {
      warn(
        'Cannot insert paragraph block without a given insert position or an active selection.',
      )
      return null
    }

    const finalPos: InsertOrMoveBlockPosition =
      pos ??
      (isSelectionActive(selection)
        ? {
            blockId: isCursorSelection(selection)
              ? selection.anchor.blockId
              : selection.focus.blockId,
            type: 'after',
          }
        : { type: 'end' })

    const posKey = computeInsertBlockPosKey(state, finalPos)
    const afterBlockId = resolveInsertAfterBlockId(state, finalPos)

    const insertedText = createTextNode({
      metadata: this.#initialMetadata.text,
      text: '',
    })

    let content: InlineNode[] = [insertedText]
    let lastNode: InlineNode = insertedText
    let offset = 0

    if (spec.content !== undefined) {
      validateInlineContent(spec.content, {
        hint: 'OperationsEngine/buildInsertBlockOps',
      })

      const contentFromInsert = createInlineContentFromJsonInput(spec.content, {
        initialMetadata: this.#initialMetadata,
      })

      const last = contentFromInsert[contentFromInsert.length - 1]
      if (last !== undefined) {
        content = [...contentFromInsert]

        /** If the last node is an editable text node, use its text length as the offset. */
        if (isInlineNodeWithEditableText(last)) {
          offset = getInlineNodeTextLength(last)
          lastNode = last
        }
        /** Otherwise, we create a new text node and set the offset to 0. */
        else {
          lastNode = createTextNode({
            metadata: this.#initialMetadata.text,
            text: '',
          })

          content.push(lastNode)
          offset = 0
        }
      }
    }

    const mentions: MentionNode[] = []
    for (const inlineNode of content) {
      if (isMentionNode(inlineNode)) {
        mentions.push(inlineNode)
      }
    }

    const { type } = spec
    switch (type) {
      case 'paragraph': {
        const paragraph = createParagraphBlock({
          content,
          metadata: spec.metadata ?? this.#initialMetadata.paragraph,
          posKey,
        })

        const ops: Operation[] = [
          {
            __type: 'insert_block',
            afterBlockId,
            block: paragraph,
          },
          {
            __type: 'set_selection',
            next: createCursor({
              blockId: paragraph.id,
              nodeId: lastNode.id,
              offset,
            }),
            prev: selection,
          },
        ]

        return [{ label: 'insert-paragraph', ops }, paragraph.id, mentions]
      }
      case 'quote': {
        const quote = createQuoteBlock({
          content,
          metadata: spec.metadata ?? this.#initialMetadata.quote,
          posKey,
        })

        const ops: Operation[] = [
          {
            __type: 'insert_block',
            afterBlockId,
            block: quote,
          },
          {
            __type: 'set_selection',
            next: createCursor({
              blockId: quote.id,
              nodeId: lastNode.id,
              offset,
            }),
            prev: selection,
          },
        ]

        return [{ label: 'insert-quote', ops }, quote.id, mentions]
      }
      case 'heading': {
        const heading = createHeadingBlock({
          content,
          level: spec.level,
          metadata: spec.metadata ?? this.#initialMetadata.heading,
          posKey,
        })

        const ops: Operation[] = [
          {
            __type: 'insert_block',
            afterBlockId,
            block: heading,
          },
          {
            __type: 'set_selection',
            next: createCursor({
              blockId: heading.id,
              nodeId: lastNode.id,
              offset,
            }),
            prev: selection,
          },
        ]

        return [{ label: 'insert-heading', ops }, heading.id, mentions]
      }
      case 'bullet_list_item': {
        const bulletListItem = createBulletListItemBlock({
          content,
          metadata: spec.metadata ?? this.#initialMetadata.bulletedList,
          posKey,
        })

        const ops: Operation[] = [
          {
            __type: 'insert_block',
            afterBlockId,
            block: bulletListItem,
          },
          {
            __type: 'set_selection',
            next: createCursor({
              blockId: bulletListItem.id,
              nodeId: lastNode.id,
              offset,
            }),
            prev: selection,
          },
        ]

        return [
          { label: 'insert-bullet-list-item', ops },
          bulletListItem.id,
          mentions,
        ]
      }
      case 'numbered_list_item': {
        const variant = spec.variant ?? 'default'
        const numberedListItem = createNumberedListItemBlock({
          content,
          markerNumbering: resolveMarkerNumberingForInsert(
            state,
            afterBlockId,
            variant,
          ),
          metadata: spec.metadata ?? this.#initialMetadata.numberedList,
          posKey,
          variant,
        })

        const ops: Operation[] = [
          {
            __type: 'insert_block',
            afterBlockId,
            block: numberedListItem,
          },
          ...buildReindexNumberedListSuffixOps(state, afterBlockId, {
            kind: 'continue',
            markerNumbering: numberedListItem.markerNumbering,
            variant,
          }),
          {
            __type: 'set_selection',
            next: createCursor({
              blockId: numberedListItem.id,
              nodeId: lastNode.id,
              offset,
            }),
            prev: selection,
          },
        ]

        return [
          { label: 'insert-numbered-list-item', ops },
          numberedListItem.id,
          mentions,
        ]
      }
      case 'checkbox_list_item': {
        const checkboxListItem = createCheckboxListItemBlock({
          checked: spec.checked,
          content,
          metadata: spec.metadata ?? this.#initialMetadata.checkboxList,
          posKey,
        })

        const ops: Operation[] = [
          {
            __type: 'insert_block',
            afterBlockId,
            block: checkboxListItem,
          },
          {
            __type: 'set_selection',
            next: createCursor({
              blockId: checkboxListItem.id,
              nodeId: lastNode.id,
              offset,
            }),
            prev: selection,
          },
        ]

        return [
          { label: 'insert-checkbox-list-item', ops },
          checkboxListItem.id,
          mentions,
        ]
      }
      case 'divider': {
        const divider = createDividerBlock({
          metadata: spec.metadata ?? this.#initialMetadata.divider,
          posKey,
        })

        const paragraph = createParagraphBlockAfter(
          divider,
          [
            /**
             * Invariant UX:
             * When inserting a divider block,
             * a {@link ParagraphBlock} is inserted right after it and
             * the selection is set inside it.
             */
            insertedText,
          ],
          this.#initialMetadata.paragraph,
        )

        const ops: Operation[] = [
          {
            __type: 'insert_block',
            afterBlockId,
            block: divider,
          },
          {
            __type: 'insert_block',
            afterBlockId: divider.id,
            block: paragraph,
          },
          {
            __type: 'set_selection',
            next: createCursor({
              blockId: paragraph.id,
              nodeId: insertedText.id,
              offset: 0,
            }),
            prev: selection,
          },
        ]

        return [{ label: 'insert-divider', ops }, divider.id, null]
      }
      default: {
        assertNever(type, { hint: 'OperationsEngine/buildInsertBlockOps' })
      }
    }
  }

  /** Builds operations to patch an existing {@link Block} in place. */
  buildPatchBlockOps(
    context: EditorContext,
    blockId: BlockId,
    spec: PatchBlockSpec,
  ): [BuilderOpsIntent, MentionNode[] | null] | null {
    const source = getBlock(context.state, blockId)

    const { type } = spec
    switch (type) {
      case 'paragraph': {
        if (!isParagraphBlock(source)) {
          patchOpsNoOpWarning(this.#debug, blockId, 'paragraph', source.__type)
          return null
        }

        const [content, mentions] = resolvePatchContent({
          source: [...source.content],
          patchJsonInput: spec.content,
          initialMetadata: this.#initialMetadata,
        })

        const ops: Operation[] = [
          {
            __type: 'update_block',
            patch: touchBlock({
              ...source,
              content,
              metadata: spec.metadata
                ? resolvePatchMetadata(
                    source.metadata,
                    spec.metadata.value,
                    spec.metadata.policy,
                  )
                : source.metadata,
            }),
            snapshot: source,
          },
        ]

        return [{ label: 'patch-paragraph', ops }, mentions]
      }
      case 'quote': {
        if (!isQuoteBlock(source)) {
          patchOpsNoOpWarning(this.#debug, blockId, 'quote', source.__type)
          return null
        }

        const [content, mentions] = resolvePatchContent({
          source: [...source.content],
          patchJsonInput: spec.content,
          initialMetadata: this.#initialMetadata,
        })

        const ops: Operation[] = [
          {
            __type: 'update_block',
            patch: touchBlock({
              ...source,
              content,
              metadata: spec.metadata
                ? resolvePatchMetadata(
                    source.metadata,
                    spec.metadata.value,
                    spec.metadata.policy,
                  )
                : source.metadata,
            }),
            snapshot: source,
          },
        ]

        return [{ label: 'patch-quote', ops }, mentions]
      }
      case 'heading': {
        if (!isHeadingBlock(source)) {
          patchOpsNoOpWarning(this.#debug, blockId, 'heading', source.__type)
          return null
        }

        const [content, mentions] = resolvePatchContent({
          source: [...source.content],
          patchJsonInput: spec.content,
          initialMetadata: this.#initialMetadata,
        })

        const ops: Operation[] = [
          {
            __type: 'update_block',
            patch: touchBlock({
              ...source,
              content,
              level: spec.level ?? source.level,
              metadata: spec.metadata
                ? resolvePatchMetadata(
                    source.metadata,
                    spec.metadata.value,
                    spec.metadata.policy,
                  )
                : source.metadata,
            }),
            snapshot: source,
          },
        ]

        return [{ label: 'patch-heading', ops }, mentions]
      }
      case 'bullet_list_item': {
        if (!isBulletListItemBlock(source)) {
          patchOpsNoOpWarning(
            this.#debug,
            blockId,
            'bullet_list_item',
            source.__type,
          )
          return null
        }

        const [content, mentions] = resolvePatchContent({
          source: [...source.content],
          patchJsonInput: spec.content,
          initialMetadata: this.#initialMetadata,
        })

        const ops: Operation[] = [
          {
            __type: 'update_block',
            patch: touchBlock({
              ...source,
              content,
              metadata: spec.metadata
                ? resolvePatchMetadata(
                    source.metadata,
                    spec.metadata.value,
                    spec.metadata.policy,
                  )
                : source.metadata,
            }),
            snapshot: source,
          },
        ]

        return [{ label: 'patch-bullet-list-item', ops }, mentions]
      }
      case 'numbered_list_item': {
        if (!isNumberedListItemBlock(source)) {
          patchOpsNoOpWarning(
            this.#debug,
            blockId,
            'numbered_list_item',
            source.__type,
          )
          return null
        }

        const [content, mentions] = resolvePatchContent({
          source: [...source.content],
          patchJsonInput: spec.content,
          initialMetadata: this.#initialMetadata,
        })

        const variant = spec.variant ?? source.variant
        const ordinal =
          parseMarkerNumbering(source.markerNumbering, source.variant) ?? 1
        const markerNumbering =
          variant === source.variant
            ? source.markerNumbering
            : formatMarkerNumbering(ordinal, variant)

        const ops: Operation[] = [
          {
            __type: 'update_block',
            patch: touchBlock({
              ...source,
              content,
              markerNumbering,
              metadata: spec.metadata
                ? resolvePatchMetadata(
                    source.metadata,
                    spec.metadata.value,
                    spec.metadata.policy,
                  )
                : source.metadata,
              variant,
            }),
            snapshot: source,
          },
        ]

        if (variant !== source.variant) {
          ops.push(
            ...buildReindexNumberedListSuffixOps(context.state, source.id, {
              kind: 'continue',
              markerNumbering,
              variant,
            }),
            ...buildReindexNumberedListSuffixOps(context.state, source.id, {
              kind: 'restart',
              variant: source.variant,
            }),
          )
        }

        return [{ label: 'patch-numbered-list-item', ops }, mentions]
      }
      case 'checkbox_list_item': {
        if (!isCheckboxListItemBlock(source)) {
          patchOpsNoOpWarning(
            this.#debug,
            blockId,
            'checkbox_list_item',
            source.__type,
          )
          return null
        }

        const [content, mentions] = resolvePatchContent({
          source: [...source.content],
          patchJsonInput: spec.content,
          initialMetadata: this.#initialMetadata,
        })

        const ops: Operation[] = [
          {
            __type: 'update_block',
            patch: touchBlock({
              ...source,
              checked: spec.checked ?? source.checked,
              content,
              metadata: spec.metadata
                ? resolvePatchMetadata(
                    source.metadata,
                    spec.metadata.value,
                    spec.metadata.policy,
                  )
                : source.metadata,
            }),
            snapshot: source,
          },
        ]

        return [{ label: 'patch-checkbox-list-item', ops }, mentions]
      }
      case 'divider': {
        if (!isDividerBlock(source)) {
          patchOpsNoOpWarning(this.#debug, blockId, 'divider', source.__type)
          return null
        }

        const ops: Operation[] = [
          {
            __type: 'update_block',
            patch: touchBlock({
              ...source,
              metadata: spec.metadata
                ? resolvePatchMetadata(
                    source.metadata,
                    spec.metadata.value,
                    spec.metadata.policy,
                  )
                : source.metadata,
            }),
            snapshot: source,
          },
        ]

        return [{ label: 'patch-divider', ops }, null]
      }
      default: {
        assertNever(type, { hint: 'OperationsEngine/buildPatchBlockOps' })
      }
    }
  }

  /** Builds operations to duplicate a {@link Block} by ID. */
  buildDuplicateBlockOps(
    context: EditorContext,
    blockId: BlockId,
  ): [BuilderOpsIntent, BlockId, MentionNode[] | null] | null {
    const { state, selection } = context
    const source = getBlock(state, blockId)

    const pos: InsertOrMoveBlockPosition = { blockId: source.id, type: 'after' }

    const posKey = computeInsertBlockPosKey(state, pos)
    const afterBlockId = resolveInsertAfterBlockId(state, pos)

    let clone = cloneBlock(source, posKey)
    if (isNumberedListItemBlock(source) && isNumberedListItemBlock(clone)) {
      clone = {
        ...clone,
        markerNumbering: markerNumberingAfterNeighbor(source, source.variant),
      }
    }

    const ops: Operation[] = [
      {
        __type: 'insert_block',
        afterBlockId,
        block: clone,
      },
    ]

    if (isNumberedListItemBlock(clone)) {
      ops.push(
        ...buildReindexNumberedListSuffixOps(state, source.id, {
          kind: 'continue',
          markerNumbering: clone.markerNumbering,
          variant: clone.variant,
        }),
      )
    }

    /**
     * Invariant UX:
     *  When duplicating a block with inline content,
     *  the selection is set at the end of the duplicated block.
     */
    if (isBlockWithInlineContent(clone)) {
      ops.push({
        __type: 'set_selection',
        next: cursorAtBlockEnd(clone.id, clone),
        prev: selection,
      })
    }

    let mentions: MentionNode[] | null = null
    if (isBlockWithInlineContent(clone)) {
      mentions = []
      for (const inlineNode of clone.content) {
        if (isMentionNode(inlineNode)) {
          mentions.push(inlineNode)
        }
      }
    }

    return [{ label: 'duplicate', ops }, clone.id, mentions]
  }

  /** Builds operations to move a {@link Block} by ID to a new document position. */
  buildMoveBlockOps(
    context: EditorContext,
    blockId: BlockId,
    pos: InsertOrMoveBlockPosition,
  ): BuilderOpsIntent | null {
    const { state } = context

    /**
     * Invariant UX:
     *  When the block is already at the destination,
     *  skip the move so history is not polluted with a posKey-only change.
     */
    if (isMoveBlockNoOp(state, blockId, pos)) {
      logOnceIf(
        this.#debug,
        `Skipping move of block ${blockId} because it is already at the destination.`,
        'OperationsEngine/buildMoveBlockOps',
      )
      return null
    }

    const posKey = computeInsertBlockPosKey(state, pos)
    const afterBlockId = resolveInsertAfterBlockId(state, pos)

    const ops: Operation[] = [
      {
        __type: 'move_block',
        afterBlockId,
        blockId,
        posKey,
      },
    ]

    return { label: 'move', ops }
  }

  /** Builds operations to mutate a {@link Block} type into another one by ID. */
  buildMutateBlockTypeOps(
    context: EditorContext,
    blockId: BlockId,
    spec: MutateBlockSpec,
  ): BuilderOpsIntent | null {
    const source = getBlock(context.state, blockId)

    if (!isBlockWithInlineContent(source)) {
      warnIf(
        this.#debug,
        `Cannot mutate block ${blockId} because source type is ${source.__type}`,
        'OperationsEngine/buildMutateBlockTypeOps',
      )
      return null
    }

    const { kind } = spec
    switch (kind) {
      case 'to_paragraph': {
        if (isParagraphBlock(source)) {
          mutateOpsNoOpWarning(this.#debug, blockId, 'paragraph')
          return null
        }

        const ops: Operation[] = [
          {
            __type: 'mutate_block_type',
            blockId: source.id,
            snapshot: source,
            spec: {
              kind: 'to_paragraph',
              metadata: spec.metadata ?? this.#initialMetadata.paragraph,
            },
          },
        ]

        if (isNumberedListItemBlock(source)) {
          ops.push(
            ...buildReindexAfterRemovedNumberedItemOps(context.state, source),
          )
        }

        return { label: 'mutate-paragraph', ops }
      }
      case 'to_quote': {
        if (isQuoteBlock(source)) {
          mutateOpsNoOpWarning(this.#debug, blockId, 'quote')
          return null
        }
        const ops: Operation[] = [
          {
            __type: 'mutate_block_type',
            blockId: source.id,
            snapshot: source,
            spec: {
              kind: 'to_quote',
              metadata: spec.metadata ?? this.#initialMetadata.quote,
            },
          },
        ]

        if (isNumberedListItemBlock(source)) {
          ops.push(
            ...buildReindexAfterRemovedNumberedItemOps(context.state, source),
          )
        }

        return { label: 'mutate-quote', ops }
      }
      case 'to_heading': {
        if (isHeadingBlock(source)) {
          mutateOpsNoOpWarning(this.#debug, blockId, 'heading')
          return null
        }
        const ops: Operation[] = [
          {
            __type: 'mutate_block_type',
            blockId: source.id,
            snapshot: source,
            spec: {
              kind: 'to_heading',
              level: spec.level,
              metadata: spec.metadata ?? this.#initialMetadata.heading,
            },
          },
        ]

        if (isNumberedListItemBlock(source)) {
          ops.push(
            ...buildReindexAfterRemovedNumberedItemOps(context.state, source),
          )
        }

        return { label: 'mutate-heading', ops }
      }
      case 'to_bullet_list_item': {
        if (isBulletListItemBlock(source)) {
          mutateOpsNoOpWarning(this.#debug, blockId, 'bullet_list_item')
          return null
        }

        const ops: Operation[] = [
          {
            __type: 'mutate_block_type',
            blockId: source.id,
            snapshot: source,
            spec: {
              kind: 'to_bullet_list_item',
              metadata: spec.metadata ?? this.#initialMetadata.bulletedList,
            },
          },
        ]

        if (isNumberedListItemBlock(source)) {
          ops.push(
            ...buildReindexAfterRemovedNumberedItemOps(context.state, source),
          )
        }

        return { label: 'mutate-bullet-list-item', ops }
      }
      case 'to_numbered_list_item': {
        if (
          isNumberedListItemBlock(source) &&
          source.variant === spec.variant
        ) {
          mutateOpsNoOpWarning(
            this.#debug,
            blockId,
            'numbered_list_item',
            `using same variant '${source.variant}'`,
          )
          return null
        }

        const variant = spec.variant ?? 'default'
        const { prev } = getBlockNeighbors(context.state, source.id)
        const markerNumbering = resolveMarkerNumberingForInsert(
          context.state,
          prev,
          variant,
        )

        const ops: Operation[] = [
          {
            __type: 'mutate_block_type',
            blockId: source.id,
            snapshot: source,
            spec: {
              kind: 'to_numbered_list_item',
              markerNumbering,
              metadata: spec.metadata ?? this.#initialMetadata.numberedList,
              variant,
            },
          },
          ...buildReindexNumberedListSuffixOps(context.state, source.id, {
            kind: 'continue',
            markerNumbering,
            variant,
          }),
        ]

        if (isNumberedListItemBlock(source) && source.variant !== variant) {
          ops.push(
            ...buildReindexNumberedListSuffixOps(context.state, source.id, {
              kind: 'restart',
              variant: source.variant,
            }),
          )
        }

        return { label: 'mutate-numbered-list-item', ops }
      }
      case 'to_checkbox_list_item': {
        if (isCheckboxListItemBlock(source)) {
          mutateOpsNoOpWarning(this.#debug, blockId, 'checkbox_list_item')
          return null
        }

        const ops: Operation[] = [
          {
            __type: 'mutate_block_type',
            blockId: source.id,
            snapshot: source,
            spec: {
              checked: spec.checked,
              kind: 'to_checkbox_list_item',
              metadata: spec.metadata ?? this.#initialMetadata.checkboxList,
            },
          },
        ]

        if (isNumberedListItemBlock(source)) {
          ops.push(
            ...buildReindexAfterRemovedNumberedItemOps(context.state, source),
          )
        }

        return { label: 'mutate-checkbox-list-item', ops }
      }
      default: {
        assertNever(kind, {
          hint: 'OperationsEngine/buildMutateBlockTypeOps',
        })
      }
    }
  }

  /** Builds operations to delete a {@link Block} by ID. */
  buildDeleteBlockOps(
    context: EditorContext,
    blockId: BlockId,
  ): BuilderOpsIntent | null {
    const { state, selection } = context
    // @todo: improve by creating am invariant checker
    const block = getBlock(state, blockId)
    const idx = getBlockIndex(state, blockId)
    const isEmpty = isBlockWithInlineContentEmpty(state, blockId)

    /**
     * Invariant UX:
     *  - When block is the only one in document,
     *  - When block is empty.
     * Then skip deletion because document must have at least one block.
     */
    if (idx === 0 && isEmpty) {
      logOnceIf(
        this.#debug,
        `Skipping deletion of block ${blockId} because it is the first empty block.`,
        'OperationsEngine/buildDeleteBlockOps',
      )
      return null
    }

    let afterBlockId: BlockId | null = null
    if (idx > 0) {
      afterBlockId = state.blockOrderById[idx - 1] ?? null
    }

    const ops: Operation[] = [
      {
        __type: 'delete_block',
        afterBlockId,
        blockId,
        snapshot: block,
      },
    ]

    if (isNumberedListItemBlock(block)) {
      ops.push(...buildReindexAfterRemovedNumberedItemOps(state, block))
    }

    ops.push(
      /**
       * Invariant UX:
       * Assuming after a block deletion we can't predict where
       * the selection should focus on.
       */
      {
        __type: 'set_selection',
        next: null,
        prev: selection,
      },
    )

    return { label: 'delete', ops }
  }

  // --- Inline nodes operations ───────────────────────────────────---

  /** Builds operations to insert a text (char, replacement or emoji). */
  buildInsertTextOps(
    context: EditorContext,
    text: string,
  ): BuilderOpsIntent | null {
    return this.#insertTextOpsBuilder.build(context, {
      text,
    })
  }

  /**
   * Builds operations to insert text at a given editable-text node offset.
   * Returns `null` when the target cannot receive the text.
   */
  buildInsertTextAtOps(
    context: EditorContext,
    opts: {
      blockId: BlockId
      nodeId: NodeId
      offset: number
      text: string
    },
  ): BuilderOpsIntent | null {
    const { blockId, nodeId, offset, text } = opts

    if (text.length === 0) {
      return null
    }

    const block = context.state.blocks.get(blockId)
    if (!block || !isBlockWithInlineContent(block)) {
      warnIf(
        this.#debug,
        `Cannot insert text into block ${blockId} because it is missing or has no inline content.`,
        'OperationsEngine/buildInsertTextAtOps',
      )
      return null
    }

    const found = findNodeInBlockWithInlineContent(block, nodeId)
    if (!found || !isInlineNodeWithEditableText(found.node)) {
      warnIf(
        this.#debug,
        `Cannot insert text into node ${nodeId} because it is missing or not an editable-text node.`,
        'OperationsEngine/buildInsertTextAtOps',
      )
      return null
    }

    if (offset < 0 || offset > found.node.text.length) {
      warnIf(
        this.#debug,
        `Cannot insert text at offset ${offset} in node ${nodeId}.`,
        'OperationsEngine/buildInsertTextAtOps',
      )
      return null
    }

    return {
      label: 'insert-text',
      ops: buildCursorInsertTextOps(
        { blockId, nodeId, offset },
        context.selection,
        text,
      ),
    }
  }

  /**
   * Builds operations to isolate a text run.
   *
   */
  buildIsolateTextOps(
    context: EditorContext,
    input: IsolateTextOpsInput,
  ): [BuilderOpsIntent, NodeId[]] | null {
    const intent = this.#isolateTextOpsBuilder.build(context, input)
    if (intent === null) {
      return null
    }

    const ids: NodeId[] = []
    for (const op of intent.ops) {
      if (op.__type === 'split_text') {
        ids.push(op.middle.id)
      } else if (op.__type === 'update_inline_node') {
        ids.push(op.patch.id)
      }
    }

    return [intent, ids]
  }

  /**
   * Builds operations to insert an {@link InlineNode} from a spec.
   *
   * Returns a tuple containing the operations, the created node id, and
   * created {@link MentionNode}s grouped by block id.
   */
  buildInsertInlineNodeOps(
    context: EditorContext,
    input: InsertInlineNodeOpsInput,
  ):
    | [
        BuilderOpsIntent,
        NodeId,
        { blockId: BlockId; mentions: MentionNode[] }[],
      ]
    | null {
    const result = this.#insertInlineNodeOpsBuilder.buildInsert(context, input)

    if (result === null) {
      return null
    }

    return [result.intent, result.nodeId, result.mentionGroups]
  }

  /**
   * Builds operations to patch an existing {@link InlineNode} in place.
   * Returns `null` when the target is missing or the spec type does not match.
   */
  buildPatchInlineNodeOps(
    context: EditorContext,
    blockId: BlockId,
    nodeId: NodeId,
    spec: PatchInlineNodeSpec,
  ): BuilderOpsIntent | null {
    const block = getBlockWithInlineContent(context.state, blockId)
    const found = findNodeInBlockWithInlineContent(block, nodeId)

    if (!found) {
      return null
    }

    const { node } = found

    const { type } = spec
    switch (type) {
      case 'text': {
        if (!isTextNode(node)) {
          patchInlineNodeOpsNoOpWarning(
            this.#debug,
            block.id,
            found.node.id,
            'text',
            found.node.__type,
          )
          return null
        }

        const patch = touchInlineNode({
          ...node,
          marks: spec.marks ? { ...node.marks, ...spec.marks } : node.marks,
          metadata: spec.metadata
            ? resolvePatchMetadata(
                node.metadata,
                spec.metadata.value,
                spec.metadata.policy,
              )
            : node.metadata,
          text: spec.text ? sanitizeText(spec.text) : node.text,
        })

        const ops: Operation[] = [
          {
            __type: 'update_inline_node',
            blockId: block.id,
            patch,
            snapshot: node,
          },
        ]

        const nextSelection = clampSelectionIntoInlineNode(
          context.selection,
          block.id,
          patch,
        )

        if (!areSelectionsEqual(context.selection, nextSelection)) {
          return {
            label: 'patch-text',
            ops: withTrailingSelectionOp(ops, nextSelection, context.selection),
          }
        }

        return { label: 'patch-text', ops }
      }
      case 'link': {
        if (!isLinkNode(node)) {
          patchInlineNodeOpsNoOpWarning(
            this.#debug,
            block.id,
            found.node.id,
            'link',
            found.node.__type,
          )
          return null
        }

        const patch = touchInlineNode({
          ...node,
          marks: spec.marks ? { ...node.marks, ...spec.marks } : node.marks,
          metadata: spec.metadata
            ? resolvePatchMetadata(
                node.metadata,
                spec.metadata.value,
                spec.metadata.policy,
              )
            : node.metadata,
          text: spec.text ? sanitizeText(spec.text) : node.text,
          url: spec.url
            ? {
                href: sanitizeLinkHref(spec.url.href),
                title: sanitizeText(spec.url.title),
              }
            : node.url,
        })

        const ops: Operation[] = [
          {
            __type: 'update_inline_node',
            blockId: block.id,
            patch,
            snapshot: node,
          },
        ]

        const nextSelection = clampSelectionIntoInlineNode(
          context.selection,
          block.id,
          patch,
        )

        if (!areSelectionsEqual(context.selection, nextSelection)) {
          return {
            label: 'patch-link',
            ops: withTrailingSelectionOp(ops, nextSelection, context.selection),
          }
        }

        return { label: 'patch-link', ops }
      }
      case 'mention': {
        if (!isMentionNode(node)) {
          patchInlineNodeOpsNoOpWarning(
            this.#debug,
            block.id,
            found.node.id,
            'mention',
            found.node.__type,
          )
          return null
        }

        const patch = touchInlineNode({
          ...node,
          entity: spec.entity ?? node.entity,
          metadata: spec.metadata
            ? resolvePatchMetadata(
                node.metadata,
                spec.metadata.value,
                spec.metadata.policy,
              )
            : node.metadata,
        })

        const ops: Operation[] = [
          {
            __type: 'update_inline_node',
            blockId: block.id,
            patch,
            snapshot: node,
          },
        ]

        const nextSelection = clampSelectionIntoInlineNode(
          context.selection,
          block.id,
          patch,
        )

        if (!areSelectionsEqual(context.selection, nextSelection)) {
          return {
            label: 'patch-mention',
            ops: withTrailingSelectionOp(ops, nextSelection, context.selection),
          }
        }

        return { label: 'patch-mention', ops }
      }
      case 'line_break': {
        if (!isLineBreakNode(node)) {
          patchInlineNodeOpsNoOpWarning(
            this.#debug,
            block.id,
            found.node.id,
            'line_break',
            found.node.__type,
          )
          return null
        }

        const patch = touchInlineNode({
          ...node,
          metadata: spec.metadata
            ? resolvePatchMetadata(
                node.metadata,
                spec.metadata.value,
                spec.metadata.policy,
              )
            : node.metadata,
        })

        const ops: Operation[] = [
          {
            __type: 'update_inline_node',
            blockId: block.id,
            patch,
            snapshot: node,
          },
        ]

        const nextSelection = clampSelectionIntoInlineNode(
          context.selection,
          block.id,
          patch,
        )

        if (!areSelectionsEqual(context.selection, nextSelection)) {
          return {
            label: 'patch-line-break',
            ops: withTrailingSelectionOp(ops, nextSelection, context.selection),
          }
        }

        return { label: 'patch-line-break', ops }
      }
      default: {
        assertNever(type, {
          hint: 'OperationsEngine/buildPatchInlineNodeOps',
        })
      }
    }
  }

  /** Builds operations to delete an {@link InlineNode} by block and node IDs. */
  buildDeleteInlineNodeOps(
    context: EditorContext,
    input: DeleteInlineNodeOpsInput,
  ): BuilderOpsIntent | null {
    return this.#deleteInlineNodeOpsBuilder.build(context, input)
  }
}
