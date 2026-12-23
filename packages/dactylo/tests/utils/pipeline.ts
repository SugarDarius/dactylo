import { expect, vi } from 'vitest'

import {
  isBulletListItemBlock,
  isCheckboxListItemBlock,
  isDividerBlock,
  isHeadingBlock,
  isNumberedListItemBlock,
  isParagraphBlock,
  isQuoteBlock,
} from '../../src/internals/blocks'
import type { Block, BlockWithInlineContent } from '../../src/internals/blocks'
import * as dactyloConsole from '../../src/internals/console'
import { DOM_ZERO_WIDTH_SPACE_UNICODE_CODEPOINT } from '../../src/internals/constants'
import {
  getBlock,
  getBlockWithInlineContent,
} from '../../src/internals/document'
import type { DocumentStatus } from '../../src/internals/document'
import type { DocumentJsonInput } from '../../src/internals/document-json-input'
import { paintTextForDOM } from '../../src/internals/dom'
import type { EditorContext } from '../../src/internals/editor-context'
import { DactyloError } from '../../src/internals/errors'
import { EventSource } from '../../src/internals/event-source'
import type { InlineNode } from '../../src/internals/inline-nodes'
import {
  isInlineNodeWithEditableText,
  isLinkNode,
  isTextNode,
} from '../../src/internals/inline-nodes'
import type { Marks } from '../../src/internals/marks'
import type { ResolveMentionsTextCallback } from '../../src/internals/resolve-mentions-text'
import {
  createCursor,
  createRange,
  cursorAtBlockEnd,
  cursorAtBlockStart,
} from '../../src/internals/selection'
import type { Selection, TextCursor } from '../../src/internals/selection'
import { TransactionPipeline } from '../../src/internals/transaction'
import type {
  DocumentErrorEvent,
  DocumentReadyEvent,
} from '../../src/internals/transaction'

/** Snapshot of a document used to assert undo restores structure, not timestamps. */
export interface DocumentSnapshot {
  readonly blocks: readonly SerializedBlock[]
  readonly selection: Selection | null
}

type SerializedBlock =
  | {
      readonly id: Block['id']
      readonly type: 'divider'
    }
  | {
      readonly content: readonly SerializedInline[]
      readonly id: Block['id']
      readonly level?: number
      readonly type: 'heading' | 'paragraph' | 'quote' | 'bullet_list_item'
    }
  | {
      readonly checked: boolean
      readonly content: readonly SerializedInline[]
      readonly id: Block['id']
      readonly type: 'checkbox_list_item'
    }
  | {
      readonly content: readonly SerializedInline[]
      readonly id: Block['id']
      readonly markerNumbering: string
      readonly type: 'numbered_list_item'
      readonly variant: 'default' | 'alpha' | 'roman'
    }

type SerializedInline = {
  readonly href?: string
  readonly id: InlineNode['id']
  readonly marks?: Marks
  readonly text?: string
  readonly type: InlineNode['__type']
}

/** Builds a pipeline with markdown on, mentions off, autolink off by default (stable typing). */
export function makePipeline(
  opts: {
    markdown?: boolean
    autolink?: boolean
    mentions?: boolean
    resolveMentionsText?: ResolveMentionsTextCallback
    initialContent?: DocumentJsonInput | string
  } = {},
): TransactionPipeline {
  return new TransactionPipeline({
    autolink: { enabled: opts.autolink ?? false },
    commandTrigger: {
      character: '/',
      enabled: false,
      abortOnConsecutiveSpaces: false,
    },
    debug: false,
    emojisTrigger: {
      abortOnConsecutiveSpaces: false,
      character: ':',
      enabled: false,
    },
    engine: { locales: 'en-US' },
    initialContent: opts.initialContent,
    markdown: { enabled: opts.markdown ?? true },
    mentions: {
      character: '@',
      enabled: opts.mentions ?? false,
      abortOnConsecutiveSpaces: false,
      resolveText: opts.resolveMentionsText,
    },
  })
}

function isDocumentStatus(event: unknown): event is DocumentStatus {
  return event === 'initializing' || event === 'ready' || event === 'error'
}

