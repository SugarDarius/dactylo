import {
  cloneBlock,
  createParagraphBlock,
  isBlockWithInlineContent,
  isParagraphBlock,
} from './blocks'
import type { Block, BlockWithInlineContent, UnpositionedBlock } from './blocks'
import {
  DOCUMENT_SLICE_HTML_ATTRIBUTE,
  MARKDOWN_NON_HARD_LINE_BREAK_PATTERN,
} from './constants'
import {
  getBlockSelectionCoverageTopology,
  getInlineNodeSelectionCoverageTopologyInRange,
  normalizeRange,
} from './document'
import type { DocumentState } from './document'
import {
  createBlockFromJsonInput,
  documentJsonInputError,
  validateDocumentJsonInput,
} from './document-json-input'
import type { DocumentJsonInput } from './document-json-input'
import { serializeBlockToJson } from './document-json-output'
import {
  createBlockFromMarkdownInput,
  parseMarkdownStringToBlocksInput,
} from './document-markdown-input'
import {
  createTextNode,
  isDiscussableInlineNode,
  isInlineNodeWithEditableText,
  isTextNode,
} from './inline-nodes'
import type { InlineNode, MentionNode } from './inline-nodes'
import { createBaseMarks, isMarksEqual } from './marks'
import type { MarkKey, Marks } from './marks'
import type { OperationsBuilderInitialMetadata } from './operations-builder'
import { plainTextToEditableTextNodes } from './plain-text'
import { makeInitialPosition } from './position'
import { mentionsTextResolver } from './resolve-mentions-text'
import type { ResolveMentionsTextCallback } from './resolve-mentions-text'
import { sanitizeLinkHref } from './sanitize-link'
import type { RangeSelection } from './selection'
import { assertNever, isPlainObject } from './utils'

/**
 * Contiguous piece of a {@link DocumentState} copied from a {@link RangeSelection}.
 *
 * Open ends tell how the slice is pasted at a caret:
 * ```md
 * open    → the block was partially covered: its inline content merges into the block at the caret
 * closed  → the block was fully covered: it is pasted as a whole block
 * ```
 */
export interface DocumentSlice {
  /**
   * Covered blocks in document order, inline content trimmed to the range bounds.
   * They are unpositioned: their `posKey` is assigned when they're pasted.
   */
  readonly blocks: readonly UnpositionedBlock[]

  /** Whether the first block was partially covered by the range. */
  readonly openStart: boolean

  /** Whether the last block was partially covered by the range. */
  readonly openEnd: boolean
}

/** JSON wire format of a {@link DocumentSlice} transferred as `application/x-dactylo-data`. */
export interface DocumentSliceJson extends DocumentJsonInput {
  /** Whether the first block was partially covered by the range. */
  readonly openStart: boolean

  /** Whether the last block was partially covered by the range. */
  readonly openEnd: boolean
}

/** HTML tags wrapping a text run for each enabled mark, innermost first. */
const MARK_HTML_TAGS = [
  ['code', 'code'],
  ['subscript', 'sub'],
  ['superscript', 'sup'],
  ['strikethrough', 's'],
  ['underline', 'u'],
  ['italic', 'em'],
  ['bold', 'strong'],
] as const satisfies readonly (readonly [MarkKey, string])[]

/**
 * Trims a block inline content to the range bounds.
 * Inline discussions are stripped: they belong to the source document, not to the copied content.
 */
function sliceInlineContent(
  state: DocumentState,
  range: RangeSelection,
  block: BlockWithInlineContent,
): InlineNode[] {
  const content: InlineNode[] = []

  for (const node of block.content) {
    const coverage = getInlineNodeSelectionCoverageTopologyInRange(
      state,
      range,
      block.id,
      node,
    )
    if (coverage === null) {
      continue
    }

    const kept = isDiscussableInlineNode(node)
      ? { ...node, discussions: [] }
      : node

    if (coverage === 'total' || !isInlineNodeWithEditableText(kept)) {
      content.push(kept)
      continue
    }

    const from = node.id === range.anchor.nodeId ? range.anchor.offset : 0
    const to = node.id === range.focus.nodeId ? range.focus.offset : undefined
    content.push({ ...kept, text: kept.text.slice(from, to) })
  }

  return content
}

