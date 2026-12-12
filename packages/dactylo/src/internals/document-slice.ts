import { cloneBlock, isBlockWithInlineContent } from './blocks'
import type { Block, BlockWithInlineContent } from './blocks'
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
import {
  createDocumentJsonExportCache,
  serializeBlockToJson,
} from './document-json-output'
import {
  isDiscussableInlineNode,
  isInlineNodeWithEditableText,
} from './inline-nodes'
import type { InlineNode } from './inline-nodes'
import type { MarkKey, Marks } from './marks'
import type { OperationsBuilderInitialMetadata } from './operations-builder'
import { makeInitialPosition } from './position'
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
  /** Covered blocks in document order, inline content trimmed to the range bounds. */
  readonly blocks: readonly Block[]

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

/** HTML attribute carrying the {@link DocumentSliceJson} inside `text/html`. */
export const DOCUMENT_SLICE_HTML_ATTRIBUTE = 'data-dactylo' as const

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

  const blocks: Block[] = []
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
  const cache = createDocumentJsonExportCache()

  return {
    blocks: slice.blocks.map((block) => serializeBlockToJson(block, cache)),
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
 * `posKey`s are placeholders, assigned when the blocks are inserted.
 */
export function createDocumentSliceFromJson(
  json: DocumentSliceJson,
  initialMetadata: OperationsBuilderInitialMetadata,
): DocumentSlice {
  const posKey = makeInitialPosition()

  return {
    blocks: json.blocks.map((jsonBlock) =>
      cloneBlock(
        createBlockFromJsonInput(jsonBlock, posKey, { initialMetadata }),
        posKey,
      ),
    ),
    openEnd: json.openEnd,
    openStart: json.openStart,
  }
}

/** Serializes inline content to plain text. */
function serializeInlineContentToPlainText(
  content: readonly InlineNode[],
  mentionCharacter: string,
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
        text += `${mentionCharacter}${node.entity.id}`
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
  mentionCharacter: string,
): string {
  return slice.blocks
    .filter(isBlockWithInlineContent)
    .map((block) =>
      serializeInlineContentToPlainText(block.content, mentionCharacter),
    )
    .join('\n')
}

/** Escapes a string for an HTML text node or a double-quoted attribute value. */
function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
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
  mentionCharacter: string,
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
        html += `<a href="${href}" title="${escapeHtml(node.url.title)}">${text}</a>`
        break
      }
      case 'line_break': {
        html += '<br>'
        break
      }
      case 'mention': {
        const { id } = node.entity
        html += `<span data-mention="${escapeHtml(id)}">${escapeHtml(`${mentionCharacter}${id}`)}</span>`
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
function serializeBlockToHtml(block: Block, mentionCharacter: string): string {
  const type = block.__type
  switch (type) {
    case 'divider': {
      return '<hr>'
    }
    case 'paragraph': {
      return `<p>${serializeInlineContentToHtml(block.content, mentionCharacter)}</p>`
    }
    case 'heading': {
      return `<h${block.level}>${serializeInlineContentToHtml(block.content, mentionCharacter)}</h${block.level}>`
    }
    case 'quote': {
      return `<blockquote>${serializeInlineContentToHtml(block.content, mentionCharacter)}</blockquote>`
    }
    case 'bullet_list_item':
    case 'numbered_list_item': {
      return `<li>${serializeInlineContentToHtml(block.content, mentionCharacter)}</li>`
    }
    case 'checkbox_list_item': {
      const checked = block.checked ? ' checked' : ''
      return `<li><input type="checkbox" disabled${checked}>${serializeInlineContentToHtml(block.content, mentionCharacter)}</li>`
    }
    default: {
      assertNever(type, { hint: 'DocumentSlice/serializeBlockToHtml' })
    }
  }
}

/** List container tag of a block, or `null` when it's not a list item. */
function listTagOf(block: Block): 'ul' | 'ol' | null {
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
  mentionCharacter: string,
): string {
  let html = ''
  let openList: 'ul' | 'ol' | null = null

  for (const block of slice.blocks) {
    const listTag = listTagOf(block)
    if (openList !== listTag) {
      html += `${openList ? `</${openList}>` : ''}${listTag ? `<${listTag}>` : ''}`
      openList = listTag
    }

    html += serializeBlockToHtml(block, mentionCharacter)
  }

  html += openList ? `</${openList}>` : ''

  return `<div ${DOCUMENT_SLICE_HTML_ATTRIBUTE}="${escapeHtml(json)}">${html}</div>`
}