function isDocumentReadyEvent(event: unknown): event is DocumentReadyEvent {
  if (typeof event !== 'object' || event === null || !('durationMs' in event)) {
    return false
  }
  if ('error' in event) {
    return false
  }
  return typeof event.durationMs === 'number'
}

function isDocumentErrorEvent(event: unknown): event is DocumentErrorEvent {
  if (typeof event !== 'object' || event === null || !('durationMs' in event)) {
    return false
  }
  if (!('error' in event) || !(event.error instanceof DactyloError)) {
    return false
  }
  return typeof event.durationMs === 'number'
}

/**
 * Captures document status / ready / error payloads notified during `run`.
 *
 * Init events fire inside the constructor, so tests cannot subscribe in time.
 */
export function collectDocumentLifecycleNotifies(run: () => void): {
  readonly errors: DocumentErrorEvent[]
  readonly ready: DocumentReadyEvent[]
  readonly statuses: DocumentStatus[]
} {
  const spy = vi.spyOn(EventSource.prototype, 'notify')
  try {
    run()
    const payloads = spy.mock.calls.map(([event]) => event)
    return {
      errors: payloads.filter(isDocumentErrorEvent),
      ready: payloads.filter(isDocumentReadyEvent),
      statuses: payloads.filter(isDocumentStatus),
    }
  } finally {
    spy.mockRestore()
  }
}

/** Silences branded `error()` logs from init failures. */
export function silenceDactyloErrorLog(): () => void {
  const spy = vi.spyOn(dactyloConsole, 'error').mockImplementation(() => {
    /* expected init failure */
  })
  return () => {
    spy.mockRestore()
  }
}

/** Places the caret at the end of the document. */
export function focus(pipeline: TransactionPipeline): void {
  pipeline.putCursorSelectionAtDocumentEnd('user')
}

function serializeInline(node: InlineNode): SerializedInline {
  if (isTextNode(node)) {
    return { id: node.id, marks: node.marks, text: node.text, type: 'text' }
  }
  if (isLinkNode(node)) {
    return {
      href: node.url.href,
      id: node.id,
      marks: node.marks,
      text: node.text,
      type: 'link',
    }
  }
  return { id: node.id, type: node.__type }
}

function serializeBlock(block: Block): SerializedBlock {
  if (isDividerBlock(block)) {
    return { id: block.id, type: 'divider' }
  }

  if (isHeadingBlock(block)) {
    return {
      content: block.content.map(serializeInline),
      id: block.id,
      level: block.level,
      type: 'heading',
    }
  }

  if (isParagraphBlock(block)) {
    return {
      content: block.content.map(serializeInline),
      id: block.id,
      type: 'paragraph',
    }
  }

  if (isQuoteBlock(block)) {
    return {
      content: block.content.map(serializeInline),
      id: block.id,
      type: 'quote',
    }
  }

  if (isBulletListItemBlock(block)) {
    return {
      content: block.content.map(serializeInline),
      id: block.id,
      type: 'bullet_list_item',
    }
  }

  if (isCheckboxListItemBlock(block)) {
    return {
      checked: block.checked,
      content: block.content.map(serializeInline),
      id: block.id,
      type: 'checkbox_list_item',
    }
  }

  if (isNumberedListItemBlock(block)) {
    return {
      content: block.content.map(serializeInline),
      id: block.id,
      markerNumbering: block.markerNumbering,
      type: 'numbered_list_item',
      variant: block.variant,
    }
  }

  throw new Error(`Unsupported block type ${(block as Block).__type}`)
}

/** Structural snapshot of context (ids, text, marks, selection). */
export function snapshot(context: EditorContext): DocumentSnapshot {
  return {
    blocks: context.state.blockOrderById.map((id) => {
      const block = getBlock(context.state, id)
      return serializeBlock(block)
    }),
    selection: context.selection,
  }
}

/** Visible text per block, concatenated in document order. */
export function blockTexts(context: EditorContext): string[] {
  return context.state.blockOrderById.map((id) => {
    const block = getBlock(context.state, id)
    if (isDividerBlock(block)) {
      return ''
    }
    return block.content
      .map((node) => (isInlineNodeWithEditableText(node) ? node.text : ''))
      .join('')
  })
}