/**
 * Slices the blocks covered by a {@link RangeSelection}.
 * Returns `null` when the range covers nothing.
 */
export function sliceDocumentRange(
  state: DocumentState,
  selection: RangeSelection,
): DocumentSlice | null {
  const range = normalizeRange(state, selection)
  const order = state.blockOrderById

  const startBi = order.indexOf(range.anchor.blockId)
  const endBi = order.indexOf(range.focus.blockId)
  if (startBi === -1 || endBi === -1) {
    return null
  }

  const blocks: UnpositionedBlock[] = []
  let openStart = false
  let openEnd = false

  for (const blockId of order.slice(startBi, endBi + 1)) {
    const block = state.blocks.get(blockId)
    if (!block) {
      continue
    }

    const coverage = getBlockSelectionCoverageTopology(range, state, blockId)
    if (coverage === null) {
      continue
    }

    openEnd = coverage === 'partial'
    if (blocks.length === 0) {
      openStart = openEnd
    }

    blocks.push(
      isBlockWithInlineContent(block)
        ? { ...block, content: sliceInlineContent(state, range, block) }
        : block,
    )
  }

  return blocks.length > 0 ? { blocks, openEnd, openStart } : null
}

/** Serializes a {@link DocumentSlice} to its {@link DocumentSliceJson} wire format. */
export function serializeDocumentSliceToJson(
  slice: DocumentSlice,
): DocumentSliceJson {
  return {
    blocks: slice.blocks.map((block) => serializeBlockToJson(block)),
    openEnd: slice.openEnd,
    openStart: slice.openStart,
  }
}

/**
 * Walks an unknown JSON payload and checks it matches {@link DocumentSliceJson}.
 * Throws a {@link DactyloError} when the shape is wrong.
 */
export function validateDocumentSliceJson(
  json: unknown,
): asserts json is DocumentSliceJson {
  validateDocumentJsonInput(json)

  if (
    !isPlainObject(json) ||
    typeof json.openStart !== 'boolean' ||
    typeof json.openEnd !== 'boolean'
  ) {
    documentJsonInputError(
      'Document slice JSON must contain `openStart` and `openEnd` booleans.',
      { json },
    )
  }
}

/**
 * Creates a {@link DocumentSlice} from its {@link DocumentSliceJson} wire format.
 *
 * Blocks and inline nodes are minted with a fresh identity and fresh dates:
 * pasted content is new content, like a duplicated block.
 */
export function createDocumentSliceFromJson(
  json: DocumentSliceJson,
  initialMetadata: OperationsBuilderInitialMetadata,
): DocumentSlice {
  // Blocks of a `DocumentSlice` are unpositioned, but `createBlockFromJsonInput` requires a `posKey`:
  // a fake initial one is passed, then dropped. The real one is assigned when the slice is pasted.
  const posKey = makeInitialPosition()

  return {
    blocks: json.blocks.map((jsonBlock) => {
      const { posKey: _posKey, ...block } = cloneBlock(
        createBlockFromJsonInput(jsonBlock, posKey, { initialMetadata }),
        posKey,
      )
      return block
    }),
    openEnd: json.openEnd,
    openStart: json.openStart,
  }
}

/** Transforms the links of non-code text nodes into link nodes. */
function autolinkInlineContent(
  content: readonly InlineNode[],
  initialMetadata: OperationsBuilderInitialMetadata,
): InlineNode[] {
  return content.flatMap((node) =>
    isTextNode(node) && node.text.length > 0 && !node.marks.code
      ? plainTextToEditableTextNodes(node.text, node.marks, initialMetadata)
      : node,
  )
}

/**
 * Creates a {@link DocumentSlice} from non-empty plain text lines.
 *
 * Each line is a block, except after a markdown hard line break.
 * Paragraph ends are open so they merge into the text at the caret, other blocks are pasted whole.
 */
export function createDocumentSliceFromPlainTextLines(
  lines: readonly string[],
  opts: {
    /** Whether links are transformed into link nodes. */
    readonly autolink: boolean

    /** Whether markdown is interpreted, otherwise each line is a paragraph. */
    readonly markdown: boolean

    readonly initialMetadata: OperationsBuilderInitialMetadata
  },
): DocumentSlice {
  const { autolink, markdown, initialMetadata } = opts

  /** Factories require a `posKey`: it's dropped as blocks of a slice are unpositioned. */
  const posKey = makeInitialPosition()

  const created: Block[] = markdown
    ? parseMarkdownStringToBlocksInput(
        lines
          .join('\n')
          .replaceAll(MARKDOWN_NON_HARD_LINE_BREAK_PATTERN, '\n\n'),
      ).map((input) =>
        createBlockFromMarkdownInput(input, posKey, { initialMetadata }),
      )
    : lines.map((text) =>
        createParagraphBlock({
          content: [createTextNode({ metadata: initialMetadata.text, text })],
          metadata: initialMetadata.paragraph,
          posKey,
        }),
      )

  const blocks = created.map(({ posKey: _posKey, ...block }) =>
    autolink && isBlockWithInlineContent(block)
      ? {
          ...block,
          content: autolinkInlineContent(block.content, initialMetadata),
        }
      : block,
  )

  return {
    blocks,
    openEnd: created.at(-1)?.__type === 'paragraph',
    openStart: created.at(0)?.__type === 'paragraph',
  }
}

/** Whether a {@link DocumentSlice} is a single paragraph without marks nor line breaks. */
export function isUnformattedDocumentSlice(slice: DocumentSlice): boolean {
  const [block, ...others] = slice.blocks
  if (!block || others.length > 0 || !isParagraphBlock(block)) {
    return false
  }

  const baseMarks = createBaseMarks()
  return block.content.every(
    (node) =>
      isInlineNodeWithEditableText(node) && isMarksEqual(node.marks, baseMarks),
  )
}

/** Resolves the text of a copied {@link MentionNode} for `text/plain` and `text/html`. */
export type DocumentSliceMentionText = (mention: MentionNode) => string

/**
 * Creates the {@link DocumentSliceMentionText} of a {@link DocumentSlice}.
 * `resolveText` is called once with the distinct entity ids of the slice,
 * unresolved mentions fall back to the mention character followed by the entity id.
 */
export function createDocumentSliceMentionText(
  slice: DocumentSlice,
  character: string,
  resolveText?: ResolveMentionsTextCallback,
): DocumentSliceMentionText {
  const texts = mentionsTextResolver(
    slice.blocks.flatMap((block) =>
      isBlockWithInlineContent(block) ? block.content : [],
    ),
    resolveText,
  )

  return ({ entity }) => texts[entity.id] ?? `${character}${entity.id}`
}

/** Serializes inline content to plain text. */
function serializeInlineContentToPlainText(
  content: readonly InlineNode[],
  mentionText: DocumentSliceMentionText,
): string {
  let text = ''

  for (const node of content) {
    const type = node.__type
    switch (type) {
      case 'text':
      case 'link': {
        text += node.text
        break
      }
      case 'line_break': {
        text += '\n'
        break
      }
      case 'mention': {
        text += mentionText(node)
        break
      }
      default: {
        assertNever(type, { hint: 'DocumentSlice/serializeToPlainText' })
      }
    }
  }

  return text
}

/**
 * Serializes a {@link DocumentSlice} to `text/plain`.
 * One line per block with inline content, dividers are skipped.
 */
export function serializeDocumentSliceToPlainText(
  slice: DocumentSlice,
  mentionText: DocumentSliceMentionText,
): string {
  return slice.blocks
    .filter(isBlockWithInlineContent)
    .map((block) =>
      serializeInlineContentToPlainText(block.content, mentionText),
    )
    .join('\n')
}