/** Inline block at `index` in document order. */
export function nthInlineBlock(
  context: EditorContext,
  index: number,
): BlockWithInlineContent {
  const id = context.state.blockOrderById[index]
  if (!id) {
    throw new Error(`Document has no block at index ${index}`)
  }
  return getBlockWithInlineContent(context.state, id)
}

/** First (and typically only) inline block. */
export function firstInlineBlock(
  context: EditorContext,
): BlockWithInlineContent {
  return nthInlineBlock(context, 0)
}

/** Caret at the start of an inline block. */
export function startOfBlock(block: BlockWithInlineContent): TextCursor {
  const cursor = cursorAtBlockStart(block.id, block)
  if (!cursor) {
    throw new Error(`Block ${block.id} has no start caret`)
  }
  return cursor.anchor
}

/** Caret at the end of an inline block. */
export function endOfBlock(block: BlockWithInlineContent): TextCursor {
  return cursorAtBlockEnd(block.id, block).anchor
}

/** Current collapsed caret, or throw. */
export function requireCursor(context: EditorContext): TextCursor {
  const { selection } = context
  if (selection?.__type !== 'cursor') {
    throw new Error('Expected a collapsed cursor selection')
  }
  return selection.anchor
}

function inputEvent(
  inputType: string,
  data?: string,
  dataTransfer: DataTransfer | null = null,
  isComposing = false,
  getTargetRanges?: () => AbstractRange[],
): InputEvent {
  return {
    data: data ?? null,
    dataTransfer,
    getTargetRanges: getTargetRanges ?? (() => []),
    inputType,
    isComposing,
    preventDefault: () => {
      /* InputEvent stub */
    },
    stopPropagation: () => {
      /* InputEvent stub */
    },
  } as InputEvent
}

/** Same-text-node target range of `length` UTF-16 units (accent picker). */
export function replacingLast(length: number): () => AbstractRange[] {
  const text = { nodeType: Node.TEXT_NODE } as Node
  return () => [
    {
      collapsed: false,
      endContainer: text,
      endOffset: length,
      startContainer: text,
      startOffset: 0,
    } as AbstractRange,
  ]
}

/** Sends a raw `beforeinput` intent through the pipeline. */
export function sendInput(
  pipeline: TransactionPipeline,
  inputType: string,
  data?: string,
  isComposing = false,
  getTargetRanges?: () => AbstractRange[],
): boolean {
  return pipeline.digestInputEvent(
    inputEvent(inputType, data, null, isComposing, getTargetRanges),
  )
}

/** One IME session: growing candidates, then compositionend. */
export function composeText(
  pipeline: TransactionPipeline,
  candidates: readonly string[],
): void {
  pipeline.setIMEComposing(true)

  for (const candidate of candidates) {
    const handled = sendInput(
      pipeline,
      'insertCompositionText',
      candidate,
      true,
    )
    if (!handled) {
      throw new Error(`insertCompositionText was not handled: ${candidate}`)
    }
  }

  pipeline.setIMEComposing(false)
}

/** Dispatches a keydown with no modifiers. Returns whether it was handled. */
export function pressKey(pipeline: TransactionPipeline, key: string): boolean {
  return pipeline.digestKeydownEvent({
    altKey: false,
    code: key,
    ctrlKey: false,
    key,
    metaKey: false,
    preventDefault: () => {
      /* KeyboardEvent stub */
    },
    shiftKey: false,
    stopPropagation: () => {
      /* KeyboardEvent stub */
    },
  } as KeyboardEvent)
}

/** Types `text` as a single `insertText` transaction. */
export function typeText(pipeline: TransactionPipeline, text: string): void {
  const handled = pipeline.digestInputEvent(inputEvent('insertText', text))
  if (!handled) {
    throw new Error(`insertText was not handled: ${text}`)
  }
}

/** Enter → hard break. */
export function hardBreak(pipeline: TransactionPipeline): void {
  const handled = pipeline.digestInputEvent(inputEvent('insertParagraph'))
  if (!handled) {
    throw new Error('insertParagraph was not handled')
  }
}