/** Escapes a string for an HTML text node or a quoted attribute value. */
function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/** Wraps an escaped HTML text run with the tags of its enabled marks. */
function wrapWithMarkTags(html: string, marks: Readonly<Marks>): string {
  return MARK_HTML_TAGS.reduce(
    (wrapped, [mark, tag]) =>
      marks[mark] ? `<${tag}>${wrapped}</${tag}>` : wrapped,
    html,
  )
}

/** Serializes inline content to semantic HTML. */
function serializeInlineContentToHtml(
  content: readonly InlineNode[],
  mentionText: DocumentSliceMentionText,
): string {
  let html = ''

  for (const node of content) {
    const type = node.__type
    switch (type) {
      case 'text': {
        html += wrapWithMarkTags(escapeHtml(node.text), node.marks)
        break
      }
      case 'link': {
        const href = escapeHtml(sanitizeLinkHref(node.url.href))
        const text = wrapWithMarkTags(escapeHtml(node.text), node.marks)
        html += `<a href="${href}" title="${escapeHtml(node.url.title)}" target="_blank" rel="noopener noreferrer">${text}</a>`
        break
      }
      case 'line_break': {
        html += '<br>'
        break
      }
      case 'mention': {
        html += `<span data-mention="${escapeHtml(node.entity.id)}">${escapeHtml(mentionText(node))}</span>`
        break
      }
      default: {
        assertNever(type, { hint: 'DocumentSlice/serializeToHtml' })
      }
    }
  }

  return html
}

/** Serializes a block to semantic HTML, without its list container. */
function serializeBlockToHtml(
  block: UnpositionedBlock,
  mentionText: DocumentSliceMentionText,
): string {
  const type = block.__type
  switch (type) {
    case 'divider': {
      return '<hr>'
    }
    case 'paragraph': {
      return `<p>${serializeInlineContentToHtml(block.content, mentionText)}</p>`
    }
    case 'heading': {
      return `<h${block.level}>${serializeInlineContentToHtml(block.content, mentionText)}</h${block.level}>`
    }
    case 'quote': {
      return `<blockquote>${serializeInlineContentToHtml(block.content, mentionText)}</blockquote>`
    }
    case 'bullet_list_item':
    case 'numbered_list_item': {
      return `<li>${serializeInlineContentToHtml(block.content, mentionText)}</li>`
    }
    case 'checkbox_list_item': {
      const checked = block.checked ? ' checked' : ''
      return `<li><input type="checkbox" disabled${checked}>${serializeInlineContentToHtml(block.content, mentionText)}</li>`
    }
    default: {
      assertNever(type, { hint: 'DocumentSlice/serializeBlockToHtml' })
    }
  }
}

/** List container tag of a block, or `null` when it's not a list item. */
function listTagOf(block: UnpositionedBlock): 'ul' | 'ol' | null {
  if (block.__type === 'numbered_list_item') {
    return 'ol'
  }

  return block.__type === 'bullet_list_item' ||
    block.__type === 'checkbox_list_item'
    ? 'ul'
    : null
}

/**
 * Serializes a {@link DocumentSlice} to semantic `text/html`.
 * Consecutive list items share one list container.
 *
 * The {@link DocumentSliceJson} is embedded in a {@link DOCUMENT_SLICE_HTML_ATTRIBUTE} attribute,
 * as some browsers (Safari) only expose custom MIME types to same-origin pages.
 */
export function serializeDocumentSliceToHtml(
  slice: DocumentSlice,
  json: string,
  mentionText: DocumentSliceMentionText,
): string {
  let html = ''
  let openList: 'ul' | 'ol' | null = null

  for (const block of slice.blocks) {
    const listTag = listTagOf(block)
    if (openList !== listTag) {
      html += `${openList ? `</${openList}>` : ''}${listTag ? `<${listTag}>` : ''}`
      openList = listTag
    }

    html += serializeBlockToHtml(block, mentionText)
  }

  html += openList ? `</${openList}>` : ''

  return `<div ${DOCUMENT_SLICE_HTML_ATTRIBUTE}="${escapeHtml(json)}">${html}</div>`
}