/** Shift+Enter → soft break. */
export function softBreak(pipeline: TransactionPipeline): void {
  const handled = pipeline.digestInputEvent(inputEvent('insertLineBreak'))
  if (!handled) {
    throw new Error('insertLineBreak was not handled')
  }
}

/** Backspace / delete content backward. */
export function deleteBackward(pipeline: TransactionPipeline): void {
  const handled = pipeline.digestInputEvent(inputEvent('deleteContentBackward'))
  if (!handled) {
    throw new Error('deleteContentBackward was not handled')
  }
}

/** Delete / delete content forward. */
export function deleteForward(pipeline: TransactionPipeline): void {
  const handled = pipeline.digestInputEvent(inputEvent('deleteContentForward'))
  if (!handled) {
    throw new Error('deleteContentForward was not handled')
  }
}

/** Pastes plain text. */
export function pastePlainText(
  pipeline: TransactionPipeline,
  text: string,
): void {
  const dataTransfer = {
    getData: (type: string) => (type === 'text/plain' ? text : ''),
    types: ['text/plain'],
  } as unknown as DataTransfer

  const handled = pipeline.digestInputEvent(
    inputEvent('insertFromPaste', undefined, dataTransfer),
  )
  if (!handled) {
    throw new Error('insertFromPaste was not handled')
  }
}

/** Selects `[from, to)` inside the current caret node. */
export function selectOffsetsInCurrentNode(
  pipeline: TransactionPipeline,
  from: number,
  to: number,
): void {
  const cursor = requireCursor(pipeline.context)
  pipeline.updateSelection(
    createRange(
      { blockId: cursor.blockId, nodeId: cursor.nodeId, offset: from },
      { blockId: cursor.blockId, nodeId: cursor.nodeId, offset: to },
    ),
    'user',
  )
}

/** Places a collapsed caret in a node. */
export function setCursor(pipeline: TransactionPipeline, at: TextCursor): void {
  pipeline.updateSelection(createCursor(at), 'user')
}

/** Selects an exclusive range from `from` to `to`. */
export function selectRange(
  pipeline: TransactionPipeline,
  from: TextCursor,
  to: TextCursor,
): void {
  pipeline.updateSelection(createRange(from, to), 'user')
}

/** Types `lines` as separate paragraphs (Enter between them). */
export function typeLines(
  pipeline: TransactionPipeline,
  lines: readonly string[],
): void {
  focus(pipeline)
  for (const [index, line] of lines.entries()) {
    if (index > 0) {
      hardBreak(pipeline)
    }
    if (line.length > 0) {
      typeText(pipeline, line)
    }
  }
}

/** Backspace that may be a no-op (e.g. at the start of the document). */
export function tryDeleteBackward(pipeline: TransactionPipeline): boolean {
  return pipeline.digestInputEvent(inputEvent('deleteContentBackward'))
}

/** Delete that may be a no-op (e.g. at the end of the document). */
export function tryDeleteForward(pipeline: TransactionPipeline): boolean {
  return pipeline.digestInputEvent(inputEvent('deleteContentForward'))
}

/** Undo must restore `before`; redo must restore the post-edit snapshot. */
export function assertUndoRedo(
  pipeline: TransactionPipeline,
  before: DocumentSnapshot,
): void {
  const after = snapshot(pipeline.context)
  expect(pipeline.canUndo()).toBe(true)
  pipeline.undo()
  expect(snapshot(pipeline.context)).toEqual(before)
  expect(pipeline.canRedo()).toBe(true)
  pipeline.redo()
  expect(snapshot(pipeline.context)).toEqual(after)
}

/** Non-empty inlines must not store or paint a ZWSP after a mark/link split. */
export function assertNonEmptyInlinesPaintWithoutZwsp(
  context: EditorContext,
): void {
  const block = firstInlineBlock(context)
  for (const node of block.content) {
    if (!isInlineNodeWithEditableText(node)) {
      continue
    }

    expect(node.text).not.toContain(DOM_ZERO_WIDTH_SPACE_UNICODE_CODEPOINT)
    if (node.text.length === 0) {
      continue
    }

    expect(paintTextForDOM(node.text)).not.toContain(
      DOM_ZERO_WIDTH_SPACE_UNICODE_CODEPOINT,
    )
  }
}
