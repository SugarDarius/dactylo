// @vitest-environment happy-dom
import { describe, expect, test, vi } from 'vitest'

import type {
  DactyloCommandEvent,
  DactyloErrorEvent,
  DactyloOptions,
  DactyloToolEvent,
} from '../src/dactylo'
import type { BlockId } from '../src/internals/blocks'
import {
  isBulletListItemBlock,
  isCheckboxListItemBlock,
  isDividerBlock,
  isHeadingBlock,
  isNumberedListItemBlock,
  isParagraphBlock,
  isQuoteBlock,
} from '../src/internals/blocks'
import {
  DEFAULT_ABORT_INLINE_BUFFER_ON_CONSECUTIVE_SPACES,
  DEFAULT_AUTOLINK_ENABLED,
  DEFAULT_BULLET_LIST_ITEM_PLACEHOLDER,
  DEFAULT_CHECKBOX_LIST_ITEM_PLACEHOLDER,
  DEFAULT_COMMAND_TRIGGER_CHARACTER,
  DEFAULT_COMMAND_TRIGGER_ENABLED,
  DEFAULT_EMOJIS_TRIGGER_CHARACTER,
  DEFAULT_EMOJIS_TRIGGER_ENABLED,
  DEFAULT_HEADING_PLACEHOLDER,
  DEFAULT_LINK_OPEN_ON_CLICK_ENABLED,
  DEFAULT_LOCALES,
  DEFAULT_MARKDOWN_SHORTCUTS_ENABLED,
  DEFAULT_MENTION_CHARACTER,
  DEFAULT_MENTIONS_ENABLED,
  DEFAULT_NUMBERED_LIST_ITEM_PLACEHOLDER,
  DEFAULT_PARAGRAPH_PLACEHOLDER,
  DEFAULT_QUOTE_PLACEHOLDER,
} from '../src/internals/constants'
import type { DocumentJsonInput } from '../src/internals/document-json-input'
import type {
  BlockJsonOutput,
  InlineNodeJsonOutput,
} from '../src/internals/document-json-output'
import { DactyloError } from '../src/internals/errors'
import type { HistoryEvent } from '../src/internals/history'
import {
  generateMentionUID,
  generateNodeId,
  isDiscussableInlineNode,
  isInlineNodeWithEditableText,
  isLineBreakNode,
  isLinkNode,
  isMentionNode,
  isTextNode,
} from '../src/internals/inline-nodes'
import { isMarkEnabled } from '../src/internals/marks'
import { makeInitialPosition } from '../src/internals/position'
import { createRange } from '../src/internals/selection'
import type {
  MentionDidCreatedEvent,
  Transaction,
} from '../src/internals/transaction'
import { omit } from '../src/internals/utils'
import {
  composeText,
  deleteBackward,
  hardBreak,
  makeEditor,
  makeTypingEditor,
  pastePlainText,
  pressShortcut,
  sendInput,
  softBreak,
  tryDeleteBackward,
  typeText,
} from './utils/editor'
import {
  blockTexts,
  collectDocumentLifecycleNotifies,
  firstInlineBlock,
  nthInlineBlock,
  requireCursor,
  silenceDactyloErrorLog,
  snapshot,
} from './utils/pipeline'

/** JSON that fails schema validation so init can reach the error path. */
const INVALID_DOCUMENT_JSON = {
  blocks: {},
} as unknown as DocumentJsonInput

function threeNumberedEditor() {
  const editor = makeTypingEditor()
  const leftoverId = firstInlineBlock(editor.getContext()).id
  if (
    !editor.blocks.commands.insert({
      pos: { type: 'start' },
      spec: { type: 'numbered_list_item' },
    })
  ) {
    throw new Error('Expected an inserted numbered list item')
  }
  if (!editor.blocks.commands.delete(leftoverId)) {
    throw new Error('Expected leftover paragraph to be deleted')
  }
  editor.selection.commands.focus()
  typeText(editor, 'A')
  hardBreak(editor)
  typeText(editor, 'B')
  hardBreak(editor)
  typeText(editor, 'C')
  return editor
}

function numberedMarkers(
  editor: ReturnType<typeof makeTypingEditor>,
): string[] {
  const { state } = editor.getContext()
  return state.blockOrderById.map((id) => {
    const block = state.blocks.get(id)
    return block && isNumberedListItemBlock(block) ? block.markerNumbering : ''
  })
}

function typeMentionQuery(
  editor: ReturnType<typeof makeTypingEditor>,
  query = '',
  character = '@',
): void {
  typeText(editor, character)
  if (query.length > 0) {
    typeText(editor, query)
  }
}

/** Editor with mentions opted in — they are off by default. */
function makeMentionsEditor(options: DactyloOptions = {}) {
  return makeTypingEditor({
    ...options,
    mentions: { enabled: true, ...options.mentions },
  })
}

function omitInlineDiscussions(node: InlineNodeJsonOutput) {
  if (node.type === 'line_break') {
    return node
  }

  return omit(node, ['discussions'])
}

function omitBlockDiscussions(block: BlockJsonOutput) {
  if (block.type === 'divider') {
    return block
  }

  return {
    ...block,
    content: block.content.map(omitInlineDiscussions),
  }
}

function typeCommandQuery(
  editor: ReturnType<typeof makeTypingEditor>,
  query = '',
  character = '/',
): void {
  typeText(editor, character)
  if (query.length > 0) {
    typeText(editor, query)
  }
}

/** Editor with command trigger opted in — it is off by default. */
function makeCommandTriggerEditor(options: DactyloOptions = {}) {
  return makeTypingEditor({
    ...options,
    commandTrigger: { enabled: true, ...options.commandTrigger },
  })
}

function typeEmojisQuery(
  editor: ReturnType<typeof makeTypingEditor>,
  query = '',
  character = ':',
): void {
  typeText(editor, character)
  if (query.length > 0) {
    typeText(editor, query)
  }
}

/** Editor with emojis trigger opted in — it is off by default. */
function makeEmojisTriggerEditor(options: DactyloOptions = {}) {
  return makeTypingEditor({
    ...options,
    emojisTrigger: { enabled: true, ...options.emojisTrigger },
  })
}

function withUnavailableDOM(run: () => void): void {
  Object.defineProperty(document, 'createElement', {
    configurable: true,
    value: undefined,
  })
  try {
    run()
  } finally {
    Reflect.deleteProperty(document, 'createElement')
  }
}

describe('Dactylo construction', () => {
  test('starts as an empty editable paragraph with no selection', () => {
    const editor = makeEditor()
    const context = editor.getContext()
    const block = firstInlineBlock(context)

    expect(context.state.blockOrderById).toHaveLength(1)
    expect(context.selection).toBeNull()
    expect(editor.canEdit()).toBe(true)
    expect(editor.history.tools.canUndo()).toBe(false)
    expect(editor.history.tools.canRedo()).toBe(false)
    expect(isParagraphBlock(block)).toBe(true)
    expect(editor.blocks.tools.isWithEmptyInlineContent(block.id)).toBe('empty')
  })

  test('resolves default config from constructor options', () => {
    const editor = makeEditor({ placeholder: 'Notes…' })

    expect(editor.config).toEqual({
      autolink: { enabled: DEFAULT_AUTOLINK_ENABLED },
      bulletedList: {
        initialMetadata: {},
        placeholder: DEFAULT_BULLET_LIST_ITEM_PLACEHOLDER,
      },
      checkboxList: {
        initialMetadata: {},
        placeholder: DEFAULT_CHECKBOX_LIST_ITEM_PLACEHOLDER,
      },
      commandTrigger: {
        abortOnConsecutiveSpaces:
          DEFAULT_ABORT_INLINE_BUFFER_ON_CONSECUTIVE_SPACES,
        character: DEFAULT_COMMAND_TRIGGER_CHARACTER,
        enabled: DEFAULT_COMMAND_TRIGGER_ENABLED,
      },
      divider: { initialMetadata: {} },
      emojisTrigger: {
        abortOnConsecutiveSpaces:
          DEFAULT_ABORT_INLINE_BUFFER_ON_CONSECUTIVE_SPACES,
        character: DEFAULT_EMOJIS_TRIGGER_CHARACTER,
        enabled: DEFAULT_EMOJIS_TRIGGER_ENABLED,
      },
      heading: {
        initialMetadata: {},
        placeholder: DEFAULT_HEADING_PLACEHOLDER,
      },
      lineBreak: { initialMetadata: {} },
      link: {
        initialMetadata: {},
        openOnClick: DEFAULT_LINK_OPEN_ON_CLICK_ENABLED,
      },
      locales: DEFAULT_LOCALES,
      markdown: { enabled: DEFAULT_MARKDOWN_SHORTCUTS_ENABLED },
      mentions: {
        abortOnConsecutiveSpaces:
          DEFAULT_ABORT_INLINE_BUFFER_ON_CONSECUTIVE_SPACES,
        character: DEFAULT_MENTION_CHARACTER,
        enabled: DEFAULT_MENTIONS_ENABLED,
        initialMetadata: {},
      },
      numberedList: {
        initialMetadata: {},
        placeholder: DEFAULT_NUMBERED_LIST_ITEM_PLACEHOLDER,
      },
      paragraph: { initialMetadata: {}, placeholder: 'Notes…' },
      quote: {
        initialMetadata: {},
        placeholder: DEFAULT_QUOTE_PLACEHOLDER,
      },
      text: { initialMetadata: {} },
    })
  })

  test('applies config.editor overrides', () => {
    const editor = makeEditor({
      autolink: { enabled: false },
      bulletedList: { placeholder: 'Item' },
      commandTrigger: { character: '!', enabled: false },
      emojisTrigger: { character: ';', enabled: true },
      heading: { placeholder: 'Title' },
      link: { openOnClick: false },
      locales: 'fr-FR',
      markdown: { enabled: false },
      mentions: { character: '#', enabled: false },
      numberedList: { placeholder: 'Numero' },
      paragraph: { placeholder: 'Start here' },
      quote: { placeholder: 'Quote' },
    })

    expect(editor.config).toEqual({
      autolink: { enabled: false },
      bulletedList: { initialMetadata: {}, placeholder: 'Item' },
      checkboxList: {
        initialMetadata: {},
        placeholder: DEFAULT_CHECKBOX_LIST_ITEM_PLACEHOLDER,
      },
      commandTrigger: {
        abortOnConsecutiveSpaces:
          DEFAULT_ABORT_INLINE_BUFFER_ON_CONSECUTIVE_SPACES,
        character: '!',
        enabled: false,
      },
      divider: { initialMetadata: {} },
      emojisTrigger: {
        abortOnConsecutiveSpaces:
          DEFAULT_ABORT_INLINE_BUFFER_ON_CONSECUTIVE_SPACES,
        character: ';',
        enabled: true,
      },
      heading: { initialMetadata: {}, placeholder: 'Title' },
      lineBreak: { initialMetadata: {} },
      link: { initialMetadata: {}, openOnClick: false },
      locales: 'fr-FR',
      markdown: { enabled: false },
      mentions: {
        abortOnConsecutiveSpaces:
          DEFAULT_ABORT_INLINE_BUFFER_ON_CONSECUTIVE_SPACES,
        character: '#',
        enabled: false,
        initialMetadata: {},
      },
      numberedList: { initialMetadata: {}, placeholder: 'Numero' },
      paragraph: { initialMetadata: {}, placeholder: 'Start here' },
      quote: { initialMetadata: {}, placeholder: 'Quote' },
      text: { initialMetadata: {} },
    })
    expect(editor.config.paragraph.placeholder).not.toBe(
      DEFAULT_PARAGRAPH_PLACEHOLDER,
    )
  })

  test('throws when the mention character is not a single character', () => {
    expect(() => makeEditor({ mentions: { character: '@@' } })).toThrow(
      'Mention character must be a single non-empty character',
    )
  })

  test('throws when the mention character is empty', () => {
    expect(() => makeEditor({ mentions: { character: '' } })).toThrow(
      'Mention character must be a single non-empty character',
    )
  })

  test('throws when the command trigger character is not a single character', () => {
    expect(() => makeEditor({ commandTrigger: { character: '//' } })).toThrow(
      'Command trigger character must be a single non-empty character',
    )
  })

  test('throws when the command trigger character is empty', () => {
    expect(() => makeEditor({ commandTrigger: { character: '' } })).toThrow(
      'Command trigger character must be a single non-empty character',
    )
  })

  test('throws when mention and command trigger characters are the same', () => {
    expect(() =>
      makeEditor({
        commandTrigger: { character: '#' },
        mentions: { character: '#' },
      }),
    ).toThrow('Mention and command trigger characters must be different')
  })

  test('stores paragraph and text initialMetadata on config and the empty document', () => {
    const editor = makeEditor({
      paragraph: { initialMetadata: { source: 'paragraph' } },
      text: { initialMetadata: { source: 'text' } },
    })

    expect(editor.config.paragraph.initialMetadata).toEqual({
      source: 'paragraph',
    })
    expect(editor.config.text.initialMetadata).toEqual({ source: 'text' })

    const block = firstInlineBlock(editor.getContext())
    expect(block.metadata).toEqual({ source: 'paragraph' })

    const [node] = block.content
    expect(node && isTextNode(node) ? node.metadata : undefined).toEqual({
      source: 'text',
    })
  })
})

describe('Dactylo document status', () => {
  test('empty editor is ready after construction', () => {
    const editor = makeEditor()

    expect(editor.getDocumentStatus()).toBe('ready')
  })

  test('documentStatus, documentReady, and documentError do not replay after construction', () => {
    const editor = makeEditor()
    const statuses: string[] = []
    let readyCount = 0
    let errorCount = 0

    editor.events.documentStatus.subscribe((status) => {
      statuses.push(status)
    })
    editor.events.documentReady.subscribe(() => {
      readyCount += 1
    })
    editor.events.documentError.subscribe(() => {
      errorCount += 1
    })

    expect(statuses).toEqual([])
    expect(readyCount).toBe(0)
    expect(errorCount).toBe(0)
  })

  test('documentReady emits durationMs when initialization succeeds', () => {
    const lifecycle = collectDocumentLifecycleNotifies(() => {
      const editor = makeEditor()
      expect(editor.getDocumentStatus()).toBe('ready')
    })

    expect(lifecycle.statuses).toEqual(['initializing', 'ready'])
    expect(lifecycle.ready).toHaveLength(1)
    expect(lifecycle.ready[0]?.durationMs).toBeGreaterThanOrEqual(0)
    expect(lifecycle.errors).toEqual([])
  })

  test('documentError emits when initial JSON is invalid', () => {
    const restoreErrorLog = silenceDactyloErrorLog()

    try {
      const lifecycle = collectDocumentLifecycleNotifies(() => {
        expect(() =>
          makeEditor({ initialContent: INVALID_DOCUMENT_JSON }),
        ).toThrow(DactyloError)
      })

      expect(lifecycle.statuses).toEqual(['initializing', 'error'])
      expect(lifecycle.ready).toEqual([])
      expect(lifecycle.errors).toHaveLength(1)
      expect(lifecycle.errors[0]?.durationMs).toBeGreaterThanOrEqual(0)
      expect(lifecycle.errors[0]?.error).toBeInstanceOf(DactyloError)
      expect(lifecycle.errors[0]?.error.code).toBe(
        'DESERIALIZE_DOCUMENT_JSON_INPUT',
      )
    } finally {
      restoreErrorLog()
    }
  })

  test('waitUntilDocumentReady resolves when the document is already ready', async () => {
    const editor = makeEditor()

    expect(editor.getDocumentStatus()).toBe('ready')
    await expect(editor.waitUntilDocumentReady()).resolves.toBeUndefined()
  })
})

describe('Dactylo document', () => {
  test('isEmpty is true for a fresh editor and clear is a no-op', () => {
    const editor = makeEditor()

    expect(editor.document.tools.isEmpty()).toBe(true)
    expect(editor.document.commands.clear()).toBe(false)
    expect(editor.history.tools.canUndo()).toBe(false)
    expect(isParagraphBlock(firstInlineBlock(editor.getContext()))).toBe(true)
  })

  test('isEmpty is false when the only paragraph has spaces', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, ' ')

    expect(editor.document.tools.isEmpty()).toBe(false)
  })

  test('isEmpty is true for a lone empty heading and clear does not convert it', () => {
    const editor = makeTypingEditor()
    const blockId = firstInlineBlock(editor.getContext()).id

    expect(
      editor.blocks.commands.mutate(blockId, { kind: 'to_heading', level: 1 }),
    ).toBe(true)
    expect(editor.document.tools.isEmpty()).toBe(true)
    expect(editor.document.commands.clear()).toBe(false)
    expect(isHeadingBlock(firstInlineBlock(editor.getContext()))).toBe(true)
  })

  test('clear replaces a divider-only document with an empty paragraph', () => {
    const editor = makeEditor({
      initialContent: {
        blocks: [{ type: 'divider' }],
      },
    })
    const { state } = editor.getContext()
    const lastId = state.blockOrderById.at(-1)
    if (!lastId) {
      throw new Error('Expected a divider')
    }
    const last = state.blocks.get(lastId)
    if (!last) {
      throw new Error('Expected a divider')
    }

    expect(editor.document.tools.isEmpty()).toBe(false)
    expect(editor.document.commands.clear()).toBe(true)
    expect(editor.getDocumentStatus()).toBe('ready')

    const paragraph = firstInlineBlock(editor.getContext())
    expect(isParagraphBlock(paragraph)).toBe(true)
    expect(paragraph.id).not.toBe(last.id)
    expect(paragraph.posKey > last.posKey).toBe(true)
    expect(paragraph.posKey).not.toBe(makeInitialPosition())
    expect(editor.document.tools.isEmpty()).toBe(true)
    expect(editor.document.commands.clear()).toBe(false)
  })

  test('clear is one undo step and restores a multi-block document', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    hardBreak(editor)
    typeText(editor, 'World')
    const before = snapshot(editor.getContext())

    expect(editor.document.tools.isEmpty()).toBe(false)
    expect(editor.document.commands.clear()).toBe(true)
    expect(editor.getDocumentStatus()).toBe('ready')
    expect(editor.document.tools.isEmpty()).toBe(true)
    expect(blockTexts(editor.getContext())).toEqual([''])
    expect(isParagraphBlock(firstInlineBlock(editor.getContext()))).toBe(true)
    expect(requireCursor(editor.getContext()).offset).toBe(0)

    editor.history.commands.undo()
    expect(snapshot(editor.getContext())).toEqual(before)
    editor.history.commands.redo()
    expect(editor.document.tools.isEmpty()).toBe(true)
    expect(blockTexts(editor.getContext())).toEqual([''])
  })

  test('clear is a no-op while read-only and isEmpty still runs', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    editor.setEditable(false)
    const before = snapshot(editor.getContext())

    expect(editor.document.tools.isEmpty()).toBe(false)
    expect(editor.document.commands.clear()).toBe(false)
    expect(snapshot(editor.getContext())).toEqual(before)
  })

  test('applies with an ai-agent source', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const applied: Transaction[] = []
    editor.events.transactionDidApply.subscribe((transaction) => {
      applied.push(transaction)
    })

    expect(editor.document.commands.clear('ai-agent')).toBe(true)
    expect(applied.at(-1)?.policy?.source).toBe('ai-agent')
    expect(applied.at(-1)?.policy?.label).toBe('document:clear-document')
  })

  test('replace from JSON rebuilds the document and places the caret at the end', () => {
    const editor = makeEditor({
      initialContent: {
        blocks: [
          {
            content: [{ text: 'Old', type: 'text' }],
            type: 'paragraph',
          },
        ],
      },
    })
    const oldId = firstInlineBlock(editor.getContext()).id

    expect(
      editor.document.commands.replace({
        blocks: [
          {
            content: [{ text: 'Hello', type: 'text' }],
            level: 1,
            type: 'heading',
          },
          {
            content: [{ text: 'World', type: 'text' }],
            type: 'paragraph',
          },
        ],
      }),
    ).toBe(true)

    expect(blockTexts(editor.getContext())).toEqual(['Hello', 'World'])
    expect(firstInlineBlock(editor.getContext()).id).not.toBe(oldId)
    expect(isHeadingBlock(firstInlineBlock(editor.getContext()))).toBe(true)

    const last = nthInlineBlock(editor.getContext(), 1)
    const cursor = requireCursor(editor.getContext())
    expect(cursor.blockId).toBe(last.id)
    expect(cursor.offset).toBe(5)
    expect(editor.getDocumentStatus()).toBe('ready')
  })

  test('replace from markdown rebuilds the document and places the caret at the end', () => {
    const editor = makeEditor({
      initialContent: {
        blocks: [
          {
            content: [{ text: 'Old', type: 'text' }],
            type: 'paragraph',
          },
        ],
      },
    })

    expect(editor.document.commands.replace('# Hello\n\nWorld')).toBe(true)
    expect(blockTexts(editor.getContext())).toEqual(['Hello', 'World'])
    expect(isHeadingBlock(firstInlineBlock(editor.getContext()))).toBe(true)

    const last = nthInlineBlock(editor.getContext(), 1)
    const cursor = requireCursor(editor.getContext())
    expect(cursor.blockId).toBe(last.id)
    expect(cursor.offset).toBe(5)
  })

  test('replace of an empty heading with content applies', () => {
    const editor = makeTypingEditor()
    const blockId = firstInlineBlock(editor.getContext()).id

    expect(
      editor.blocks.commands.mutate(blockId, { kind: 'to_heading', level: 1 }),
    ).toBe(true)
    expect(editor.document.tools.isEmpty()).toBe(true)
    expect(editor.document.commands.clear()).toBe(false)

    expect(editor.document.commands.replace('# Hello')).toBe(true)
    expect(blockTexts(editor.getContext())).toEqual(['Hello'])
    expect(firstInlineBlock(editor.getContext()).id).not.toBe(blockId)
    expect(requireCursor(editor.getContext()).offset).toBe(5)
  })

  test('empty JSON or markdown does not replace the current document', () => {
    const editor = makeEditor({
      initialContent: {
        blocks: [
          {
            content: [{ text: 'Keep me', type: 'text' }],
            type: 'paragraph',
          },
        ],
      },
    })
    const before = snapshot(editor.getContext())

    expect(editor.document.commands.replace({ blocks: [] })).toBe(false)
    expect(editor.document.commands.replace('')).toBe(false)
    expect(editor.document.commands.replace('\n\n')).toBe(false)
    expect(snapshot(editor.getContext())).toEqual(before)
    expect(editor.history.tools.canUndo()).toBe(false)
  })

  test('replace is one undo step and restores a multi-block document', () => {
    const editor = makeEditor({
      initialContent: {
        blocks: [
          {
            content: [{ text: 'Hello', type: 'text' }],
            type: 'paragraph',
          },
          {
            content: [{ text: 'World', type: 'text' }],
            type: 'paragraph',
          },
        ],
      },
    })
    const before = snapshot(editor.getContext())

    expect(editor.document.commands.replace('# Title')).toBe(true)
    expect(blockTexts(editor.getContext())).toEqual(['Title'])
    expect(editor.getDocumentStatus()).toBe('ready')

    editor.history.commands.undo()
    expect(snapshot(editor.getContext())).toEqual(before)
    editor.history.commands.redo()
    expect(blockTexts(editor.getContext())).toEqual(['Title'])
    expect(requireCursor(editor.getContext()).offset).toBe(5)
  })

  test('replace is a no-op while read-only', () => {
    const editor = makeEditor({
      initialContent: {
        blocks: [
          {
            content: [{ text: 'Hello', type: 'text' }],
            type: 'paragraph',
          },
        ],
      },
    })
    editor.setEditable(false)
    const before = snapshot(editor.getContext())

    expect(editor.document.commands.replace('# New')).toBe(false)
    expect(snapshot(editor.getContext())).toEqual(before)
  })

  test('replace applies with an ai-agent source', () => {
    const editor = makeEditor({
      initialContent: {
        blocks: [
          {
            content: [{ text: 'Hello', type: 'text' }],
            type: 'paragraph',
          },
        ],
      },
    })
    const applied: Transaction[] = []
    editor.events.transactionDidApply.subscribe((transaction) => {
      applied.push(transaction)
    })

    expect(editor.document.commands.replace('# New', 'ai-agent')).toBe(true)
    expect(applied.at(-1)?.policy?.source).toBe('ai-agent')
    expect(applied.at(-1)?.policy?.label).toBe(
      'document:replace-document-from-markdown',
    )

    expect(
      editor.document.commands.replace(
        {
          blocks: [
            {
              content: [{ text: 'JSON', type: 'text' }],
              type: 'paragraph',
            },
          ],
        },
        'ai-agent',
      ),
    ).toBe(true)
    expect(applied.at(-1)?.policy?.source).toBe('ai-agent')
    expect(applied.at(-1)?.policy?.label).toBe(
      'document:replace-document-from-json',
    )
  })

  test('replace from JSON with mentions emits mentionDidCreated', () => {
    const editor = makeEditor({
      initialContent: {
        blocks: [
          {
            content: [{ text: 'Old', type: 'text' }],
            type: 'paragraph',
          },
        ],
      },
    })
    const events: MentionDidCreatedEvent[] = []
    editor.events.mentionDidCreated.subscribe((event) => {
      events.push(event)
    })

    const entity = { data: { name: 'John Doe' }, id: 'user-123' } as const
    expect(
      editor.document.commands.replace({
        blocks: [
          {
            content: [
              { entity, metadata: { bgColor: 'blue' }, type: 'mention' },
              { text: 'hello', type: 'text' },
            ],
            type: 'paragraph',
          },
        ],
      }),
    ).toBe(true)

    const inserted = firstInlineBlock(editor.getContext())
    const mention = inserted.content.find(isMentionNode)
    if (!mention) {
      throw new Error('Expected a mention node')
    }

    expect(events).toEqual([
      {
        createdAt: mention.createdAt,
        entity,
        from: 'replace-document',
        metadata: { bgColor: 'blue' },
        uid: mention.uid,
        source: 'user',
      },
    ])
  })

  test('replace throws on invalid JSON', () => {
    const editor = makeEditor()
    const restoreErrorLog = silenceDactyloErrorLog()

    try {
      expect(() =>
        editor.document.commands.replace(INVALID_DOCUMENT_JSON),
      ).toThrow(DactyloError)
    } finally {
      restoreErrorLog()
    }
  })
})

describe('Dactylo selection', () => {
  test('focus places a caret at document end', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()

    const context = editor.getContext()
    const block = firstInlineBlock(context)

    expect(editor.selection.tools.isFocused()).toBe(true)
    expect(editor.selection.tools.isBlockWithActiveCursor(block.id)).toBe(true)
    expect(editor.selection.tools.isBlockWithActiveRange(block.id)).toBe(false)
    expect(editor.selection.tools.isBlockWithActiveSelection(block.id)).toBe(
      true,
    )
    expect(
      editor.selection.tools.getBlockSelectionCoverageTopology(block.id),
    ).toBeNull()
    const [caretNode] = block.content
    expect(
      caretNode
        ? editor.selection.tools.getInlineNodeSelectionCoverageTopology(
            caretNode.id,
          )
        : undefined,
    ).toBeNull()
    expect(requireCursor(context)).toMatchObject({
      blockId: block.id,
      offset: 0,
    })
  })

  test('blur clears the selection', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    editor.selection.commands.blur()

    expect(editor.getContext().selection).toBeNull()
    expect(editor.selection.tools.isFocused()).toBe(false)
  })

  test('focus after trailing divider places the caret in the last inline block', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    editor.blocks.commands.insert({ spec: { type: 'divider' } })
    typeText(editor, 'World')
    editor.blocks.commands.insert({ spec: { type: 'divider' } })

    const trailingParagraphId = editor.getContext().state.blockOrderById.at(-1)
    if (!trailingParagraphId) {
      throw new Error('Expected a trailing paragraph after divider insert')
    }
    editor.blocks.commands.delete(trailingParagraphId)

    const { state } = editor.getContext()
    const types = state.blockOrderById.map(
      (id) => state.blocks.get(id)?.__type ?? null,
    )
    expect(types).toEqual(['paragraph', 'divider', 'paragraph', 'divider'])

    const world = nthInlineBlock(editor.getContext(), 2)
    editor.selection.commands.blur()
    editor.selection.commands.focus()

    expect(requireCursor(editor.getContext())).toMatchObject({
      blockId: world.id,
      offset: 5,
    })
  })

  test('Escape via sendKeydown clears the selection', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')

    const handled = pressShortcut(editor, 'Escape')

    expect(handled).toBe(true)
    expect(editor.getContext().selection).toBeNull()
    expect(editor.selection.tools.isFocused()).toBe(false)
    expect(blockTexts(editor.getContext())).toEqual(['Hello'])
  })

  test('already-prevented Escape does not clear the selection', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')

    const handled = pressShortcut(editor, 'Escape', { defaultPrevented: true })

    expect(handled).toBe(false)
    expect(requireCursor(editor.getContext()).offset).toBe(5)
    expect(blockTexts(editor.getContext())).toEqual(['Hello'])
  })
})

describe('Dactylo composer', () => {
  test('types into the focused empty paragraph', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()

    typeText(editor, 'Hello')

    expect(blockTexts(editor.getContext())).toEqual(['Hello'])
    expect(requireCursor(editor.getContext()).offset).toBe(5)
  })

  test('empty insertText is ignored', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const before = snapshot(editor.getContext())

    expect(sendInput(editor, 'insertText', '')).toBe(false)
    expect(snapshot(editor.getContext())).toEqual(before)
  })

  test('already-prevented insertText is a no-op', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const before = snapshot(editor.getContext())

    expect(sendInput(editor, 'insertText', 'x', null, true)).toBe(false)
    expect(snapshot(editor.getContext())).toEqual(before)
  })

  test('Enter splits into a new paragraph', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')

    hardBreak(editor)

    expect(blockTexts(editor.getContext())).toEqual(['Hello', ''])
    expect(editor.getContext().state.blockOrderById).toHaveLength(2)
  })

  test('Shift+Enter inserts a line break in the same block', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')

    softBreak(editor)

    const block = firstInlineBlock(editor.getContext())
    expect(editor.getContext().state.blockOrderById).toHaveLength(1)
    expect(block.content.some(isLineBreakNode)).toBe(true)
    expect(blockTexts(editor.getContext())).toEqual(['Hello'])
  })

  test('Backspace deletes the last character', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')

    deleteBackward(editor)

    expect(blockTexts(editor.getContext())).toEqual(['Hell'])
    expect(requireCursor(editor.getContext()).offset).toBe(4)
  })

  test('Backspace at the start of the only empty block is a no-op', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    const before = snapshot(editor.getContext())

    expect(tryDeleteBackward(editor)).toBe(false)
    expect(snapshot(editor.getContext())).toEqual(before)
  })

  test('pastes plain text at the caret', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hi')

    pastePlainText(editor, ' there')

    expect(blockTexts(editor.getContext())).toEqual(['Hi there'])
  })

  test('historyUndo and historyRedo input types are not handled', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const before = snapshot(editor.getContext())

    expect(sendInput(editor, 'historyUndo')).toBe(false)
    expect(sendInput(editor, 'historyRedo')).toBe(false)
    expect(snapshot(editor.getContext())).toEqual(before)
    expect(editor.history.tools.canUndo()).toBe(true)
  })
})

describe('Dactylo IME composition', () => {
  test('setIMEComposing toggles the composing tool and event', () => {
    const editor = makeTypingEditor()
    const events: boolean[] = []
    editor.events.imeComposition.subscribe((event) => {
      events.push(event.isComposing)
    })

    expect(editor.composer.tools.isIMEComposing()).toBe(false)

    editor.composer.commands.setIMEComposing(true)
    expect(editor.composer.tools.isIMEComposing()).toBe(true)

    editor.composer.commands.setIMEComposing(false)
    expect(editor.composer.tools.isIMEComposing()).toBe(false)
    expect(events).toEqual([true, false])
  })

  test('commits composed text through sendInput', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()

    composeText(editor, ['n', 'に', '日本語'])

    expect(blockTexts(editor.getContext())).toEqual(['日本語'])
    expect(requireCursor(editor.getContext()).offset).toBe(3)
    expect(editor.history.tools.canUndo()).toBe(true)
  })

  test('isWithEmptyInlineContent stays empty while composing', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    const block = firstInlineBlock(editor.getContext())

    editor.composer.commands.setIMEComposing(true)
    sendInput(editor, 'insertCompositionText', 'に', null, false, true)

    expect(editor.blocks.tools.isWithEmptyInlineContent(block.id)).toBe('empty')
    expect(blockTexts(editor.getContext())).toEqual([''])
  })
})

describe('Dactylo keyboard shortcuts', () => {
  test('Mod+Z undoes and Mod+Shift+Z redoes', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')

    expect(pressShortcut(editor, 'KeyZ', { meta: true })).toBe(true)
    expect(blockTexts(editor.getContext())).toEqual([''])
    expect(editor.history.tools.canUndo()).toBe(false)
    expect(editor.history.tools.canRedo()).toBe(true)

    expect(pressShortcut(editor, 'KeyZ', { meta: true, shift: true })).toBe(
      true,
    )
    expect(blockTexts(editor.getContext())).toEqual(['Hello'])
    expect(editor.history.tools.canUndo()).toBe(true)
    expect(editor.history.tools.canRedo()).toBe(false)
  })

  test('Mod+Y redoes after undo', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    pressShortcut(editor, 'KeyZ', { ctrl: true })

    expect(pressShortcut(editor, 'KeyY', { ctrl: true })).toBe(true)
    expect(blockTexts(editor.getContext())).toEqual(['Hello'])
  })

  test('Mod+A selects the current block then typing replaces it', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')

    const block = firstInlineBlock(editor.getContext())
    const [textNode] = block.content
    expect(pressShortcut(editor, 'KeyA', { meta: true })).toBe(true)

    const { selection } = editor.getContext()
    expect(selection?.__type).toBe('range')
    expect(editor.selection.tools.isBlockWithActiveRange(block.id)).toBe(true)
    expect(editor.selection.tools.isBlockWithActiveCursor(block.id)).toBe(false)
    expect(
      editor.selection.tools.getBlockSelectionCoverageTopology(block.id),
    ).toBe('total')
    expect(
      textNode
        ? editor.selection.tools.getInlineNodeSelectionCoverageTopology(
            textNode.id,
          )
        : undefined,
    ).toBe('total')

    typeText(editor, 'X')

    expect(blockTexts(editor.getContext())).toEqual(['X'])
    expect(requireCursor(editor.getContext()).offset).toBe(1)
  })

  test('Mod+C keydown is left to the native copy event', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const before = snapshot(editor.getContext())

    expect(pressShortcut(editor, 'KeyC', { meta: true })).toBe(false)
    expect(snapshot(editor.getContext())).toEqual(before)
  })

  test('sendClipboard copies the range selection', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    pressShortcut(editor, 'KeyA', { meta: true })

    const data = new Map<string, string>()
    const handled = editor.composer.commands.sendClipboard({
      clipboardData: {
        setData: (type: string, value: string) => data.set(type, value),
      },
      defaultPrevented: false,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      type: 'copy',
    } as unknown as ClipboardEvent)

    expect(handled).toBe(true)
    expect(data.get('text/plain')).toBe('Hello')
  })
})

describe('Dactylo marks', () => {
  test('toggling bold on a caret marks the next typed text', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()

    editor.marks.commands.toggle('bold')
    typeText(editor, 'Hi')

    const [node] = firstInlineBlock(editor.getContext()).content
    if (!node || !isInlineNodeWithEditableText(node)) {
      throw new Error('Expected a marked text node')
    }
    expect(node.text).toBe('Hi')
    expect(isMarkEnabled(node.marks, 'bold')).toBe(true)
    expect(editor.marks.tools.isActive('bold')).toBe(true)
  })

  test('toggling bold off continues with unmarked text', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    editor.marks.commands.toggle('bold')
    typeText(editor, 'Hi')
    editor.marks.commands.toggle('bold')
    typeText(editor, '!')

    const [marked, unmarked] = firstInlineBlock(editor.getContext()).content
    if (
      !marked ||
      !unmarked ||
      !isInlineNodeWithEditableText(marked) ||
      !isInlineNodeWithEditableText(unmarked)
    ) {
      throw new Error('Expected a marked node and an unmarked continuation')
    }
    expect(marked.text).toBe('Hi')
    expect(isMarkEnabled(marked.marks, 'bold')).toBe(true)
    expect(unmarked.text).toBe('!')
    expect(isMarkEnabled(unmarked.marks, 'bold')).toBe(false)
    expect(editor.marks.tools.isActive('bold')).toBe(false)
  })

  test('toggling italic on a Mod+A range marks the selection and undo restores', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    pressShortcut(editor, 'KeyA', { meta: true })
    const before = snapshot(editor.getContext())

    editor.marks.commands.toggle('italic')

    const [node] = firstInlineBlock(editor.getContext()).content
    if (!node || !isInlineNodeWithEditableText(node)) {
      throw new Error('Expected the selected text node')
    }
    expect(isMarkEnabled(node.marks, 'italic')).toBe(true)
    expect(editor.marks.tools.isActive('italic')).toBe(true)

    editor.history.commands.undo()
    expect(snapshot(editor.getContext())).toEqual(before)
  })
})

describe('Dactylo history', () => {
  test('undo and redo restore typed content', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')

    editor.history.commands.undo()
    expect(blockTexts(editor.getContext())).toEqual([''])
    expect(editor.history.tools.canRedo()).toBe(true)

    editor.history.commands.redo()
    expect(blockTexts(editor.getContext())).toEqual(['Hello'])
    expect(editor.history.tools.canUndo()).toBe(true)
  })

  test('clear empties the stacks without changing content', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    editor.history.commands.undo()
    expect(editor.history.tools.canRedo()).toBe(true)

    editor.history.commands.clear()

    expect(blockTexts(editor.getContext())).toEqual([''])
    expect(editor.history.tools.canUndo()).toBe(false)
    expect(editor.history.tools.canRedo()).toBe(false)
  })

  test('events.history reports canUndo after an edit', () => {
    const editor = makeTypingEditor()
    const events: HistoryEvent[] = []
    editor.events.history.subscribe((event) => {
      events.push(event)
    })

    editor.selection.commands.focus()
    typeText(editor, 'Hello')

    expect(events.at(-1)).toEqual({ canRedo: false, canUndo: true })
  })
})

describe('Dactylo blocks', () => {
  test('isWithEmptyInlineContent is not-empty after typing spaces', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    const block = firstInlineBlock(editor.getContext())

    expect(editor.blocks.tools.isWithEmptyInlineContent(block.id)).toBe('empty')

    typeText(editor, ' ')
    expect(editor.blocks.tools.isWithEmptyInlineContent(block.id)).toBe(
      'not-empty',
    )

    typeText(editor, ' ')
    expect(editor.blocks.tools.isWithEmptyInlineContent(block.id)).toBe(
      'not-empty',
    )
    expect(blockTexts(editor.getContext())).toEqual(['  '])
  })

  test('isWithEmptyInlineContent is never for a missing or divider block', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()

    expect(
      editor.blocks.tools.isWithEmptyInlineContent('bl_missing' as BlockId),
    ).toBe('never')

    const dividerId = editor.blocks.commands.insert({
      spec: { type: 'divider' },
    })
    if (!dividerId) {
      throw new Error('Expected an inserted divider')
    }

    expect(editor.blocks.tools.isWithEmptyInlineContent(dividerId)).toBe(
      'never',
    )
  })

  test('insert heading adds a heading after the current paragraph', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')

    const blockId = editor.blocks.commands.insert({
      spec: { level: 2, type: 'heading' },
    })
    if (!blockId) {
      throw new Error('Expected an inserted heading')
    }

    const context = editor.getContext()
    expect(context.state.blockOrderById).toHaveLength(2)
    expect(isParagraphBlock(nthInlineBlock(context, 0))).toBe(true)
    const heading = nthInlineBlock(context, 1)
    expect(heading.id).toBe(blockId)
    expect(isHeadingBlock(heading)).toBe(true)
    if (isHeadingBlock(heading)) {
      expect(heading.level).toBe(2)
    }
    expect(blockTexts(context)).toEqual(['Hello', ''])
    expect(editor.blocks.tools.isWithEmptyInlineContent(heading.id)).toBe(
      'empty',
    )
  })

  test('insert quote adds a quote after the current paragraph', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')

    const blockId = editor.blocks.commands.insert({ spec: { type: 'quote' } })
    if (!blockId) {
      throw new Error('Expected an inserted quote')
    }

    const context = editor.getContext()
    expect(context.state.blockOrderById).toHaveLength(2)
    expect(isParagraphBlock(nthInlineBlock(context, 0))).toBe(true)
    const quote = nthInlineBlock(context, 1)
    expect(quote.id).toBe(blockId)
    expect(isQuoteBlock(quote)).toBe(true)
    expect(blockTexts(context)).toEqual(['Hello', ''])
    expect(editor.blocks.tools.isWithEmptyInlineContent(quote.id)).toBe('empty')
  })

  test('insert numbered list item adds a numbered item after the current paragraph', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')

    const blockId = editor.blocks.commands.insert({
      spec: { type: 'numbered_list_item' },
    })
    if (!blockId) {
      throw new Error('Expected an inserted numbered list item')
    }

    const context = editor.getContext()
    expect(context.state.blockOrderById).toHaveLength(2)
    expect(isParagraphBlock(nthInlineBlock(context, 0))).toBe(true)
    const item = nthInlineBlock(context, 1)
    expect(item.id).toBe(blockId)
    expect(isNumberedListItemBlock(item)).toBe(true)
    if (isNumberedListItemBlock(item)) {
      expect(item.variant).toBe('default')
      expect(item.markerNumbering).toBe('1.')
    }
    expect(blockTexts(context)).toEqual(['Hello', ''])
    expect(editor.blocks.tools.isWithEmptyInlineContent(item.id)).toBe('empty')
  })

  test('insert uses the given spec content', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()

    const blockId = editor.blocks.commands.insert({
      spec: { content: [{ text: 'Hello', type: 'text' }], type: 'paragraph' },
    })
    if (!blockId) {
      throw new Error('Expected an inserted paragraph')
    }

    const inserted = nthInlineBlock(editor.getContext(), 1)
    const [node] = inserted.content
    if (node === undefined || !isTextNode(node)) {
      throw new Error('Expected a text node')
    }

    expect(inserted.id).toBe(blockId)
    expect(isParagraphBlock(inserted)).toBe(true)
    expect(inserted.content).toHaveLength(1)
    expect(node.text).toBe('Hello')
    expect(blockTexts(editor.getContext())).toEqual(['', 'Hello'])
    expect(requireCursor(editor.getContext())).toMatchObject({
      blockId,
      nodeId: node.id,
      offset: node.text.length,
    })
  })

  test('insert appends an empty text node when spec content ends without editable text', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()

    const blockId = editor.blocks.commands.insert({
      spec: {
        content: [{ text: 'Hello', type: 'text' }, { type: 'line_break' }],
        type: 'paragraph',
      },
    })
    if (!blockId) {
      throw new Error('Expected an inserted paragraph')
    }

    const inserted = nthInlineBlock(editor.getContext(), 1)
    const [first, second, trailing] = inserted.content

    expect(inserted.id).toBe(blockId)
    expect(inserted.content).toHaveLength(3)
    if (first === undefined || !isTextNode(first)) {
      throw new Error('Expected a leading text node')
    }
    expect(first.text).toBe('Hello')
    expect(second !== undefined && isLineBreakNode(second)).toBe(true)

    if (trailing === undefined || !isTextNode(trailing)) {
      throw new Error('Expected a trailing empty text node')
    }

    expect(isTextNode(trailing)).toBe(true)

    expect(trailing.text).toBe('')
    expect(requireCursor(editor.getContext())).toMatchObject({
      blockId,
      nodeId: trailing.id,
      offset: 0,
    })
  })

  test('insert checkbox list item respects checked', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()

    const blockId = editor.blocks.commands.insert({
      spec: { checked: true, type: 'checkbox_list_item' },
    })
    if (!blockId) {
      throw new Error('Expected an inserted checkbox list item')
    }

    const item = nthInlineBlock(editor.getContext(), 1)
    expect(item.id).toBe(blockId)
    expect(isCheckboxListItemBlock(item)).toBe(true)
    if (isCheckboxListItemBlock(item)) {
      expect(item.checked).toBe(true)
    }
  })

  test('insert numbered list item respects variant', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()

    const blockId = editor.blocks.commands.insert({
      spec: { type: 'numbered_list_item', variant: 'roman' },
    })
    if (!blockId) {
      throw new Error('Expected an inserted numbered list item')
    }

    const item = nthInlineBlock(editor.getContext(), 1)
    expect(item.id).toBe(blockId)
    expect(isNumberedListItemBlock(item)).toBe(true)
    if (isNumberedListItemBlock(item)) {
      expect(item.variant).toBe('roman')
      expect(item.markerNumbering).toBe('i.')
    }
  })

  test('insert stamps spec metadata', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()

    const blockId = editor.blocks.commands.insert({
      spec: { metadata: { source: 'import' }, type: 'quote' },
    })
    if (!blockId) {
      throw new Error('Expected an inserted quote')
    }

    const quote = nthInlineBlock(editor.getContext(), 1)
    expect(quote.id).toBe(blockId)
    expect(isQuoteBlock(quote)).toBe(true)
    expect(quote.metadata).toEqual({ source: 'import' })
  })

  test('inserts a list item, divider, and trailing paragraph', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')

    const bulletId = editor.blocks.commands.insert({
      spec: { type: 'bullet_list_item' },
    })
    const dividerId = editor.blocks.commands.insert({
      spec: { type: 'divider' },
    })
    const paragraphId = editor.blocks.commands.insert({
      pos: { type: 'end' },
      spec: { type: 'paragraph' },
    })
    if (!(bulletId && dividerId && paragraphId)) {
      throw new Error('Expected inserted bullet, divider, and paragraph')
    }

    // Divider insert always places a paragraph after the rule for the caret.

    const { state } = editor.getContext()
    const types = state.blockOrderById.map((id) => {
      const block = state.blocks.get(id)
      if (!block) {
        throw new Error(`Missing block ${id}`)
      }
      return block.__type
    })

    expect(types).toEqual([
      'paragraph',
      'bullet_list_item',
      'divider',
      'paragraph',
      'paragraph',
    ])
    expect(state.blocks.get(bulletId)?.__type).toBe('bullet_list_item')
    expect(state.blocks.get(dividerId)?.__type).toBe('divider')
    expect(state.blocks.get(paragraphId)?.__type).toBe('paragraph')
    expect(isBulletListItemBlock(nthInlineBlock(editor.getContext(), 1))).toBe(
      true,
    )
  })

  test('duplicate copies a block and move reorders it', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    editor.blocks.commands.insert({ spec: { level: 1, type: 'heading' } })

    const paragraphId = nthInlineBlock(editor.getContext(), 0).id
    const cloneId = editor.blocks.commands.duplicate(paragraphId)
    if (!cloneId) {
      throw new Error('Expected a duplicated block')
    }

    expect(nthInlineBlock(editor.getContext(), 1).id).toBe(cloneId)
    expect(blockTexts(editor.getContext())).toEqual(['Hello', 'Hello', ''])

    expect(editor.blocks.commands.move(paragraphId, { type: 'end' })).toBe(true)

    expect(blockTexts(editor.getContext())).toEqual(['Hello', '', 'Hello'])
    expect(nthInlineBlock(editor.getContext(), 2).id).toBe(paragraphId)
  })

  test('move reindexes a numbered run so 1. 2. 3. stays consecutive', () => {
    const editor = threeNumberedEditor()
    const lastId = nthInlineBlock(editor.getContext(), 2).id

    expect(editor.blocks.commands.move(lastId, { type: 'start' })).toBe(true)

    expect(blockTexts(editor.getContext())).toEqual(['C', 'A', 'B'])
    expect(numberedMarkers(editor)).toEqual(['1.', '2.', '3.'])
  })

  test('move compactifies leftover numbered markers after splitting a run', () => {
    const editor = threeNumberedEditor()
    const paragraphId = editor.blocks.commands.insert({
      pos: { type: 'end' },
      spec: { type: 'paragraph' },
    })
    if (!paragraphId) {
      throw new Error('Expected an inserted paragraph')
    }
    const middleId = nthInlineBlock(editor.getContext(), 1).id

    expect(
      editor.blocks.commands.move(middleId, {
        blockId: paragraphId,
        type: 'after',
      }),
    ).toBe(true)

    expect(nthInlineBlock(editor.getContext(), 2).__type).toBe('paragraph')
    expect(blockTexts(editor.getContext())).toEqual(['A', 'C', '', 'B'])
    expect(numberedMarkers(editor)).toEqual(['1.', '2.', '', '1.'])
  })

  test('move of a paragraph into a numbered run reindexes the split suffix', () => {
    const editor = threeNumberedEditor()
    const paragraphId = editor.blocks.commands.insert({
      pos: { type: 'end' },
      spec: { type: 'paragraph' },
    })
    if (!paragraphId) {
      throw new Error('Expected an inserted paragraph')
    }

    expect(
      editor.blocks.commands.move(paragraphId, {
        blockId: nthInlineBlock(editor.getContext(), 0).id,
        type: 'after',
      }),
    ).toBe(true)

    expect(nthInlineBlock(editor.getContext(), 1).__type).toBe('paragraph')
    expect(numberedMarkers(editor)).toEqual(['1.', '', '2.', '3.'])
  })

  test('delete skips the first empty block and removes a later block', () => {
    const editor = makeTypingEditor()
    const emptyId = firstInlineBlock(editor.getContext()).id
    const before = snapshot(editor.getContext())

    expect(editor.blocks.commands.delete(emptyId)).toBe(false)
    expect(snapshot(editor.getContext())).toEqual(before)

    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    editor.blocks.commands.insert({ spec: { level: 2, type: 'heading' } })
    const headingId = nthInlineBlock(editor.getContext(), 1).id

    expect(editor.blocks.commands.delete(headingId)).toBe(true)

    expect(editor.getContext().state.blockOrderById).toHaveLength(1)
    expect(blockTexts(editor.getContext())).toEqual(['Hello'])
  })

  test('mutate converts a paragraph to a heading and keeps id and content', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const paragraphId = firstInlineBlock(editor.getContext()).id

    expect(
      editor.blocks.commands.mutate(paragraphId, {
        kind: 'to_heading',
        level: 2,
      }),
    ).toBe(true)

    const heading = firstInlineBlock(editor.getContext())
    expect(heading.id).toBe(paragraphId)
    expect(isHeadingBlock(heading)).toBe(true)
    if (isHeadingBlock(heading)) {
      expect(heading.level).toBe(2)
    }
    expect(blockTexts(editor.getContext())).toEqual(['Hello'])
  })

  test('mutate converts a paragraph to quote, list, and checkbox', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const blockId = firstInlineBlock(editor.getContext()).id

    expect(editor.blocks.commands.mutate(blockId, { kind: 'to_quote' })).toBe(
      true,
    )
    expect(isQuoteBlock(firstInlineBlock(editor.getContext()))).toBe(true)

    expect(
      editor.blocks.commands.mutate(blockId, { kind: 'to_bullet_list_item' }),
    ).toBe(true)
    expect(isBulletListItemBlock(firstInlineBlock(editor.getContext()))).toBe(
      true,
    )

    expect(
      editor.blocks.commands.mutate(blockId, {
        kind: 'to_numbered_list_item',
      }),
    ).toBe(true)
    expect(isNumberedListItemBlock(firstInlineBlock(editor.getContext()))).toBe(
      true,
    )

    expect(
      editor.blocks.commands.mutate(blockId, {
        checked: true,
        kind: 'to_checkbox_list_item',
      }),
    ).toBe(true)
    const checkbox = firstInlineBlock(editor.getContext())
    expect(checkbox.id).toBe(blockId)
    expect(isCheckboxListItemBlock(checkbox)).toBe(true)
    if (isCheckboxListItemBlock(checkbox)) {
      expect(checkbox.checked).toBe(true)
    }
    expect(blockTexts(editor.getContext())).toEqual(['Hello'])
  })

  test('mutate of a divider is a no-op', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    const dividerId = editor.blocks.commands.insert({
      spec: { type: 'divider' },
    })
    if (!dividerId) {
      throw new Error('Expected an inserted divider')
    }
    const before = snapshot(editor.getContext())

    expect(
      editor.blocks.commands.mutate(dividerId, { kind: 'to_paragraph' }),
    ).toBe(false)
    expect(snapshot(editor.getContext())).toEqual(before)
  })

  test('patch checkbox list item sets checked and keeps the same id', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    editor.blocks.commands.insert({ spec: { type: 'checkbox_list_item' } })

    const checkbox = nthInlineBlock(editor.getContext(), 1)
    expect(isCheckboxListItemBlock(checkbox)).toBe(true)

    expect(
      editor.blocks.commands.patch({
        blockId: checkbox.id,
        spec: { checked: true, type: 'checkbox_list_item' },
      }),
    ).toBe(true)

    const patched = nthInlineBlock(editor.getContext(), 1)
    expect(patched.id).toBe(checkbox.id)
    expect(isCheckboxListItemBlock(patched)).toBe(true)
    if (isCheckboxListItemBlock(patched)) {
      expect(patched.checked).toBe(true)
    }
  })

  test('undo restores unchecked and redo restores checked', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    editor.blocks.commands.insert({ spec: { type: 'checkbox_list_item' } })
    const checkboxId = nthInlineBlock(editor.getContext(), 1).id

    editor.blocks.commands.patch({
      blockId: checkboxId,
      spec: { checked: true, type: 'checkbox_list_item' },
    })
    editor.history.commands.undo()

    const afterUndo = nthInlineBlock(editor.getContext(), 1)
    expect(afterUndo.id).toBe(checkboxId)
    if (isCheckboxListItemBlock(afterUndo)) {
      expect(afterUndo.checked).toBe(false)
    }

    editor.history.commands.redo()

    const afterRedo = nthInlineBlock(editor.getContext(), 1)
    expect(afterRedo.id).toBe(checkboxId)
    if (isCheckboxListItemBlock(afterRedo)) {
      expect(afterRedo.checked).toBe(true)
    }
  })

  test('patch checkbox list item metadata keeps checked', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    editor.blocks.commands.insert({ spec: { type: 'checkbox_list_item' } })
    const checkboxId = nthInlineBlock(editor.getContext(), 1).id

    editor.blocks.commands.patch({
      blockId: checkboxId,
      spec: { checked: true, type: 'checkbox_list_item' },
    })
    expect(
      editor.blocks.commands.patch({
        blockId: checkboxId,
        spec: { metadata: { value: { a: 1 } }, type: 'checkbox_list_item' },
      }),
    ).toBe(true)

    const patched = nthInlineBlock(editor.getContext(), 1)
    expect(isCheckboxListItemBlock(patched)).toBe(true)
    if (isCheckboxListItemBlock(patched)) {
      expect(patched.checked).toBe(true)
      expect(patched.metadata).toEqual({ a: 1 })
    }
  })

  test('patch divider sets metadata', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    editor.blocks.commands.insert({ spec: { type: 'divider' } })

    const { state } = editor.getContext()
    const dividerId = state.blockOrderById.find((id) => {
      const block = state.blocks.get(id)
      return block?.__type === 'divider'
    })
    if (!dividerId) {
      throw new Error('Expected a divider block')
    }

    expect(
      editor.blocks.commands.patch({
        blockId: dividerId,
        spec: { metadata: { value: { a: 1 } }, type: 'divider' },
      }),
    ).toBe(true)

    const patched = editor.getContext().state.blocks.get(dividerId)
    expect(patched?.__type).toBe('divider')
    expect(patched?.metadata).toEqual({ a: 1 })
  })

  test('patch checkbox list item on a paragraph is a no-op and leaves the document unchanged', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const paragraphId = firstInlineBlock(editor.getContext()).id
    const before = snapshot(editor.getContext())

    expect(
      editor.blocks.commands.patch({
        blockId: paragraphId,
        spec: { checked: true, type: 'checkbox_list_item' },
      }),
    ).toBe(false)
    expect(snapshot(editor.getContext())).toEqual(before)
  })

  test('patch heading changes level only', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    editor.blocks.commands.insert({ spec: { level: 2, type: 'heading' } })

    const heading = nthInlineBlock(editor.getContext(), 1)
    expect(isHeadingBlock(heading)).toBe(true)
    const { content } = heading

    expect(
      editor.blocks.commands.patch({
        blockId: heading.id,
        spec: { level: 3, type: 'heading' },
      }),
    ).toBe(true)

    const patched = nthInlineBlock(editor.getContext(), 1)
    expect(patched.id).toBe(heading.id)
    expect(isHeadingBlock(patched)).toBe(true)
    if (isHeadingBlock(patched)) {
      expect(patched.level).toBe(3)
      expect(patched.content).toEqual(content)
    }
  })

  test('patch heading sets metadata', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    editor.blocks.commands.insert({ spec: { level: 2, type: 'heading' } })
    const heading = nthInlineBlock(editor.getContext(), 1)

    expect(
      editor.blocks.commands.patch({
        blockId: heading.id,
        spec: { metadata: { value: { a: 1 } }, type: 'heading' },
      }),
    ).toBe(true)

    const patched = nthInlineBlock(editor.getContext(), 1)
    expect(patched.id).toBe(heading.id)
    expect(isHeadingBlock(patched)).toBe(true)
    if (isHeadingBlock(patched)) {
      expect(patched.level).toBe(2)
      expect(patched.metadata).toEqual({ a: 1 })
    }
  })

  test('patch paragraph sets metadata', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const paragraphId = firstInlineBlock(editor.getContext()).id

    expect(
      editor.blocks.commands.patch({
        blockId: paragraphId,
        spec: { metadata: { value: { a: 1 } }, type: 'paragraph' },
      }),
    ).toBe(true)

    const patched = firstInlineBlock(editor.getContext())
    expect(patched.id).toBe(paragraphId)
    expect(isParagraphBlock(patched)).toBe(true)
    expect(patched.metadata).toEqual({ a: 1 })
    expect(blockTexts(editor.getContext())).toEqual(['Hello'])
  })

  test('patch quote sets metadata', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    editor.blocks.commands.insert({ spec: { type: 'quote' } })
    const quote = nthInlineBlock(editor.getContext(), 1)

    expect(
      editor.blocks.commands.patch({
        blockId: quote.id,
        spec: { metadata: { value: { a: 1 } }, type: 'quote' },
      }),
    ).toBe(true)

    const patched = nthInlineBlock(editor.getContext(), 1)
    expect(patched.id).toBe(quote.id)
    expect(isQuoteBlock(patched)).toBe(true)
    expect(patched.metadata).toEqual({ a: 1 })
  })

  test('patch bullet list item sets metadata', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    editor.blocks.commands.insert({ spec: { type: 'bullet_list_item' } })
    const item = nthInlineBlock(editor.getContext(), 1)

    expect(
      editor.blocks.commands.patch({
        blockId: item.id,
        spec: { metadata: { value: { a: 1 } }, type: 'bullet_list_item' },
      }),
    ).toBe(true)

    const patched = nthInlineBlock(editor.getContext(), 1)
    expect(patched.id).toBe(item.id)
    expect(isBulletListItemBlock(patched)).toBe(true)
    expect(patched.metadata).toEqual({ a: 1 })
  })

  test('patch metadata replace drops source keys', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    const blockId = editor.blocks.commands.insert({
      spec: {
        metadata: { align: 'left', source: 'import' },
        type: 'quote',
      },
    })
    if (!blockId) {
      throw new Error('Expected an inserted quote')
    }

    expect(
      editor.blocks.commands.patch({
        blockId,
        spec: { metadata: { value: { a: 1 } }, type: 'quote' },
      }),
    ).toBe(true)
    expect(nthInlineBlock(editor.getContext(), 1).metadata).toEqual({ a: 1 })

    expect(
      editor.blocks.commands.patch({
        blockId,
        spec: { metadata: { policy: 'replace', value: {} }, type: 'quote' },
      }),
    ).toBe(true)
    expect(nthInlineBlock(editor.getContext(), 1).metadata).toEqual({})
  })

  test('patch metadata merge keeps source keys and overwrites overlaps', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    const blockId = editor.blocks.commands.insert({
      spec: {
        metadata: { align: 'left', source: 'import' },
        type: 'quote',
      },
    })
    if (!blockId) {
      throw new Error('Expected an inserted quote')
    }

    expect(
      editor.blocks.commands.patch({
        blockId,
        spec: {
          metadata: {
            policy: 'merge',
            value: { align: 'center', extra: 1 },
          },
          type: 'quote',
        },
      }),
    ).toBe(true)
    expect(nthInlineBlock(editor.getContext(), 1).metadata).toEqual({
      align: 'center',
      extra: 1,
      source: 'import',
    })

    expect(
      editor.blocks.commands.patch({
        blockId,
        spec: { metadata: { policy: 'merge', value: {} }, type: 'quote' },
      }),
    ).toBe(true)
    expect(nthInlineBlock(editor.getContext(), 1).metadata).toEqual({
      align: 'center',
      extra: 1,
      source: 'import',
    })
  })

  test('patch without metadata leaves the bag unchanged', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    const blockId = editor.blocks.commands.insert({
      spec: { metadata: { source: 'import' }, type: 'quote' },
    })
    if (!blockId) {
      throw new Error('Expected an inserted quote')
    }

    expect(
      editor.blocks.commands.patch({
        blockId,
        spec: { type: 'quote' },
      }),
    ).toBe(true)
    expect(nthInlineBlock(editor.getContext(), 1).metadata).toEqual({
      source: 'import',
    })
  })

  test('patch numbered list item changes variant only', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    editor.blocks.commands.insert({ spec: { type: 'numbered_list_item' } })

    const item = nthInlineBlock(editor.getContext(), 1)
    expect(isNumberedListItemBlock(item)).toBe(true)
    const { content } = item

    expect(
      editor.blocks.commands.patch({
        blockId: item.id,
        spec: { type: 'numbered_list_item', variant: 'alpha' },
      }),
    ).toBe(true)

    const patched = nthInlineBlock(editor.getContext(), 1)
    expect(patched.id).toBe(item.id)
    expect(isNumberedListItemBlock(patched)).toBe(true)
    if (isNumberedListItemBlock(patched)) {
      expect(patched.variant).toBe('alpha')
      expect(patched.markerNumbering).toBe('a.')
      expect(patched.content).toEqual(content)
    }
  })

  test('patch numbered list item sets metadata', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    editor.blocks.commands.insert({ spec: { type: 'numbered_list_item' } })
    const item = nthInlineBlock(editor.getContext(), 1)

    expect(
      editor.blocks.commands.patch({
        blockId: item.id,
        spec: {
          metadata: { value: { a: 1 } },
          type: 'numbered_list_item',
        },
      }),
    ).toBe(true)

    const patched = nthInlineBlock(editor.getContext(), 1)
    expect(patched.id).toBe(item.id)
    expect(isNumberedListItemBlock(patched)).toBe(true)
    if (isNumberedListItemBlock(patched)) {
      expect(patched.variant).toBe('default')
      expect(patched.metadata).toEqual({ a: 1 })
    }
  })

  test('patch uses the given spec content', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const paragraphId = firstInlineBlock(editor.getContext()).id

    expect(
      editor.blocks.commands.patch({
        blockId: paragraphId,
        spec: {
          content: [{ text: 'World', type: 'text' }],
          type: 'paragraph',
        },
      }),
    ).toBe(true)

    const patched = firstInlineBlock(editor.getContext())
    const [node] = patched.content
    if (node === undefined || !isTextNode(node)) {
      throw new Error('Expected a text node')
    }

    expect(patched.id).toBe(paragraphId)
    expect(isParagraphBlock(patched)).toBe(true)
    expect(patched.content).toHaveLength(1)
    expect(node.text).toBe('World')
    expect(blockTexts(editor.getContext())).toEqual(['World'])
  })
})

describe('Dactylo mentions', () => {
  const entity = { data: { name: 'John Doe' }, id: 'user-123' } as const

  test('tools report no buffer before a mention is typed', () => {
    const editor = makeMentionsEditor()
    editor.selection.commands.focus()

    expect(editor.mentions.tools.isBuffering()).toBe(false)
    expect(editor.mentions.tools.getBufferedText()).toBeNull()
  })

  test('typing the mention character starts a buffer with empty query text', () => {
    const editor = makeMentionsEditor()
    editor.selection.commands.focus()
    typeMentionQuery(editor)

    expect(editor.mentions.tools.isBuffering()).toBe(true)
    expect(editor.mentions.tools.getBufferedText()).toBe('')
    expect(blockTexts(editor.getContext())).toEqual(['@'])
  })

  test('typed characters after the opener are readable via getBufferedText', () => {
    const editor = makeMentionsEditor()
    editor.selection.commands.focus()
    typeMentionQuery(editor, 'john')

    expect(editor.mentions.tools.isBuffering()).toBe(true)
    expect(editor.mentions.tools.getBufferedText()).toBe('john')
    expect(blockTexts(editor.getContext())).toEqual(['@john'])
  })

  test('two consecutive spaces keep the mention buffer by default', () => {
    const editor = makeMentionsEditor()
    editor.selection.commands.focus()
    typeMentionQuery(editor, 'john')
    typeText(editor, ' ')
    typeText(editor, ' ')

    expect(editor.mentions.tools.isBuffering()).toBe(true)
    expect(editor.mentions.tools.getBufferedText()).toBe('john  ')
    expect(blockTexts(editor.getContext())).toEqual(['@john  '])
  })

  test('two consecutive spaces abort the mention buffer when opted in', () => {
    const editor = makeMentionsEditor({
      mentions: { abortOnConsecutiveSpaces: true },
    })
    const states: string[] = []
    editor.events.mentionBuffer.subscribe((event) => {
      states.push(event.state)
    })
    editor.selection.commands.focus()
    typeMentionQuery(editor, 'john')
    typeText(editor, ' ')
    typeText(editor, ' ')

    expect(editor.mentions.tools.isBuffering()).toBe(false)
    expect(editor.mentions.tools.getBufferedText()).toBeNull()
    expect(blockTexts(editor.getContext())).toEqual(['@john  '])
    expect(states.at(-1)).toBe('aborted')
  })

  test('starts a buffer at the start of a node or after whitespace, not mid-word', () => {
    const midWord = makeMentionsEditor()
    midWord.selection.commands.focus()
    typeText(midWord, 'hello')
    typeMentionQuery(midWord)

    expect(midWord.mentions.tools.isBuffering()).toBe(false)
    expect(midWord.mentions.tools.getBufferedText()).toBeNull()
    expect(blockTexts(midWord.getContext())).toEqual(['hello@'])

    const afterSpace = makeMentionsEditor()
    afterSpace.selection.commands.focus()
    typeText(afterSpace, 'hello ')
    typeMentionQuery(afterSpace, 'john')

    expect(afterSpace.mentions.tools.isBuffering()).toBe(true)
    expect(afterSpace.mentions.tools.getBufferedText()).toBe('john')
    expect(blockTexts(afterSpace.getContext())).toEqual(['hello @john'])
  })

  test('does not start a buffer by default', () => {
    const editor = makeEditor()
    editor.selection.commands.focus()
    typeMentionQuery(editor, 'john')

    expect(editor.mentions.tools.isBuffering()).toBe(false)
    expect(editor.mentions.tools.getBufferedText()).toBeNull()
    expect(blockTexts(editor.getContext())).toEqual(['@john'])
  })

  test('does not start a buffer when mentions are disabled', () => {
    const editor = makeMentionsEditor({ mentions: { enabled: false } })
    editor.selection.commands.focus()
    typeMentionQuery(editor, 'john')

    expect(editor.mentions.tools.isBuffering()).toBe(false)
    expect(editor.mentions.tools.getBufferedText()).toBeNull()
    expect(blockTexts(editor.getContext())).toEqual(['@john'])
  })

  test('uses the configured mention character', () => {
    const editor = makeMentionsEditor({ mentions: { character: '#' } })
    editor.selection.commands.focus()
    typeMentionQuery(editor, 'room', '#')

    expect(editor.mentions.tools.isBuffering()).toBe(true)
    expect(editor.mentions.tools.getBufferedText()).toBe('room')
    expect(blockTexts(editor.getContext())).toEqual(['#room'])
  })

  test('confirm inserts a mention node and releases the buffer', () => {
    const editor = makeMentionsEditor()
    editor.selection.commands.focus()
    typeMentionQuery(editor, 'john')

    expect(
      editor.mentions.commands.confirm({
        entity,
        metadata: { bgColor: 'blue' },
      }),
    ).toBe(true)

    expect(editor.mentions.tools.isBuffering()).toBe(false)
    expect(editor.mentions.tools.getBufferedText()).toBeNull()

    const mention = firstInlineBlock(editor.getContext()).content.find(
      isMentionNode,
    )
    if (!mention) {
      throw new Error('Expected a mention node')
    }
    expect(mention.entity).toEqual(entity)
    expect(mention.metadata).toEqual({ bgColor: 'blue' })
    expect(blockTexts(editor.getContext())).toEqual([' '])
  })

  test('confirm stamps initial mention metadata when none is provided', () => {
    const editor = makeMentionsEditor({
      mentions: { initialMetadata: { bgColor: 'magenta' } },
    })
    editor.selection.commands.focus()
    typeMentionQuery(editor, 'john')

    expect(editor.mentions.commands.confirm({ entity })).toBe(true)

    const mention = firstInlineBlock(editor.getContext()).content.find(
      isMentionNode,
    )
    if (!mention) {
      throw new Error('Expected a mention node')
    }
    expect(mention.metadata).toEqual({ bgColor: 'magenta' })
  })

  test('extract returns the confirmed mention and works while read-only', () => {
    const editor = makeMentionsEditor()
    editor.selection.commands.focus()
    typeMentionQuery(editor, 'john')
    expect(editor.mentions.commands.confirm({ entity })).toBe(true)

    const node = firstInlineBlock(editor.getContext()).content.find(
      isMentionNode,
    )
    if (!node) {
      throw new Error('Expected a mention node')
    }

    const extracted = editor.mentions.tools.extract(node.uid)
    const json = editor.export.toJSON()

    expect(extracted).not.toHaveProperty('id')
    expect(extracted?.uid).toBe(node.uid)
    expect(extracted).not.toHaveProperty('discussions')
    expect(extracted?.type).toBe('mention')
    expect(extracted?.entity).toEqual(entity)
    expect(extracted?.neighbors).toEqual({ next: [], prev: [] })
    const [exportedBlock] = json.blocks
    if (!exportedBlock) {
      throw new Error('Expected an exported block')
    }
    expect(extracted?.block).toEqual(omitBlockDiscussions(exportedBlock))
    expect(extracted?.block).not.toBe(exportedBlock)
    if (exportedBlock.type === 'divider') {
      throw new Error('Expected a paragraph export')
    }
    expect(exportedBlock.content[0]).toHaveProperty('discussions')
    const exportedMention = exportedBlock.content.find(
      (inline) => inline.type === 'mention',
    )
    expect(exportedMention).toHaveProperty('uid', node.uid)
    expect(exportedMention).not.toHaveProperty('id')

    editor.setEditable(false)
    expect(editor.mentions.tools.extract(node.uid)?.type).toBe('mention')
    expect(editor.mentions.tools.extract(generateMentionUID())).toBeNull()
  })

  test('extract includes neighboring blocks when requested', () => {
    const editor = makeMentionsEditor()
    editor.selection.commands.focus()
    typeMentionQuery(editor, 'john')
    expect(editor.mentions.commands.confirm({ entity })).toBe(true)

    const node = firstInlineBlock(editor.getContext()).content.find(
      isMentionNode,
    )
    if (!node) {
      throw new Error('Expected a mention node')
    }

    hardBreak(editor)
    typeText(editor, 'after')

    const extracted = editor.mentions.tools.extract(node.uid, { neighbors: 1 })
    const json = editor.export.toJSON()

    expect(extracted?.neighbors.prev).toEqual([])
    expect(extracted?.neighbors.next).toHaveLength(1)
    const [exportedBlock, exportedNeighbor] = json.blocks
    if (!exportedBlock || !exportedNeighbor) {
      throw new Error('Expected exported mention block and neighbor')
    }
    expect(extracted?.block).toEqual(omitBlockDiscussions(exportedBlock))
    expect(extracted?.block).not.toBe(exportedBlock)
    expect(extracted?.neighbors.next[0]).toEqual(
      omitBlockDiscussions(exportedNeighbor),
    )
    expect(extracted?.neighbors.next[0]).not.toBe(exportedNeighbor)
  })

  test('extract finds a mention by uid after JSON import on another editor', () => {
    const editor = makeMentionsEditor()
    editor.selection.commands.focus()
    typeMentionQuery(editor, 'john')
    expect(editor.mentions.commands.confirm({ entity })).toBe(true)

    const node = firstInlineBlock(editor.getContext()).content.find(
      isMentionNode,
    )
    if (!node) {
      throw new Error('Expected a mention node')
    }

    const imported = makeMentionsEditor({
      initialContent: editor.export.toJSON(),
    })
    const extracted = imported.mentions.tools.extract(node.uid)

    expect(extracted?.uid).toBe(node.uid)
    expect(extracted?.entity).toEqual(entity)
    expect(extracted?.type).toBe('mention')
  })

  test('confirm and dismiss return false when no buffer is active', () => {
    const editor = makeMentionsEditor()
    editor.selection.commands.focus()

    expect(editor.mentions.commands.confirm({ entity })).toBe(false)
    expect(editor.mentions.commands.dismiss()).toBe(false)
    expect(blockTexts(editor.getContext())).toEqual([''])
  })

  test('dismiss aborts the buffer and leaves the query as text', () => {
    const editor = makeMentionsEditor()
    editor.selection.commands.focus()
    typeMentionQuery(editor, 'john')

    expect(editor.mentions.commands.dismiss()).toBe(true)

    expect(editor.mentions.tools.isBuffering()).toBe(false)
    expect(editor.mentions.tools.getBufferedText()).toBeNull()
    expect(blockTexts(editor.getContext())).toEqual(['@john'])
    expect(
      firstInlineBlock(editor.getContext()).content.some(isMentionNode),
    ).toBe(false)

    const block = firstInlineBlock(editor.getContext())
    const [node] = block.content
    if (!node || !isTextNode(node)) {
      throw new Error('Expected a text node')
    }
    expect(requireCursor(editor.getContext())).toMatchObject({
      blockId: block.id,
      nodeId: node.id,
      offset: 5,
    })
  })

  test('dismiss pins the caret at the query end after a prefix', () => {
    const editor = makeMentionsEditor()
    editor.selection.commands.focus()
    typeText(editor, 'hello ')
    typeMentionQuery(editor, 'john')

    expect(editor.mentions.commands.dismiss()).toBe(true)

    expect(blockTexts(editor.getContext())).toEqual(['hello @john'])
    expect(requireCursor(editor.getContext()).offset).toBe(11)
  })

  test('dismiss pins the caret after an empty query opener', () => {
    const editor = makeMentionsEditor()
    editor.selection.commands.focus()
    typeMentionQuery(editor)

    expect(editor.mentions.commands.dismiss()).toBe(true)

    expect(blockTexts(editor.getContext())).toEqual(['@'])
    expect(editor.mentions.tools.isBuffering()).toBe(false)
    expect(requireCursor(editor.getContext()).offset).toBe(1)
  })

  test('undo after dismiss restores the last typing step without restarting the buffer', () => {
    const editor = makeMentionsEditor()
    editor.selection.commands.focus()
    typeMentionQuery(editor, 'john')
    editor.mentions.commands.dismiss()

    editor.history.commands.undo()

    expect(blockTexts(editor.getContext())).toEqual(['@'])
    expect(editor.mentions.tools.isBuffering()).toBe(false)
  })

  test('undo after confirm restores the query without restarting the buffer', () => {
    const editor = makeMentionsEditor()
    editor.selection.commands.focus()
    typeMentionQuery(editor, 'john')
    editor.mentions.commands.confirm({ entity })

    editor.history.commands.undo()

    expect(blockTexts(editor.getContext())).toEqual(['@john'])
    expect(editor.mentions.tools.isBuffering()).toBe(false)
    expect(
      firstInlineBlock(editor.getContext()).content.some(isMentionNode),
    ).toBe(false)
  })

  test('undo while buffering keeps the buffer when the opener remains', () => {
    const editor = makeMentionsEditor()
    editor.selection.commands.focus()
    typeMentionQuery(editor, 'john')

    editor.history.commands.undo()

    expect(blockTexts(editor.getContext())).toEqual(['@'])
    expect(editor.mentions.tools.isBuffering()).toBe(true)
    expect(editor.mentions.tools.getBufferedText()).toBe('')
  })

  test('undo while buffering aborts when the opener is removed', () => {
    const editor = makeMentionsEditor()
    const states: string[] = []
    editor.events.mentionBuffer.subscribe((event) => {
      states.push(event.state)
    })
    editor.selection.commands.focus()
    typeMentionQuery(editor, 'john')

    editor.history.commands.undo()
    editor.history.commands.undo()

    expect(blockTexts(editor.getContext())).toEqual([''])
    expect(editor.mentions.tools.isBuffering()).toBe(false)
    expect(editor.mentions.tools.getBufferedText()).toBeNull()
    expect(states.at(-1)).toBe('aborted')
  })

  test('undo of a coalesced opener and query aborts the buffer', () => {
    const editor = makeMentionsEditor()
    editor.selection.commands.focus()
    typeText(editor, '@')
    for (const character of 'john') {
      typeText(editor, character)
    }

    expect(editor.mentions.tools.isBuffering()).toBe(true)
    editor.history.commands.undo()

    expect(blockTexts(editor.getContext())).toEqual([''])
    expect(editor.mentions.tools.isBuffering()).toBe(false)
  })

  test('redo after leftover-opener undo restores the query in the buffer', () => {
    const editor = makeMentionsEditor()
    editor.selection.commands.focus()
    typeMentionQuery(editor, 'john')
    editor.history.commands.undo()

    editor.history.commands.redo()

    expect(blockTexts(editor.getContext())).toEqual(['@john'])
    expect(editor.mentions.tools.isBuffering()).toBe(true)
    expect(editor.mentions.tools.getBufferedText()).toBe('john')
  })

  test('Backspace trims the mention query and aborts when the opener is deleted', () => {
    const editor = makeMentionsEditor()
    editor.selection.commands.focus()
    typeMentionQuery(editor, 'john')

    deleteBackward(editor)

    expect(blockTexts(editor.getContext())).toEqual(['@joh'])
    expect(editor.mentions.tools.isBuffering()).toBe(true)
    expect(editor.mentions.tools.getBufferedText()).toBe('joh')

    deleteBackward(editor)
    deleteBackward(editor)
    deleteBackward(editor)

    expect(blockTexts(editor.getContext())).toEqual(['@'])
    expect(editor.mentions.tools.isBuffering()).toBe(true)
    expect(editor.mentions.tools.getBufferedText()).toBe('')

    deleteBackward(editor)

    expect(blockTexts(editor.getContext())).toEqual([''])
    expect(editor.mentions.tools.isBuffering()).toBe(false)
  })

  test('Enter while buffering aborts and leaves the query as text', () => {
    const editor = makeMentionsEditor()
    editor.selection.commands.focus()
    typeMentionQuery(editor, 'john')

    hardBreak(editor)

    expect(blockTexts(editor.getContext())).toEqual(['@john', ''])
    expect(editor.mentions.tools.isBuffering()).toBe(false)
  })

  test('Escape while buffering aborts and leaves the query as text', () => {
    const editor = makeMentionsEditor()
    editor.selection.commands.focus()
    typeMentionQuery(editor, 'john')

    expect(pressShortcut(editor, 'Escape')).toBe(true)

    expect(blockTexts(editor.getContext())).toEqual(['@john'])
    expect(editor.mentions.tools.isBuffering()).toBe(false)
    expect(editor.getContext().selection).not.toBeNull()
    expect(requireCursor(editor.getContext()).offset).toBe(5)
  })

  test('already-prevented Escape after dismiss does not clear the caret', () => {
    const editor = makeMentionsEditor()
    editor.selection.commands.focus()
    typeMentionQuery(editor, 'john')
    editor.mentions.commands.dismiss()

    const handled = pressShortcut(editor, 'Escape', { defaultPrevented: true })

    expect(handled).toBe(false)
    expect(blockTexts(editor.getContext())).toEqual(['@john'])
    expect(requireCursor(editor.getContext()).offset).toBe(5)
  })

  test('Mod+A while buffering aborts the buffer', () => {
    const editor = makeMentionsEditor()
    editor.selection.commands.focus()
    typeMentionQuery(editor, 'john')

    expect(pressShortcut(editor, 'KeyA', { meta: true })).toBe(true)

    expect(blockTexts(editor.getContext())).toEqual(['@john'])
    expect(editor.mentions.tools.isBuffering()).toBe(false)
  })

  test('Backspace after Mod+A leaves leftover query as plain text', () => {
    const editor = makeMentionsEditor()
    editor.selection.commands.focus()
    typeMentionQuery(editor, 'john')

    expect(pressShortcut(editor, 'KeyA', { meta: true })).toBe(true)
    deleteBackward(editor)

    expect(blockTexts(editor.getContext())).toEqual([''])
    expect(editor.mentions.tools.isBuffering()).toBe(false)
  })

  test('commands and tools emit events', () => {
    const editor = makeMentionsEditor()
    const commands: DactyloCommandEvent[] = []
    const tools: DactyloToolEvent[] = []
    editor.events.commands.subscribe((event) => {
      commands.push(event)
    })
    editor.events.tools.subscribe((event) => {
      tools.push(event)
    })

    editor.selection.commands.focus()
    typeMentionQuery(editor, 'john')
    editor.mentions.tools.isBuffering()
    editor.mentions.tools.getBufferedText()
    editor.mentions.commands.confirm({ entity }, 'ai-agent')

    expect(tools).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          result: true,
          status: 'success',
          tool: 'mentions/is-buffering',
        }),
        expect.objectContaining({
          result: 'john',
          status: 'success',
          tool: 'mentions/get-buffered-text',
        }),
      ]),
    )
    expect(commands).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          command: 'mentions/confirm-buffer',
          payload: {
            entity: { data: JSON.stringify(entity.data), id: entity.id },
            metadata: undefined,
            source: 'ai-agent',
          },
          result: true,
          status: 'success',
        }),
      ]),
    )
  })

  test('events.mention tracks started, buffering, released, and aborted', () => {
    const confirmed = makeMentionsEditor()
    const confirmEvents: string[] = []
    confirmed.events.mentionBuffer.subscribe((event) => {
      confirmEvents.push(`${event.state}:${event.bufferedText ?? ''}`)
    })
    confirmed.selection.commands.focus()
    typeMentionQuery(confirmed, 'john')
    confirmed.mentions.commands.confirm({ entity })

    expect(confirmEvents).toEqual(['started:', 'buffering:john', 'released:'])

    const dismissed = makeMentionsEditor()
    const dismissEvents: string[] = []
    dismissed.events.mentionBuffer.subscribe((event) => {
      dismissEvents.push(event.state)
    })
    dismissed.selection.commands.focus()
    typeMentionQuery(dismissed, 'john')
    dismissed.mentions.commands.dismiss()

    expect(dismissEvents).toEqual(['started', 'buffering', 'aborted'])
  })

  test('events.mentionDidCreated fires after confirm with the created mention', () => {
    const editor = makeMentionsEditor()
    const events: MentionDidCreatedEvent[] = []
    editor.events.mentionDidCreated.subscribe((event) => {
      events.push(event)
    })
    editor.selection.commands.focus()
    typeMentionQuery(editor, 'john')

    expect(
      editor.mentions.commands.confirm({
        entity,
        metadata: { bgColor: 'blue' },
      }),
    ).toBe(true)

    const block = firstInlineBlock(editor.getContext())
    const mention = block.content.find(isMentionNode)
    if (!mention) {
      throw new Error('Expected a mention node')
    }

    expect(events).toEqual([
      {
        createdAt: mention.createdAt,
        entity,
        from: 'confirm-buffered-inline-mention',
        metadata: { bgColor: 'blue' },
        uid: mention.uid,
        source: 'user',
      },
    ])

    editor.history.commands.undo()
    expect(events).toHaveLength(1)
  })

  test('events.mentionDidCreated does not fire on dismiss or failed confirm', () => {
    const idle = makeMentionsEditor()
    const idleEvents: MentionDidCreatedEvent[] = []
    idle.events.mentionDidCreated.subscribe((event) => {
      idleEvents.push(event)
    })
    idle.selection.commands.focus()
    expect(idle.mentions.commands.confirm({ entity })).toBe(false)
    expect(idleEvents).toEqual([])

    const dismissed = makeMentionsEditor()
    const dismissEvents: MentionDidCreatedEvent[] = []
    dismissed.events.mentionDidCreated.subscribe((event) => {
      dismissEvents.push(event)
    })
    dismissed.selection.commands.focus()
    typeMentionQuery(dismissed, 'john')
    expect(dismissed.mentions.commands.dismiss()).toBe(true)
    expect(dismissEvents).toEqual([])
  })

  test('confirm records the transaction source', () => {
    const editor = makeMentionsEditor()
    const applied: Transaction[] = []
    const created: MentionDidCreatedEvent[] = []
    editor.events.transactionDidApply.subscribe((transaction) => {
      applied.push(transaction)
    })
    editor.events.mentionDidCreated.subscribe((event) => {
      created.push(event)
    })

    editor.selection.commands.focus()
    typeMentionQuery(editor, 'john')
    editor.mentions.commands.confirm({ entity }, 'ai-agent')

    expect(applied.at(-1)?.policy).toEqual(
      expect.objectContaining({
        source: 'ai-agent',
      }),
    )
    expect(created).toEqual([
      expect.objectContaining({
        from: 'confirm-buffered-inline-mention',
        source: 'ai-agent',
      }),
    ])
  })

  test('commands are no-ops and tools return fallbacks while read-only', () => {
    const editor = makeMentionsEditor()
    editor.selection.commands.focus()
    typeMentionQuery(editor, 'john')
    editor.setEditable(false)

    expect(editor.mentions.tools.isBuffering()).toBe(false)
    expect(editor.mentions.tools.getBufferedText()).toBeNull()
    expect(editor.mentions.commands.confirm({ entity })).toBe(false)
    expect(editor.mentions.commands.dismiss()).toBe(false)
    expect(blockTexts(editor.getContext())).toEqual(['@john'])

    editor.setEditable(true)
    expect(editor.mentions.tools.isBuffering()).toBe(true)
    expect(editor.mentions.tools.getBufferedText()).toBe('john')
  })

  test('events.mentionDidCreated fires after insert with mention content', () => {
    const editor = makeTypingEditor()
    const events: MentionDidCreatedEvent[] = []
    editor.events.mentionDidCreated.subscribe((event) => {
      events.push(event)
    })
    editor.selection.commands.focus()

    const blockId = editor.blocks.commands.insert({
      spec: {
        content: [
          { entity, metadata: { bgColor: 'blue' }, type: 'mention' },
          { text: 'hello', type: 'text' },
        ],
        type: 'paragraph',
      },
    })
    if (!blockId) {
      throw new Error('Expected an inserted paragraph')
    }

    const inserted = nthInlineBlock(editor.getContext(), 1)
    const mention = inserted.content.find(isMentionNode)
    if (!mention) {
      throw new Error('Expected a mention node')
    }

    expect(events).toEqual([
      {
        createdAt: mention.createdAt,
        entity,
        from: 'insert-block',
        metadata: { bgColor: 'blue' },
        uid: mention.uid,
        source: 'user',
      },
    ])
  })

  test('events.mentionDidCreated records the insert source and each mention', () => {
    const editor = makeTypingEditor()
    const events: MentionDidCreatedEvent[] = []
    editor.events.mentionDidCreated.subscribe((event) => {
      events.push(event)
    })
    editor.selection.commands.focus()

    const other = { data: { name: 'Jane' }, id: 'user-456' } as const
    const blockId = editor.blocks.commands.insert(
      {
        spec: {
          content: [
            { entity, type: 'mention' },
            { entity: other, type: 'mention' },
          ],
          type: 'quote',
        },
      },
      'ai-agent',
    )
    if (!blockId) {
      throw new Error('Expected an inserted quote')
    }

    const inserted = nthInlineBlock(editor.getContext(), 1)
    const mentions = inserted.content.filter(isMentionNode)
    const [first, second] = mentions
    if (!(first && second)) {
      throw new Error('Expected two mention nodes')
    }

    expect(first.uid).not.toBe(second.uid)
    expect(events).toEqual([
      {
        createdAt: first.createdAt,
        entity,
        from: 'insert-block',
        metadata: {},
        uid: first.uid,
        source: 'ai-agent',
      },
      {
        createdAt: second.createdAt,
        entity: other,
        from: 'insert-block',
        metadata: {},
        uid: second.uid,
        source: 'ai-agent',
      },
    ])
  })

  test('events.mentionDidCreated does not fire when insert has no mentions', () => {
    const editor = makeTypingEditor()
    const events: MentionDidCreatedEvent[] = []
    editor.events.mentionDidCreated.subscribe((event) => {
      events.push(event)
    })
    editor.selection.commands.focus()

    expect(
      editor.blocks.commands.insert({
        spec: { content: [{ text: 'Hello', type: 'text' }], type: 'paragraph' },
      }),
    ).not.toBeNull()
    expect(
      editor.blocks.commands.insert({ spec: { type: 'divider' } }),
    ).not.toBeNull()

    expect(events).toEqual([])
  })

  test('events.mentionDidCreated fires after patch with mention content', () => {
    const editor = makeTypingEditor()
    const events: MentionDidCreatedEvent[] = []
    editor.events.mentionDidCreated.subscribe((event) => {
      events.push(event)
    })
    editor.selection.commands.focus()
    typeText(editor, 'Hello')

    const blockId = firstInlineBlock(editor.getContext()).id
    expect(
      editor.blocks.commands.patch({
        blockId,
        spec: {
          content: [{ entity, metadata: { bgColor: 'blue' }, type: 'mention' }],
          type: 'paragraph',
        },
      }),
    ).toBe(true)

    const patched = firstInlineBlock(editor.getContext())
    const mention = patched.content.find(isMentionNode)
    if (!mention) {
      throw new Error('Expected a mention node')
    }

    expect(events).toEqual([
      {
        createdAt: mention.createdAt,
        entity,
        from: 'patch-block',
        metadata: { bgColor: 'blue' },
        uid: mention.uid,
        source: 'user',
      },
    ])
  })

  test('events.mentionDidCreated does not fire when patch keeps or omits mentions', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    const blockId = firstInlineBlock(editor.getContext()).id
    expect(
      editor.blocks.commands.patch({
        blockId,
        spec: {
          content: [{ entity, type: 'mention' }],
          type: 'paragraph',
        },
      }),
    ).toBe(true)

    const events: MentionDidCreatedEvent[] = []
    editor.events.mentionDidCreated.subscribe((event) => {
      events.push(event)
    })

    expect(
      editor.blocks.commands.patch({
        blockId,
        spec: { metadata: { value: { a: 1 } }, type: 'paragraph' },
      }),
    ).toBe(true)
    expect(
      editor.blocks.commands.patch({
        blockId,
        spec: { content: [], type: 'paragraph' },
      }),
    ).toBe(true)
    expect(
      editor.blocks.commands.patch({
        blockId,
        spec: { content: [{ text: 'Hello', type: 'text' }], type: 'paragraph' },
      }),
    ).toBe(true)

    expect(events).toEqual([])
  })

  test('events.mentionDidCreated fires after duplicating a block that has mentions', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    const sourceId = editor.blocks.commands.insert({
      spec: {
        content: [{ entity, metadata: { bgColor: 'blue' }, type: 'mention' }],
        type: 'paragraph',
      },
    })
    if (!sourceId) {
      throw new Error('Expected an inserted paragraph')
    }

    const events: MentionDidCreatedEvent[] = []
    editor.events.mentionDidCreated.subscribe((event) => {
      events.push(event)
    })

    const cloneId = editor.blocks.commands.duplicate(sourceId)
    if (!cloneId) {
      throw new Error('Expected a duplicated block')
    }

    const clone = nthInlineBlock(editor.getContext(), 2)
    const mention = clone.content.find(isMentionNode)
    if (!mention) {
      throw new Error('Expected a cloned mention node')
    }

    expect(clone.id).toBe(cloneId)
    expect(clone.id).not.toBe(sourceId)
    const sourceBlock = editor.getContext().state.blocks.get(sourceId)
    const sourceMention =
      sourceBlock && 'content' in sourceBlock
        ? sourceBlock.content.find(isMentionNode)
        : undefined
    if (!sourceMention) {
      throw new Error('Expected a source mention node')
    }
    expect(mention.uid).not.toBe(sourceMention.uid)
    expect(events).toEqual([
      {
        createdAt: mention.createdAt,
        entity,
        from: 'duplicate-block',
        metadata: { bgColor: 'blue' },
        uid: mention.uid,
        source: 'user',
      },
    ])
  })

  test('events.mentionDidCreated does not fire when duplicating a block without mentions', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')

    const events: MentionDidCreatedEvent[] = []
    editor.events.mentionDidCreated.subscribe((event) => {
      events.push(event)
    })

    const sourceId = firstInlineBlock(editor.getContext()).id
    const cloneId = editor.blocks.commands.duplicate(sourceId)
    if (!cloneId) {
      throw new Error('Expected a duplicated block')
    }

    const dividerId = editor.blocks.commands.insert({
      spec: { type: 'divider' },
    })
    if (!dividerId) {
      throw new Error('Expected an inserted divider')
    }
    const duplicatedDividerId = editor.blocks.commands.duplicate(dividerId)
    if (!duplicatedDividerId) {
      throw new Error('Expected a duplicated divider')
    }

    expect(cloneId).not.toBe(sourceId)
    expect(duplicatedDividerId).not.toBe(dividerId)
    expect(events).toEqual([])
  })
})

describe('Dactylo command trigger', () => {
  test('undo while buffering keeps the buffer when the opener remains', () => {
    const editor = makeCommandTriggerEditor()
    const events: { bufferedText: string | null; state: string }[] = []
    editor.events.commandTriggerBuffer.subscribe((event) => {
      events.push({ bufferedText: event.bufferedText, state: event.state })
    })
    editor.selection.commands.focus()
    typeCommandQuery(editor, 'foo')

    editor.history.commands.undo()

    expect(blockTexts(editor.getContext())).toEqual(['/'])
    expect(events.at(-1)).toEqual({ bufferedText: '', state: 'buffering' })
  })

  test('undo while buffering aborts when the opener is removed', () => {
    const editor = makeCommandTriggerEditor()
    const states: string[] = []
    editor.events.commandTriggerBuffer.subscribe((event) => {
      states.push(event.state)
    })
    editor.selection.commands.focus()
    typeCommandQuery(editor, 'foo')

    editor.history.commands.undo()
    editor.history.commands.undo()

    expect(blockTexts(editor.getContext())).toEqual([''])
    expect(states.at(-1)).toBe('aborted')
  })

  test('Backspace trims the command trigger query', () => {
    const editor = makeCommandTriggerEditor()
    const events: { bufferedText: string | null; state: string }[] = []
    editor.events.commandTriggerBuffer.subscribe((event) => {
      events.push({ bufferedText: event.bufferedText, state: event.state })
    })
    editor.selection.commands.focus()
    typeCommandQuery(editor, 'foo')

    deleteBackward(editor)

    expect(blockTexts(editor.getContext())).toEqual(['/fo'])
    expect(events.at(-1)).toEqual({ bufferedText: 'fo', state: 'buffering' })
  })

  test('two consecutive spaces keep the command trigger buffer by default', () => {
    const editor = makeCommandTriggerEditor()
    editor.selection.commands.focus()
    typeCommandQuery(editor, 'foo')
    typeText(editor, ' ')
    typeText(editor, ' ')

    expect(editor.commandTrigger.tools.isBuffering()).toBe(true)
    expect(editor.commandTrigger.tools.getBufferedText()).toBe('foo  ')
    expect(blockTexts(editor.getContext())).toEqual(['/foo  '])
  })

  test('a single trailing space keeps the command trigger buffer when abort is opted in', () => {
    const editor = makeCommandTriggerEditor({
      commandTrigger: { abortOnConsecutiveSpaces: true },
    })
    editor.selection.commands.focus()
    typeCommandQuery(editor, 'foo')
    typeText(editor, ' ')

    expect(editor.commandTrigger.tools.isBuffering()).toBe(true)
    expect(editor.commandTrigger.tools.getBufferedText()).toBe('foo ')
    expect(blockTexts(editor.getContext())).toEqual(['/foo '])
  })

  test('a single space between words keeps the command trigger buffer when abort is opted in', () => {
    const editor = makeCommandTriggerEditor({
      commandTrigger: { abortOnConsecutiveSpaces: true },
    })
    editor.selection.commands.focus()
    typeCommandQuery(editor, 'foo')
    typeText(editor, ' ')
    typeText(editor, 'bar')

    expect(editor.commandTrigger.tools.isBuffering()).toBe(true)
    expect(editor.commandTrigger.tools.getBufferedText()).toBe('foo bar')
    expect(blockTexts(editor.getContext())).toEqual(['/foo bar'])
  })

  test('two consecutive trailing spaces abort the command trigger buffer when opted in', () => {
    const editor = makeCommandTriggerEditor({
      commandTrigger: { abortOnConsecutiveSpaces: true },
    })
    const states: string[] = []
    editor.events.commandTriggerBuffer.subscribe((event) => {
      states.push(event.state)
    })
    editor.selection.commands.focus()
    typeCommandQuery(editor, 'foo')
    typeText(editor, ' ')
    typeText(editor, ' ')

    expect(editor.commandTrigger.tools.isBuffering()).toBe(false)
    expect(editor.commandTrigger.tools.getBufferedText()).toBeNull()
    expect(blockTexts(editor.getContext())).toEqual(['/foo  '])
    expect(states.at(-1)).toBe('aborted')
  })

  test('two consecutive spaces after a bare opener abort the command trigger buffer when opted in', () => {
    const editor = makeCommandTriggerEditor({
      commandTrigger: { abortOnConsecutiveSpaces: true },
    })
    editor.selection.commands.focus()
    typeCommandQuery(editor)
    typeText(editor, ' ')
    typeText(editor, ' ')

    expect(editor.commandTrigger.tools.isBuffering()).toBe(false)
    expect(blockTexts(editor.getContext())).toEqual(['/  '])
  })

  test('interior consecutive spaces keep the command trigger buffer when abort is opted in', () => {
    const editor = makeCommandTriggerEditor({
      commandTrigger: { abortOnConsecutiveSpaces: true },
    })
    editor.selection.commands.focus()
    typeCommandQuery(editor, 'foo  bar')

    expect(editor.commandTrigger.tools.isBuffering()).toBe(true)
    expect(editor.commandTrigger.tools.getBufferedText()).toBe('foo  bar')
    expect(blockTexts(editor.getContext())).toEqual(['/foo  bar'])
  })

  test('aborting on two trailing spaces does not autolink a URL in the leftover query', () => {
    const editor = makeCommandTriggerEditor({
      commandTrigger: { abortOnConsecutiveSpaces: true },
    })
    editor.selection.commands.focus()
    typeCommandQuery(editor, 'https://example.com')
    typeText(editor, ' ')
    typeText(editor, ' ')

    expect(editor.commandTrigger.tools.isBuffering()).toBe(false)
    expect(firstInlineBlock(editor.getContext()).content.some(isLinkNode)).toBe(
      false,
    )
    expect(blockTexts(editor.getContext())).toEqual(['/https://example.com  '])
  })

  test('Escape while buffering aborts and pins the caret at the query end', () => {
    const editor = makeCommandTriggerEditor()
    const states: string[] = []
    editor.events.commandTriggerBuffer.subscribe((event) => {
      states.push(event.state)
    })
    editor.selection.commands.focus()
    typeCommandQuery(editor, 'foo')

    expect(pressShortcut(editor, 'Escape')).toBe(true)

    expect(blockTexts(editor.getContext())).toEqual(['/foo'])
    expect(states.at(-1)).toBe('aborted')
    expect(editor.getContext().selection).not.toBeNull()
    expect(requireCursor(editor.getContext()).offset).toBe(4)
  })

  test('confirm deletes the query and releases the buffer', () => {
    const editor = makeCommandTriggerEditor()
    editor.selection.commands.focus()
    typeCommandQuery(editor, 'foo')

    expect(editor.commandTrigger.commands.confirm()).toBe(true)

    expect(editor.commandTrigger.tools.isBuffering()).toBe(false)
    expect(editor.commandTrigger.tools.getBufferedText()).toBeNull()
    expect(blockTexts(editor.getContext())).toEqual([''])
    expect(requireCursor(editor.getContext()).offset).toBe(0)
  })

  test('confirm deletes only the opener and query after a prefix', () => {
    const editor = makeCommandTriggerEditor()
    editor.selection.commands.focus()
    typeText(editor, 'hello ')
    typeCommandQuery(editor, 'foo')

    expect(editor.commandTrigger.commands.confirm()).toBe(true)

    expect(blockTexts(editor.getContext())).toEqual(['hello '])
    expect(requireCursor(editor.getContext()).offset).toBe(6)
  })

  test('confirm deletes a bare opener', () => {
    const editor = makeCommandTriggerEditor()
    editor.selection.commands.focus()
    typeCommandQuery(editor)

    expect(editor.commandTrigger.commands.confirm()).toBe(true)

    expect(blockTexts(editor.getContext())).toEqual([''])
    expect(editor.commandTrigger.tools.isBuffering()).toBe(false)
    expect(requireCursor(editor.getContext()).offset).toBe(0)
  })

  test('confirm and dismiss return false when no buffer is active', () => {
    const editor = makeCommandTriggerEditor()
    editor.selection.commands.focus()

    expect(editor.commandTrigger.commands.confirm()).toBe(false)
    expect(editor.commandTrigger.commands.dismiss()).toBe(false)
    expect(blockTexts(editor.getContext())).toEqual([''])
  })

  test('undo after confirm restores the query without restarting the buffer', () => {
    const editor = makeCommandTriggerEditor()
    editor.selection.commands.focus()
    typeCommandQuery(editor, 'foo')
    editor.commandTrigger.commands.confirm()

    editor.history.commands.undo()

    expect(blockTexts(editor.getContext())).toEqual(['/foo'])
    expect(editor.commandTrigger.tools.isBuffering()).toBe(false)
  })

  test('events.commandTriggerBuffer fires released after confirm', () => {
    const editor = makeCommandTriggerEditor()
    const events: string[] = []
    editor.events.commandTriggerBuffer.subscribe((event) => {
      events.push(`${event.state}:${event.bufferedText ?? ''}`)
    })
    editor.selection.commands.focus()
    typeCommandQuery(editor, 'foo')
    editor.commandTrigger.commands.confirm()

    expect(events).toEqual(['started:', 'buffering:foo', 'released:'])
  })

  test('confirm records the transaction source', () => {
    const editor = makeCommandTriggerEditor()
    const applied: Transaction[] = []
    editor.events.transactionDidApply.subscribe((transaction) => {
      applied.push(transaction)
    })

    editor.selection.commands.focus()
    typeCommandQuery(editor, 'foo')
    editor.commandTrigger.commands.confirm('ai-agent')

    expect(applied.at(-1)?.policy).toEqual(
      expect.objectContaining({
        source: 'ai-agent',
      }),
    )
  })

  test('confirm is a no-op while read-only', () => {
    const editor = makeCommandTriggerEditor()
    editor.selection.commands.focus()
    typeCommandQuery(editor, 'foo')
    editor.setEditable(false)

    expect(editor.commandTrigger.tools.isBuffering()).toBe(false)
    expect(editor.commandTrigger.tools.getBufferedText()).toBeNull()
    expect(editor.commandTrigger.commands.confirm()).toBe(false)
    expect(blockTexts(editor.getContext())).toEqual(['/foo'])

    editor.setEditable(true)
    expect(editor.commandTrigger.tools.isBuffering()).toBe(true)
    expect(editor.commandTrigger.tools.getBufferedText()).toBe('foo')
  })
})

describe('Dactylo emojis trigger', () => {
  const emoji = '🎉'

  test('tools report no buffer before an emoji trigger is typed', () => {
    const editor = makeEmojisTriggerEditor()
    editor.selection.commands.focus()

    expect(editor.emojisTrigger.tools.isBuffering()).toBe(false)
    expect(editor.emojisTrigger.tools.getBufferedText()).toBeNull()
    expect(editor.emojisTrigger.tools.getPointer()).toBeNull()
  })

  test('typing the emoji trigger character starts a buffer with empty query text', () => {
    const editor = makeEmojisTriggerEditor()
    editor.selection.commands.focus()
    typeEmojisQuery(editor)

    expect(editor.emojisTrigger.tools.isBuffering()).toBe(true)
    expect(editor.emojisTrigger.tools.getBufferedText()).toBe('')
    expect(blockTexts(editor.getContext())).toEqual([':'])
  })

  test('typed characters after the opener are readable via getBufferedText', () => {
    const editor = makeEmojisTriggerEditor()
    editor.selection.commands.focus()
    typeEmojisQuery(editor, 'smile')

    expect(editor.emojisTrigger.tools.isBuffering()).toBe(true)
    expect(editor.emojisTrigger.tools.getBufferedText()).toBe('smile')
    expect(blockTexts(editor.getContext())).toEqual([':smile'])
  })

  test('getPointer locates the opener while buffering', () => {
    const editor = makeEmojisTriggerEditor()
    editor.selection.commands.focus()
    typeEmojisQuery(editor, 'smile')

    const block = firstInlineBlock(editor.getContext())
    const [node] = block.content
    if (!node || !isTextNode(node)) {
      throw new Error('Expected a text node')
    }

    expect(editor.emojisTrigger.tools.getPointer()).toEqual({
      blockId: block.id,
      nodeId: node.id,
      triggerOffset: 0,
    })
  })

  test('starts a buffer at the start of a node or after whitespace, not mid-word', () => {
    const midWord = makeEmojisTriggerEditor()
    midWord.selection.commands.focus()
    typeText(midWord, 'hello')
    typeEmojisQuery(midWord)

    expect(midWord.emojisTrigger.tools.isBuffering()).toBe(false)
    expect(midWord.emojisTrigger.tools.getBufferedText()).toBeNull()
    expect(blockTexts(midWord.getContext())).toEqual(['hello:'])

    const afterSpace = makeEmojisTriggerEditor()
    afterSpace.selection.commands.focus()
    typeText(afterSpace, 'hello ')
    typeEmojisQuery(afterSpace, 'smile')

    expect(afterSpace.emojisTrigger.tools.isBuffering()).toBe(true)
    expect(afterSpace.emojisTrigger.tools.getBufferedText()).toBe('smile')
    expect(blockTexts(afterSpace.getContext())).toEqual(['hello :smile'])
  })

  test('does not start a buffer by default', () => {
    const editor = makeEditor()
    editor.selection.commands.focus()
    typeEmojisQuery(editor, 'smile')

    expect(editor.emojisTrigger.tools.isBuffering()).toBe(false)
    expect(editor.emojisTrigger.tools.getBufferedText()).toBeNull()
    expect(blockTexts(editor.getContext())).toEqual([':smile'])
  })

  test('does not start a buffer when emojis trigger is disabled', () => {
    const editor = makeEmojisTriggerEditor({
      emojisTrigger: { enabled: false },
    })
    editor.selection.commands.focus()
    typeEmojisQuery(editor, 'smile')

    expect(editor.emojisTrigger.tools.isBuffering()).toBe(false)
    expect(editor.emojisTrigger.tools.getBufferedText()).toBeNull()
    expect(blockTexts(editor.getContext())).toEqual([':smile'])
  })

  test('uses the configured emoji trigger character', () => {
    const editor = makeEmojisTriggerEditor({
      emojisTrigger: { character: ';' },
    })
    editor.selection.commands.focus()
    typeEmojisQuery(editor, 'smile', ';')

    expect(editor.emojisTrigger.tools.isBuffering()).toBe(true)
    expect(editor.emojisTrigger.tools.getBufferedText()).toBe('smile')
    expect(blockTexts(editor.getContext())).toEqual([';smile'])
  })

  test('undo while buffering keeps the buffer when the opener remains', () => {
    const editor = makeEmojisTriggerEditor()
    const events: { bufferedText: string | null; state: string }[] = []
    editor.events.emojisTriggerBuffer.subscribe((event) => {
      events.push({ bufferedText: event.bufferedText, state: event.state })
    })
    editor.selection.commands.focus()
    typeEmojisQuery(editor, 'smile')

    editor.history.commands.undo()

    expect(blockTexts(editor.getContext())).toEqual([':'])
    expect(events.at(-1)).toEqual({ bufferedText: '', state: 'buffering' })
  })

  test('undo while buffering aborts when the opener is removed', () => {
    const editor = makeEmojisTriggerEditor()
    const states: string[] = []
    editor.events.emojisTriggerBuffer.subscribe((event) => {
      states.push(event.state)
    })
    editor.selection.commands.focus()
    typeEmojisQuery(editor, 'smile')

    editor.history.commands.undo()
    editor.history.commands.undo()

    expect(blockTexts(editor.getContext())).toEqual([''])
    expect(states.at(-1)).toBe('aborted')
  })

  test('Backspace trims the emoji trigger query', () => {
    const editor = makeEmojisTriggerEditor()
    const events: { bufferedText: string | null; state: string }[] = []
    editor.events.emojisTriggerBuffer.subscribe((event) => {
      events.push({ bufferedText: event.bufferedText, state: event.state })
    })
    editor.selection.commands.focus()
    typeEmojisQuery(editor, 'smile')

    deleteBackward(editor)

    expect(blockTexts(editor.getContext())).toEqual([':smil'])
    expect(events.at(-1)).toEqual({ bufferedText: 'smil', state: 'buffering' })
  })

  test('two consecutive spaces keep the emoji trigger buffer by default', () => {
    const editor = makeEmojisTriggerEditor()
    editor.selection.commands.focus()
    typeEmojisQuery(editor, 'smile')
    typeText(editor, ' ')
    typeText(editor, ' ')

    expect(editor.emojisTrigger.tools.isBuffering()).toBe(true)
    expect(editor.emojisTrigger.tools.getBufferedText()).toBe('smile  ')
    expect(blockTexts(editor.getContext())).toEqual([':smile  '])
  })

  test('two consecutive trailing spaces abort the emoji trigger buffer when opted in', () => {
    const editor = makeEmojisTriggerEditor({
      emojisTrigger: { abortOnConsecutiveSpaces: true },
    })
    const states: string[] = []
    editor.events.emojisTriggerBuffer.subscribe((event) => {
      states.push(event.state)
    })
    editor.selection.commands.focus()
    typeEmojisQuery(editor, 'smile')
    typeText(editor, ' ')
    typeText(editor, ' ')

    expect(editor.emojisTrigger.tools.isBuffering()).toBe(false)
    expect(editor.emojisTrigger.tools.getBufferedText()).toBeNull()
    expect(blockTexts(editor.getContext())).toEqual([':smile  '])
    expect(states.at(-1)).toBe('aborted')
  })

  test('Escape while buffering aborts and pins the caret at the query end', () => {
    const editor = makeEmojisTriggerEditor()
    const states: string[] = []
    editor.events.emojisTriggerBuffer.subscribe((event) => {
      states.push(event.state)
    })
    editor.selection.commands.focus()
    typeEmojisQuery(editor, 'smile')

    expect(pressShortcut(editor, 'Escape')).toBe(true)

    expect(blockTexts(editor.getContext())).toEqual([':smile'])
    expect(states.at(-1)).toBe('aborted')
    expect(editor.getContext().selection).not.toBeNull()
    expect(requireCursor(editor.getContext()).offset).toBe(6)
  })

  test('confirm replaces the query with the emoji and releases the buffer', () => {
    const editor = makeEmojisTriggerEditor()
    editor.selection.commands.focus()
    typeEmojisQuery(editor, 'smile')

    expect(editor.emojisTrigger.commands.confirm(emoji)).toBe(true)

    expect(editor.emojisTrigger.tools.isBuffering()).toBe(false)
    expect(editor.emojisTrigger.tools.getBufferedText()).toBeNull()
    expect(blockTexts(editor.getContext())).toEqual([emoji])
    expect(requireCursor(editor.getContext()).offset).toBe(emoji.length)
  })

  test('confirm replaces only the opener and query after a prefix', () => {
    const editor = makeEmojisTriggerEditor()
    editor.selection.commands.focus()
    typeText(editor, 'hello ')
    typeEmojisQuery(editor, 'smile')

    expect(editor.emojisTrigger.commands.confirm(emoji)).toBe(true)

    expect(blockTexts(editor.getContext())).toEqual([`hello ${emoji}`])
    expect(requireCursor(editor.getContext()).offset).toBe(6 + emoji.length)
  })

  test('confirm replaces a bare opener with the emoji', () => {
    const editor = makeEmojisTriggerEditor()
    editor.selection.commands.focus()
    typeEmojisQuery(editor)

    expect(editor.emojisTrigger.commands.confirm(emoji)).toBe(true)

    expect(blockTexts(editor.getContext())).toEqual([emoji])
    expect(editor.emojisTrigger.tools.isBuffering()).toBe(false)
    expect(requireCursor(editor.getContext()).offset).toBe(emoji.length)
  })

  test('confirm and dismiss return false when no buffer is active', () => {
    const editor = makeEmojisTriggerEditor()
    editor.selection.commands.focus()

    expect(editor.emojisTrigger.commands.confirm(emoji)).toBe(false)
    expect(editor.emojisTrigger.commands.dismiss()).toBe(false)
    expect(blockTexts(editor.getContext())).toEqual([''])
  })

  test('confirm with an empty emoji returns false and keeps the buffer', () => {
    const editor = makeEmojisTriggerEditor()
    editor.selection.commands.focus()
    typeEmojisQuery(editor, 'smile')

    expect(editor.emojisTrigger.commands.confirm('')).toBe(false)

    expect(editor.emojisTrigger.tools.isBuffering()).toBe(true)
    expect(editor.emojisTrigger.tools.getBufferedText()).toBe('smile')
    expect(blockTexts(editor.getContext())).toEqual([':smile'])
  })

  test('dismiss aborts the buffer and leaves the query as text', () => {
    const editor = makeEmojisTriggerEditor()
    editor.selection.commands.focus()
    typeEmojisQuery(editor, 'smile')

    expect(editor.emojisTrigger.commands.dismiss()).toBe(true)

    expect(editor.emojisTrigger.tools.isBuffering()).toBe(false)
    expect(editor.emojisTrigger.tools.getBufferedText()).toBeNull()
    expect(blockTexts(editor.getContext())).toEqual([':smile'])
    expect(requireCursor(editor.getContext()).offset).toBe(6)
  })

  test('undo after confirm restores the query without restarting the buffer', () => {
    const editor = makeEmojisTriggerEditor()
    editor.selection.commands.focus()
    typeEmojisQuery(editor, 'smile')
    editor.emojisTrigger.commands.confirm(emoji)

    editor.history.commands.undo()

    expect(blockTexts(editor.getContext())).toEqual([':smile'])
    expect(editor.emojisTrigger.tools.isBuffering()).toBe(false)
  })

  test('events.emojisTriggerBuffer fires released after confirm', () => {
    const editor = makeEmojisTriggerEditor()
    const events: string[] = []
    editor.events.emojisTriggerBuffer.subscribe((event) => {
      events.push(`${event.state}:${event.bufferedText ?? ''}`)
    })
    editor.selection.commands.focus()
    typeEmojisQuery(editor, 'smile')
    editor.emojisTrigger.commands.confirm(emoji)

    expect(events).toEqual(['started:', 'buffering:smile', 'released:'])
  })

  test('confirm records the transaction source', () => {
    const editor = makeEmojisTriggerEditor()
    const applied: Transaction[] = []
    editor.events.transactionDidApply.subscribe((transaction) => {
      applied.push(transaction)
    })

    editor.selection.commands.focus()
    typeEmojisQuery(editor, 'smile')
    editor.emojisTrigger.commands.confirm(emoji, 'ai-agent')

    expect(applied.at(-1)?.policy).toEqual(
      expect.objectContaining({
        source: 'ai-agent',
      }),
    )
  })

  test('confirm is a no-op while read-only', () => {
    const editor = makeEmojisTriggerEditor()
    editor.selection.commands.focus()
    typeEmojisQuery(editor, 'smile')
    editor.setEditable(false)

    expect(editor.emojisTrigger.tools.isBuffering()).toBe(false)
    expect(editor.emojisTrigger.tools.getBufferedText()).toBeNull()
    expect(editor.emojisTrigger.commands.confirm(emoji)).toBe(false)
    expect(blockTexts(editor.getContext())).toEqual([':smile'])

    editor.setEditable(true)
    expect(editor.emojisTrigger.tools.isBuffering()).toBe(true)
    expect(editor.emojisTrigger.tools.getBufferedText()).toBe('smile')
  })

  test('commands and tools emit events', () => {
    const editor = makeEmojisTriggerEditor()
    const commands: DactyloCommandEvent[] = []
    const tools: DactyloToolEvent[] = []
    editor.events.commands.subscribe((event) => {
      commands.push(event)
    })
    editor.events.tools.subscribe((event) => {
      tools.push(event)
    })

    editor.selection.commands.focus()
    typeEmojisQuery(editor, 'smile')
    editor.emojisTrigger.tools.isBuffering()
    editor.emojisTrigger.tools.getBufferedText()
    editor.emojisTrigger.commands.confirm(emoji, 'ai-agent')

    expect(tools).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          result: true,
          status: 'success',
          tool: 'emojis-trigger/is-buffering',
        }),
        expect.objectContaining({
          result: 'smile',
          status: 'success',
          tool: 'emojis-trigger/get-buffered-text',
        }),
      ]),
    )
    expect(commands).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          command: 'emojis-trigger/confirm',
          payload: { emoji, source: 'ai-agent' },
          result: true,
          status: 'success',
        }),
      ]),
    )
  })
})

describe('Dactylo markdown and autolink', () => {
  test('markdown converts "> " into a quote', () => {
    const editor = makeEditor()
    editor.selection.commands.focus()
    typeText(editor, '>')
    typeText(editor, ' ')

    expect(firstInlineBlock(editor.getContext()).__type).toBe('quote')
    expect(blockTexts(editor.getContext())).toEqual([''])
  })

  test('markdown converts "- " into a bullet list item', () => {
    const editor = makeEditor()
    editor.selection.commands.focus()
    typeText(editor, '-')
    typeText(editor, ' ')

    expect(firstInlineBlock(editor.getContext()).__type).toBe(
      'bullet_list_item',
    )
    expect(blockTexts(editor.getContext())).toEqual([''])
  })

  test('markdown converts "[] " into a checkbox list item', () => {
    const editor = makeEditor()
    editor.selection.commands.focus()
    typeText(editor, '[]')
    typeText(editor, ' ')

    const block = firstInlineBlock(editor.getContext())
    expect(block.__type).toBe('checkbox_list_item')
    if (block.__type === 'checkbox_list_item') {
      expect(block.checked).toBe(false)
    }
    expect(blockTexts(editor.getContext())).toEqual([''])
  })

  test('markdown converts "[x] " into a checked checkbox list item', () => {
    const editor = makeEditor()
    editor.selection.commands.focus()
    typeText(editor, '[x]')
    typeText(editor, ' ')

    const block = firstInlineBlock(editor.getContext())
    expect(block.__type).toBe('checkbox_list_item')
    if (block.__type === 'checkbox_list_item') {
      expect(block.checked).toBe(true)
    }
    expect(blockTexts(editor.getContext())).toEqual([''])
  })

  test('markdown converts "1. " into a numbered list item', () => {
    const editor = makeEditor()
    editor.selection.commands.focus()
    typeText(editor, '1.')
    typeText(editor, ' ')

    const block = firstInlineBlock(editor.getContext())
    expect(block.__type).toBe('numbered_list_item')
    if (isNumberedListItemBlock(block)) {
      expect(block.variant).toBe('default')
      expect(block.markerNumbering).toBe('1.')
    }
    expect(blockTexts(editor.getContext())).toEqual([''])
  })

  test('markdown converts "# " into a heading', () => {
    const editor = makeEditor()
    editor.selection.commands.focus()
    typeText(editor, '#')
    typeText(editor, ' ')

    const block = firstInlineBlock(editor.getContext())
    expect(block.__type).toBe('heading')
    if (isHeadingBlock(block)) {
      expect(block.level).toBe(1)
    }
    expect(blockTexts(editor.getContext())).toEqual([''])
  })

  test('markdown converts "--- " into a divider', () => {
    const editor = makeEditor()
    editor.selection.commands.focus()
    typeText(editor, '---')
    typeText(editor, ' ')

    const { state } = editor.getContext()
    const types = state.blockOrderById.map(
      (id) => state.blocks.get(id)?.__type ?? null,
    )
    expect(types).toEqual(['divider', 'paragraph'])
    expect(blockTexts(editor.getContext())).toEqual(['', ''])
  })

  test('disabled markdown leaves the quote trigger characters in the paragraph', () => {
    const editor = makeEditor({
      markdown: { enabled: false },
    })
    editor.selection.commands.focus()
    typeText(editor, '>')
    typeText(editor, ' ')

    expect(firstInlineBlock(editor.getContext()).__type).toBe('paragraph')
    expect(blockTexts(editor.getContext())).toEqual(['> '])
  })

  test('disabled markdown leaves the trigger characters in the paragraph', () => {
    const editor = makeEditor({
      markdown: { enabled: false },
    })
    editor.selection.commands.focus()
    typeText(editor, '-')
    typeText(editor, ' ')

    expect(firstInlineBlock(editor.getContext()).__type).toBe('paragraph')
    expect(blockTexts(editor.getContext())).toEqual(['- '])
  })

  test('disabled markdown leaves the checkbox trigger characters in the paragraph', () => {
    const editor = makeEditor({
      markdown: { enabled: false },
    })
    editor.selection.commands.focus()
    typeText(editor, '[]')
    typeText(editor, ' ')

    expect(firstInlineBlock(editor.getContext()).__type).toBe('paragraph')
    expect(blockTexts(editor.getContext())).toEqual(['[] '])
  })

  test('disabled markdown leaves the numbered list trigger characters in the paragraph', () => {
    const editor = makeEditor({
      markdown: { enabled: false },
    })
    editor.selection.commands.focus()
    typeText(editor, '1.')
    typeText(editor, ' ')

    expect(firstInlineBlock(editor.getContext()).__type).toBe('paragraph')
    expect(blockTexts(editor.getContext())).toEqual(['1. '])
  })

  test('disabled markdown leaves the heading trigger characters in the paragraph', () => {
    const editor = makeEditor({
      markdown: { enabled: false },
    })
    editor.selection.commands.focus()
    typeText(editor, '#')
    typeText(editor, ' ')

    expect(firstInlineBlock(editor.getContext()).__type).toBe('paragraph')
    expect(blockTexts(editor.getContext())).toEqual(['# '])
  })

  test('disabled markdown leaves the divider trigger characters in the paragraph', () => {
    const editor = makeEditor({
      markdown: { enabled: false },
    })
    editor.selection.commands.focus()
    typeText(editor, '---')
    typeText(editor, ' ')

    expect(firstInlineBlock(editor.getContext()).__type).toBe('paragraph')
    expect(blockTexts(editor.getContext())).toEqual(['--- '])
  })

  test('autolink converts a URL followed by a space into a link node', () => {
    const editor = makeEditor({
      markdown: { enabled: false },
    })
    editor.selection.commands.focus()
    typeText(editor, 'https://example.com')
    typeText(editor, ' ')

    const link = firstInlineBlock(editor.getContext()).content.find(isLinkNode)
    expect(link).toBeDefined()
    if (!link || !isLinkNode(link)) {
      throw new Error('Expected a link node')
    }
    expect(link.text).toBe('https://example.com')
    expect(link.url.href).toBe('https://example.com/')
  })

  test('disabled autolink leaves the URL as plain text', () => {
    const editor = makeEditor({
      autolink: { enabled: false },
      markdown: { enabled: false },
    })
    editor.selection.commands.focus()
    typeText(editor, 'https://example.com')
    typeText(editor, ' ')

    expect(firstInlineBlock(editor.getContext()).content.some(isLinkNode)).toBe(
      false,
    )
    expect(blockTexts(editor.getContext())).toEqual(['https://example.com '])
  })
})

describe('Dactylo initial metadata', () => {
  const initials = {
    bulletedList: { initialMetadata: { k: 'b' } },
    divider: { initialMetadata: { k: 'd' } },
    heading: { initialMetadata: { k: 'h' } },
    lineBreak: { initialMetadata: { k: 'lb' } },
    link: { initialMetadata: { k: 'l' } },
    paragraph: { initialMetadata: { k: 'p' } },
    text: { initialMetadata: { k: 't' } },
  }

  test('# space mutates to heading initial metadata, not the paragraph bag', () => {
    const editor = makeEditor(initials)
    editor.selection.commands.focus()
    typeText(editor, '#')
    typeText(editor, ' ')

    const heading = firstInlineBlock(editor.getContext())
    expect(isHeadingBlock(heading)).toBe(true)
    expect(heading.metadata).toEqual({ k: 'h' })
  })

  test('undo of a heading shortcut restores the paragraph initial bag', () => {
    const editor = makeEditor(initials)
    editor.selection.commands.focus()
    typeText(editor, '#')
    typeText(editor, ' ')

    editor.history.commands.undo()

    const paragraph = firstInlineBlock(editor.getContext())
    expect(isParagraphBlock(paragraph)).toBe(true)
    expect(paragraph.metadata).toEqual({ k: 'p' })
    expect(blockTexts(editor.getContext())).toEqual(['# '])
  })

  test('--- space stamps divider and follow-up paragraph initials', () => {
    const editor = makeEditor(initials)
    editor.selection.commands.focus()
    typeText(editor, '---')
    typeText(editor, ' ')

    const { state } = editor.getContext()
    const [dividerId, paragraphId] = state.blockOrderById
    if (!dividerId || !paragraphId) {
      throw new Error('Expected a divider and a follow-up paragraph')
    }

    const divider = state.blocks.get(dividerId)
    const paragraph = state.blocks.get(paragraphId)
    if (!divider || !paragraph) {
      throw new Error('Expected both blocks to exist')
    }

    expect(isDividerBlock(divider)).toBe(true)
    expect(divider.metadata).toEqual({ k: 'd' })
    expect(isParagraphBlock(paragraph)).toBe(true)
    if (!isParagraphBlock(paragraph)) {
      throw new Error('Expected a follow-up paragraph')
    }
    expect(paragraph.metadata).toEqual({ k: 'p' })
    const text = paragraph.content.find(isTextNode)
    expect(text?.metadata).toEqual({ k: 't' })
  })

  test('Enter at the end of a heading creates a paragraph with paragraph initial', () => {
    const editor = makeEditor(initials)
    editor.selection.commands.focus()
    typeText(editor, '#')
    typeText(editor, ' ')
    typeText(editor, 'Title')

    hardBreak(editor)

    const heading = nthInlineBlock(editor.getContext(), 0)
    const paragraph = nthInlineBlock(editor.getContext(), 1)
    expect(isHeadingBlock(heading)).toBe(true)
    expect(heading.metadata).toEqual({ k: 'h' })
    expect(isParagraphBlock(paragraph)).toBe(true)
    expect(paragraph.metadata).toEqual({ k: 'p' })
  })

  test('Shift+Enter stamps line-break and text initials', () => {
    const editor = makeEditor(initials)
    editor.selection.commands.focus()

    softBreak(editor)

    const block = firstInlineBlock(editor.getContext())
    const lineBreak = block.content.find(isLineBreakNode)
    const emptyText = block.content.find(
      (node) => isTextNode(node) && node.text === '',
    )

    expect(lineBreak?.metadata).toEqual({ k: 'lb' })
    expect(emptyText?.metadata).toEqual({ k: 't' })
  })

  test('insert heading uses heading initial metadata', () => {
    const editor = makeEditor(initials)
    editor.selection.commands.focus()

    editor.blocks.commands.insert({ spec: { level: 1, type: 'heading' } })

    const heading = nthInlineBlock(editor.getContext(), 1)
    expect(isHeadingBlock(heading)).toBe(true)
    expect(heading.metadata).toEqual({ k: 'h' })
    expect(firstInlineBlock(editor.getContext()).metadata).toEqual({ k: 'p' })
  })

  test('mutate to heading stamps heading initial metadata, not the paragraph bag', () => {
    const editor = makeEditor(initials)
    editor.selection.commands.focus()
    const paragraphId = firstInlineBlock(editor.getContext()).id

    expect(
      editor.blocks.commands.mutate(paragraphId, {
        kind: 'to_heading',
        level: 1,
      }),
    ).toBe(true)

    const heading = firstInlineBlock(editor.getContext())
    expect(isHeadingBlock(heading)).toBe(true)
    expect(heading.metadata).toEqual({ k: 'h' })
  })

  test('undo of mutate restores the paragraph initial bag', () => {
    const editor = makeEditor(initials)
    editor.selection.commands.focus()
    const paragraphId = firstInlineBlock(editor.getContext()).id

    editor.blocks.commands.mutate(paragraphId, {
      kind: 'to_heading',
      level: 1,
    })
    editor.history.commands.undo()

    const paragraph = firstInlineBlock(editor.getContext())
    expect(isParagraphBlock(paragraph)).toBe(true)
    expect(paragraph.metadata).toEqual({ k: 'p' })
  })

  test('mutate metadata override wins over the target initial bag', () => {
    const editor = makeEditor(initials)
    editor.selection.commands.focus()
    const paragraphId = firstInlineBlock(editor.getContext()).id

    expect(
      editor.blocks.commands.mutate(paragraphId, {
        kind: 'to_heading',
        level: 1,
        metadata: { k: 'custom' },
      }),
    ).toBe(true)

    const heading = firstInlineBlock(editor.getContext())
    expect(isHeadingBlock(heading)).toBe(true)
    expect(heading.metadata).toEqual({ k: 'custom' })
  })

  test('Enter at the end of a paragraph copies the source bag', () => {
    const editor = makeEditor(initials)
    editor.selection.commands.focus()
    const paragraphId = firstInlineBlock(editor.getContext()).id

    editor.blocks.commands.patch({
      blockId: paragraphId,
      spec: { metadata: { value: { k: 'patched' } }, type: 'paragraph' },
    })
    typeText(editor, 'Hello')
    hardBreak(editor)

    const source = nthInlineBlock(editor.getContext(), 0)
    const successor = nthInlineBlock(editor.getContext(), 1)
    expect(isParagraphBlock(source)).toBe(true)
    expect(source.metadata).toEqual({ k: 'patched' })
    expect(isParagraphBlock(successor)).toBe(true)
    expect(successor.metadata).toEqual({ k: 'patched' })
  })

  test('Enter at the end of a list item copies the source bag', () => {
    const editor = makeEditor(initials)
    editor.selection.commands.focus()
    typeText(editor, '-')
    typeText(editor, ' ')

    const item = firstInlineBlock(editor.getContext())
    expect(isBulletListItemBlock(item)).toBe(true)

    editor.blocks.commands.patch({
      blockId: item.id,
      spec: { metadata: { value: { k: 'item' } }, type: 'bullet_list_item' },
    })
    typeText(editor, 'Hello')
    hardBreak(editor)

    const source = nthInlineBlock(editor.getContext(), 0)
    const successor = nthInlineBlock(editor.getContext(), 1)
    expect(isBulletListItemBlock(source)).toBe(true)
    expect(source.metadata).toEqual({ k: 'item' })
    expect(isBulletListItemBlock(successor)).toBe(true)
    expect(successor.metadata).toEqual({ k: 'item' })
  })

  test('autolink stamps link initial metadata, not the text bag', () => {
    const editor = makeEditor({
      ...initials,
      markdown: { enabled: false },
    })
    editor.selection.commands.focus()
    typeText(editor, 'https://example.com')
    typeText(editor, ' ')

    const link = firstInlineBlock(editor.getContext()).content.find(isLinkNode)
    expect(link).toBeDefined()
    if (!link || !isLinkNode(link)) {
      throw new Error('Expected a link node')
    }
    expect(link.metadata).toEqual({ k: 'l' })
  })
})

describe('Dactylo insertText', () => {
  test('inserts at offset 0, middle, and end without changing the node id', () => {
    const editor = makeTypingEditor()
    const block = firstInlineBlock(editor.getContext())
    const [node] = block.content
    if (!node || !isTextNode(node)) {
      throw new Error('Expected an empty text node')
    }

    expect(
      editor.nodes.commands.insertText({
        blockId: block.id,
        nodeId: node.id,
        offset: 0,
        text: 'Helo',
      }),
    ).toBe(true)
    expect(
      editor.nodes.commands.insertText({
        blockId: block.id,
        nodeId: node.id,
        offset: 3,
        text: 'l',
      }),
    ).toBe(true)
    expect(
      editor.nodes.commands.insertText({
        blockId: block.id,
        nodeId: node.id,
        offset: 5,
        text: '!',
      }),
    ).toBe(true)

    const after = firstInlineBlock(editor.getContext())
    const [afterNode] = after.content
    if (!afterNode || !isTextNode(afterNode)) {
      throw new Error('Expected the same text node')
    }

    expect(afterNode.id).toBe(node.id)
    expect(afterNode.text).toBe('Hello!')
    expect(blockTexts(editor.getContext())).toEqual(['Hello!'])
    expect(requireCursor(editor.getContext())).toEqual({
      blockId: block.id,
      nodeId: node.id,
      offset: 6,
    })
  })

  test('returns false when the target cannot receive text', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hi')
    const block = firstInlineBlock(editor.getContext())
    const [node] = block.content
    if (!node || !isTextNode(node)) {
      throw new Error('Expected a text node')
    }

    const before = snapshot(editor.getContext())
    const opts = { blockId: block.id, nodeId: node.id, offset: 2 }

    expect(editor.nodes.commands.insertText({ ...opts, text: '' })).toBe(false)
    expect(
      editor.nodes.commands.insertText({
        ...opts,
        blockId: 'bl_missing' as BlockId,
        text: 'x',
      }),
    ).toBe(false)
    expect(
      editor.nodes.commands.insertText({
        ...opts,
        nodeId: generateNodeId(),
        text: 'x',
      }),
    ).toBe(false)
    expect(
      editor.nodes.commands.insertText({ ...opts, offset: -1, text: 'x' }),
    ).toBe(false)
    expect(
      editor.nodes.commands.insertText({ ...opts, offset: 3, text: 'x' }),
    ).toBe(false)
    expect(snapshot(editor.getContext())).toEqual(before)
  })

  test('returns false for a divider, mention, or line break', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()

    const dividerId = editor.blocks.commands.insert({
      spec: { type: 'divider' },
    })
    if (!dividerId) {
      throw new Error('Expected an inserted divider')
    }

    const mentionBlockId = editor.blocks.commands.insert({
      spec: {
        content: [
          { entity: { data: { name: 'Jane' }, id: 'user-1' }, type: 'mention' },
          { text: 'hi', type: 'text' },
        ],
        type: 'paragraph',
      },
    })
    if (!mentionBlockId) {
      throw new Error('Expected an inserted mention paragraph')
    }

    const breakBlockId = editor.blocks.commands.insert({
      spec: {
        content: [{ text: 'Hello', type: 'text' }, { type: 'line_break' }],
        type: 'paragraph',
      },
    })
    if (!breakBlockId) {
      throw new Error('Expected an inserted line-break paragraph')
    }

    const mentionBlock = editor.getContext().state.blocks.get(mentionBlockId)
    if (!mentionBlock || !('content' in mentionBlock)) {
      throw new Error('Expected a mention paragraph')
    }
    const mention = mentionBlock.content.find(isMentionNode)
    if (!mention) {
      throw new Error('Expected a mention node')
    }

    const breakBlock = editor.getContext().state.blocks.get(breakBlockId)
    if (!breakBlock || !('content' in breakBlock)) {
      throw new Error('Expected a line-break paragraph')
    }
    const lineBreak = breakBlock.content.find(isLineBreakNode)
    if (!lineBreak) {
      throw new Error('Expected a line break node')
    }

    const before = snapshot(editor.getContext())

    expect(
      editor.nodes.commands.insertText({
        blockId: dividerId,
        nodeId: mention.id,
        offset: 0,
        text: 'x',
      }),
    ).toBe(false)
    expect(
      editor.nodes.commands.insertText({
        blockId: mentionBlockId,
        nodeId: mention.id,
        offset: 0,
        text: 'x',
      }),
    ).toBe(false)
    expect(
      editor.nodes.commands.insertText({
        blockId: breakBlockId,
        nodeId: lineBreak.id,
        offset: 0,
        text: 'x',
      }),
    ).toBe(false)
    expect(snapshot(editor.getContext())).toEqual(before)
  })

  test('inserts into a link node instead of exiting it', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    const blockId = editor.blocks.commands.insert({
      spec: {
        content: [
          {
            text: 'docs',
            type: 'link',
            url: { href: 'https://example.com', title: '' },
          },
        ],
        type: 'paragraph',
      },
    })
    if (!blockId) {
      throw new Error('Expected an inserted link paragraph')
    }

    const block = nthInlineBlock(editor.getContext(), 1)
    const link = block.content.find(isLinkNode)
    if (!link) {
      throw new Error('Expected a link node')
    }

    expect(
      editor.nodes.commands.insertText({
        blockId,
        nodeId: link.id,
        offset: link.text.length,
        text: '!',
      }),
    ).toBe(true)

    const after = nthInlineBlock(editor.getContext(), 1).content.find(
      isLinkNode,
    )
    if (!after) {
      throw new Error('Expected the same link node')
    }
    expect(after.id).toBe(link.id)
    expect(after.text).toBe('docs!')
  })

  test('leaves markdown and URLs as plain text', () => {
    const editor = makeEditor({
      autolink: { enabled: true },
      markdown: { enabled: true },
    })
    const block = firstInlineBlock(editor.getContext())
    const [node] = block.content
    if (!node || !isTextNode(node)) {
      throw new Error('Expected an empty text node')
    }

    expect(
      editor.nodes.commands.insertText({
        blockId: block.id,
        nodeId: node.id,
        offset: 0,
        text: '**hi** https://example.com ',
      }),
    ).toBe(true)

    const after = firstInlineBlock(editor.getContext())
    expect(after.content.every((item) => isTextNode(item))).toBe(true)
    expect(
      after.content.every(
        (item) =>
          !isInlineNodeWithEditableText(item) ||
          !isMarkEnabled(item.marks, 'bold'),
      ),
    ).toBe(true)
    expect(blockTexts(editor.getContext())).toEqual([
      '**hi** https://example.com ',
    ])
  })

  test('undo/redo round-trip', () => {
    const editor = makeTypingEditor()
    const block = firstInlineBlock(editor.getContext())
    const [node] = block.content
    if (!node || !isTextNode(node)) {
      throw new Error('Expected an empty text node')
    }
    const before = snapshot(editor.getContext())

    expect(
      editor.nodes.commands.insertText({
        blockId: block.id,
        nodeId: node.id,
        offset: 0,
        text: 'Hello',
      }),
    ).toBe(true)

    const after = snapshot(editor.getContext())
    editor.history.commands.undo()
    expect(snapshot(editor.getContext())).toEqual(before)
    editor.history.commands.redo()
    expect(snapshot(editor.getContext())).toEqual(after)
  })

  test('applies with an ai-agent source', () => {
    const editor = makeTypingEditor()
    const applied: Transaction[] = []
    editor.events.transactionDidApply.subscribe((transaction) => {
      applied.push(transaction)
    })

    const block = firstInlineBlock(editor.getContext())
    const [node] = block.content
    if (!node || !isTextNode(node)) {
      throw new Error('Expected an empty text node')
    }

    expect(
      editor.nodes.commands.insertText(
        { blockId: block.id, nodeId: node.id, offset: 0, text: 'Hi' },
        'ai-agent',
      ),
    ).toBe(true)
    expect(applied.at(-1)?.policy?.source).toBe('ai-agent')
    expect(blockTexts(editor.getContext())).toEqual(['Hi'])
  })

  test('two calls inside commands.batch undo as one', async () => {
    const editor = makeTypingEditor()
    const block = firstInlineBlock(editor.getContext())
    const [node] = block.content
    if (!node || !isTextNode(node)) {
      throw new Error('Expected an empty text node')
    }
    const before = snapshot(editor.getContext())

    await editor.commands.batch(() => {
      if (
        !editor.nodes.commands.insertText({
          blockId: block.id,
          nodeId: node.id,
          offset: 0,
          text: 'Hello',
        })
      ) {
        throw new Error('Expected the first insert')
      }
      if (
        !editor.nodes.commands.insertText({
          blockId: block.id,
          nodeId: node.id,
          offset: 5,
          text: ' world',
        })
      ) {
        throw new Error('Expected the second insert')
      }
    }, {})

    expect(blockTexts(editor.getContext())).toEqual(['Hello world'])
    editor.history.commands.undo()
    expect(snapshot(editor.getContext())).toEqual(before)
    expect(editor.history.tools.canRedo()).toBe(true)
  })

  test('inserts at the live caret', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()

    expect(editor.nodes.commands.insertText({ text: 'Hi' })).toBe(true)

    expect(blockTexts(editor.getContext())).toEqual(['Hi'])
    expect(requireCursor(editor.getContext()).offset).toBe(2)
  })

  test('replaces a range via at after blur', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const cursor = requireCursor(editor.getContext())
    const at = createRange(
      { blockId: cursor.blockId, nodeId: cursor.nodeId, offset: 1 },
      { blockId: cursor.blockId, nodeId: cursor.nodeId, offset: 4 },
    )
    editor.selection.commands.blur()

    expect(editor.nodes.commands.insertText({ at, text: 'y' })).toBe(true)

    expect(blockTexts(editor.getContext())).toEqual(['Hyo'])
    expect(requireCursor(editor.getContext()).offset).toBe(2)
  })

  test('inserts a new text node at the end of a link', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    const blockId = editor.blocks.commands.insert({
      spec: {
        content: [
          {
            text: 'docs',
            type: 'link',
            url: { href: 'https://example.com', title: '' },
          },
        ],
        type: 'paragraph',
      },
    })
    if (!blockId) {
      throw new Error('Expected an inserted link paragraph')
    }

    expect(editor.nodes.commands.insertText({ text: '!' })).toBe(true)

    const after = nthInlineBlock(editor.getContext(), 1).content
    const link = after.find(isLinkNode)
    const text = after.find(isTextNode)
    if (!link || !text) {
      throw new Error('Expected a link followed by a text node')
    }
    expect(link.text).toBe('docs')
    expect(text.text).toBe('!')
    expect(after).toHaveLength(2)
  })

  test('returns false when there is no selection or text is empty', () => {
    const editor = makeTypingEditor()
    const unfocused = snapshot(editor.getContext())

    expect(editor.nodes.commands.insertText({ text: 'x' })).toBe(false)
    expect(editor.nodes.commands.insertText({ at: null, text: 'x' })).toBe(
      false,
    )
    expect(snapshot(editor.getContext())).toEqual(unfocused)

    editor.selection.commands.focus()
    const focused = snapshot(editor.getContext())
    expect(editor.nodes.commands.insertText({ text: '' })).toBe(false)
    expect(snapshot(editor.getContext())).toEqual(focused)
  })

  test('leaves markdown and URLs as plain text at the caret', () => {
    const editor = makeEditor({
      autolink: { enabled: true },
      markdown: { enabled: true },
    })
    editor.selection.commands.focus()

    expect(
      editor.nodes.commands.insertText({
        text: '**hi** https://example.com ',
      }),
    ).toBe(true)

    const after = firstInlineBlock(editor.getContext())
    expect(after.content.every((item) => isTextNode(item))).toBe(true)
    expect(
      after.content.every(
        (item) =>
          !isInlineNodeWithEditableText(item) ||
          !isMarkEnabled(item.marks, 'bold'),
      ),
    ).toBe(true)
    expect(blockTexts(editor.getContext())).toEqual([
      '**hi** https://example.com ',
    ])
  })

  test('undo/redo round-trip at the caret', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    const before = snapshot(editor.getContext())

    expect(editor.nodes.commands.insertText({ text: 'Hello' })).toBe(true)

    const after = snapshot(editor.getContext())
    editor.history.commands.undo()
    expect(snapshot(editor.getContext())).toEqual(before)
    editor.history.commands.redo()
    expect(snapshot(editor.getContext())).toEqual(after)
  })

  test('applies with an ai-agent source at the caret', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    const applied: Transaction[] = []
    editor.events.transactionDidApply.subscribe((transaction) => {
      applied.push(transaction)
    })

    expect(editor.nodes.commands.insertText({ text: 'Hi' }, 'ai-agent')).toBe(
      true,
    )
    expect(applied.at(-1)?.policy?.source).toBe('ai-agent')
    expect(blockTexts(editor.getContext())).toEqual(['Hi'])
  })
})

describe('Dactylo isolateText', () => {
  test('a caret is a no-op', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const before = snapshot(editor.getContext())

    expect(
      editor.nodes.commands.isolateText({
        metadata: { value: { fontSize: 24 } },
      }),
    ).toEqual([])
    expect(snapshot(editor.getContext())).toEqual(before)
  })

  test('returns [] when there is no selection', () => {
    const editor = makeTypingEditor()
    const unfocused = snapshot(editor.getContext())

    expect(editor.nodes.commands.isolateText()).toEqual([])
    expect(
      editor.nodes.commands.isolateText({
        at: null,
        metadata: { value: { fontSize: 24 } },
      }),
    ).toEqual([])
    expect(snapshot(editor.getContext())).toEqual(unfocused)
  })

  test('isolates an explicit range and writes metadata on the middle', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello World')
    const { blockId, nodeId } = requireCursor(editor.getContext())

    const ids = editor.nodes.commands.isolateText({
      blockId,
      from: 3,
      metadata: { value: { fontSize: 24 } },
      nodeId,
      to: 8,
    })

    const [prefix, middle, suffix] = firstInlineBlock(
      editor.getContext(),
    ).content
    if (
      !prefix ||
      !middle ||
      !suffix ||
      !isTextNode(prefix) ||
      !isTextNode(middle) ||
      !isTextNode(suffix)
    ) {
      throw new Error('Expected a three-way text split')
    }

    expect(ids).toEqual([middle.id])
    expect(prefix.text).toBe('Hel')
    expect(middle.text).toBe('lo Wo')
    expect(suffix.text).toBe('rld')
    expect(middle.metadata).toEqual({ fontSize: 24 })
    expect(prefix.metadata).toEqual({})
    expect(suffix.metadata).toEqual({})

    const { selection } = editor.getContext()
    expect(selection?.__type).toBe('range')
    if (selection?.__type !== 'range') {
      throw new Error('Expected the isolated run to stay selected')
    }
    expect(selection.anchor.nodeId).toBe(middle.id)
    expect(selection.anchor.offset).toBe(0)
    expect(selection.focus.nodeId).toBe(middle.id)
    expect(selection.focus.offset).toBe(middle.text.length)
  })

  test('isolates a range via at after blur', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello World')
    const cursor = requireCursor(editor.getContext())
    const at = createRange(
      { blockId: cursor.blockId, nodeId: cursor.nodeId, offset: 3 },
      { blockId: cursor.blockId, nodeId: cursor.nodeId, offset: 8 },
    )
    editor.selection.commands.blur()

    const ids = editor.nodes.commands.isolateText({ at })

    const [prefix, middle, suffix] = firstInlineBlock(
      editor.getContext(),
    ).content
    if (!prefix || !middle || !suffix || !isTextNode(middle)) {
      throw new Error('Expected a three-way text split')
    }
    expect(ids).toEqual([middle.id])
    expect(middle.text).toBe('lo Wo')

    const { selection } = editor.getContext()
    expect(selection?.__type).toBe('range')
    if (selection?.__type !== 'range') {
      throw new Error('Expected the isolated run to stay selected')
    }
    expect(selection.anchor.nodeId).toBe(middle.id)
    expect(selection.anchor.offset).toBe(0)
    expect(selection.focus.nodeId).toBe(middle.id)
    expect(selection.focus.offset).toBe(middle.text.length)
  })

  test('undo/redo round-trip', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello World')
    const { blockId, nodeId } = requireCursor(editor.getContext())
    const before = snapshot(editor.getContext())

    expect(
      editor.nodes.commands.isolateText({
        blockId,
        from: 3,
        nodeId,
        to: 8,
      }).length,
    ).toBe(1)

    const after = snapshot(editor.getContext())
    editor.history.commands.undo()
    expect(snapshot(editor.getContext())).toEqual(before)
    editor.history.commands.redo()
    expect(snapshot(editor.getContext())).toEqual(after)
  })

  test('applies with an ai-agent source', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello World')
    const { blockId, nodeId } = requireCursor(editor.getContext())
    const applied: Transaction[] = []
    editor.events.transactionDidApply.subscribe((transaction) => {
      applied.push(transaction)
    })

    expect(
      editor.nodes.commands.isolateText(
        { blockId, from: 3, nodeId, to: 8 },
        'ai-agent',
      ).length,
    ).toBe(1)
    expect(applied.at(-1)?.policy?.source).toBe('ai-agent')
  })
})

describe('Dactylo nodes delete', () => {
  test('returns false when the target is missing', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    const block = firstInlineBlock(editor.getContext())
    const [node] = block.content
    if (!node) {
      throw new Error('Expected the empty text node')
    }
    const before = snapshot(editor.getContext())

    expect(
      editor.nodes.commands.delete({
        blockId: 'bl_missing' as BlockId,
        nodeId: node.id,
      }),
    ).toBe(false)
    expect(
      editor.nodes.commands.delete({
        blockId: block.id,
        nodeId: generateNodeId(),
      }),
    ).toBe(false)
    expect(snapshot(editor.getContext())).toEqual(before)
  })

  test('collapses the last node of the first block to canonical empty text', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const block = firstInlineBlock(editor.getContext())
    const [hello] = block.content
    if (!hello || !isTextNode(hello)) {
      throw new Error('Expected Hello')
    }
    const before = snapshot(editor.getContext())

    expect(
      editor.nodes.commands.delete({ blockId: block.id, nodeId: hello.id }),
    ).toBe(true)

    const after = firstInlineBlock(editor.getContext())
    expect(after.id).toBe(block.id)
    expect(after.content).toHaveLength(1)
    const [placeholder] = after.content
    if (!placeholder || !isTextNode(placeholder)) {
      throw new Error('Expected canonical empty text')
    }
    expect(placeholder.text).toBe('')
    expect(blockTexts(editor.getContext())).toEqual([''])

    const undone = snapshot(editor.getContext())
    editor.history.commands.undo()
    expect(snapshot(editor.getContext())).toEqual(before)
    editor.history.commands.redo()
    expect(snapshot(editor.getContext())).toEqual(undone)
  })

  test('restores a caret runway after a line break', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    const blockId = editor.blocks.commands.insert({
      spec: {
        content: [
          { text: 'Hello', type: 'text' },
          { type: 'line_break' },
          { text: 'World', type: 'text' },
        ],
        type: 'paragraph',
      },
    })
    if (!blockId) {
      throw new Error('Expected an inserted paragraph')
    }

    const block = nthInlineBlock(editor.getContext(), 1)
    const [_hello, _break, world] = block.content
    if (!world || !isTextNode(world)) {
      throw new Error('Expected World')
    }

    expect(
      editor.nodes.commands.delete({ blockId: block.id, nodeId: world.id }),
    ).toBe(true)

    const after = nthInlineBlock(editor.getContext(), 1)
    expect(after.content).toHaveLength(3)
    const [hello, lineBreak, runway] = after.content
    if (!hello || !isTextNode(hello) || hello.text !== 'Hello') {
      throw new Error('Expected Hello to remain')
    }
    if (!lineBreak || !isLineBreakNode(lineBreak)) {
      throw new Error('Expected the line break to remain')
    }
    if (!runway || !isTextNode(runway) || runway.text !== '') {
      throw new Error('Expected an empty caret runway')
    }
    expect(requireCursor(editor.getContext()).nodeId).toBe(runway.id)
  })

  test('joins adjacent text after deleting a mention between them', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    const blockId = editor.blocks.commands.insert({
      spec: {
        content: [
          { text: 'Hello', type: 'text' },
          {
            entity: { data: { name: 'jane' }, id: 'jane' },
            type: 'mention',
          },
          { text: 'World', type: 'text' },
        ],
        type: 'paragraph',
      },
    })
    if (!blockId) {
      throw new Error('Expected an inserted paragraph')
    }

    const block = nthInlineBlock(editor.getContext(), 1)
    const [, mention] = block.content
    if (!mention || !isMentionNode(mention)) {
      throw new Error('Expected a mention')
    }

    expect(
      editor.nodes.commands.delete({ blockId: block.id, nodeId: mention.id }),
    ).toBe(true)

    const after = nthInlineBlock(editor.getContext(), 1)
    expect(after.content).toHaveLength(1)
    const [joined] = after.content
    if (!joined || !isTextNode(joined)) {
      throw new Error('Expected joined text')
    }
    expect(joined.text).toBe('HelloWorld')
  })

  test('applies with an ai-agent source', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const block = firstInlineBlock(editor.getContext())
    const [hello] = block.content
    if (!hello) {
      throw new Error('Expected Hello')
    }
    const applied: Transaction[] = []
    editor.events.transactionDidApply.subscribe((transaction) => {
      applied.push(transaction)
    })

    expect(
      editor.nodes.commands.delete(
        { blockId: block.id, nodeId: hello.id },
        'ai-agent',
      ),
    ).toBe(true)
    expect(applied.at(-1)?.policy?.source).toBe('ai-agent')
  })
})

describe('Dactylo nodes insert', () => {
  const jane = { data: { name: 'jane' }, id: 'jane' }

  test('inserts at the live caret', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const before = snapshot(editor.getContext())

    const nodeId = editor.nodes.commands.insert({
      spec: { entity: jane, type: 'mention' },
    })
    if (!nodeId) {
      throw new Error('Expected an inserted mention')
    }

    const after = firstInlineBlock(editor.getContext())
    expect(after.content).toHaveLength(3)
    const [_hello, mention, runway] = after.content
    if (!mention || !isMentionNode(mention)) {
      throw new Error('Expected the inserted mention')
    }
    if (!runway || !isTextNode(runway) || runway.text !== '') {
      throw new Error('Expected an empty caret runway')
    }
    expect(mention.id).toBe(nodeId)
    expect(requireCursor(editor.getContext()).nodeId).toBe(runway.id)

    const undone = snapshot(editor.getContext())
    editor.history.commands.undo()
    expect(snapshot(editor.getContext())).toEqual(before)
    editor.history.commands.redo()
    expect(snapshot(editor.getContext())).toEqual(undone)
  })

  test('inserts at an explicit offset', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const { blockId, nodeId } = requireCursor(editor.getContext())

    const insertedId = editor.nodes.commands.insert({
      blockId,
      nodeId,
      offset: 2,
      spec: { text: 'X', type: 'text' },
    })
    if (!insertedId) {
      throw new Error('Expected an inserted text node')
    }

    const after = firstInlineBlock(editor.getContext())
    expect(after.content).toHaveLength(3)
    const [prefix, inserted, suffix] = after.content
    if (!prefix || !isTextNode(prefix) || prefix.text !== 'He') {
      throw new Error('Expected He')
    }
    if (!inserted || !isTextNode(inserted) || inserted.text !== 'X') {
      throw new Error('Expected X')
    }
    if (!suffix || !isTextNode(suffix) || suffix.text !== 'llo') {
      throw new Error('Expected llo')
    }
    expect(inserted.id).toBe(insertedId)
    expect(requireCursor(editor.getContext())).toMatchObject({
      nodeId: inserted.id,
      offset: 1,
    })
  })

  test('inserts via at after blur', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const cursor = requireCursor(editor.getContext())
    editor.selection.commands.blur()

    const nodeId = editor.nodes.commands.insert({
      at: {
        __type: 'cursor',
        anchor: { ...cursor, offset: cursor.offset },
      },
      spec: { type: 'line_break' },
    })
    if (!nodeId) {
      throw new Error('Expected an inserted line break')
    }

    const after = firstInlineBlock(editor.getContext())
    expect(after.content).toHaveLength(3)
    const [_hello, lineBreak, runway] = after.content
    if (!lineBreak || !isLineBreakNode(lineBreak)) {
      throw new Error('Expected the inserted line break')
    }
    if (!runway || !isTextNode(runway) || runway.text !== '') {
      throw new Error('Expected an empty caret runway')
    }
    expect(lineBreak.id).toBe(nodeId)
    expect(requireCursor(editor.getContext()).nodeId).toBe(runway.id)
  })

  test('applies with an ai-agent source', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const applied: Transaction[] = []
    editor.events.transactionDidApply.subscribe((transaction) => {
      applied.push(transaction)
    })

    expect(
      editor.nodes.commands.insert(
        { spec: { entity: jane, type: 'mention' } },
        'ai-agent',
      ),
    ).not.toBeNull()
    expect(applied.at(-1)?.policy?.source).toBe('ai-agent')
  })

  test('events.mentionDidCreated fires with from insert-node', () => {
    const editor = makeTypingEditor()
    const events: MentionDidCreatedEvent[] = []
    editor.events.mentionDidCreated.subscribe((event) => {
      events.push(event)
    })
    editor.selection.commands.focus()
    typeText(editor, 'Hello')

    const nodeId = editor.nodes.commands.insert({
      spec: { entity: jane, metadata: { bgColor: 'blue' }, type: 'mention' },
    })
    if (!nodeId) {
      throw new Error('Expected an inserted mention')
    }

    const after = firstInlineBlock(editor.getContext())
    const mention = after.content.find(isMentionNode)
    if (!mention) {
      throw new Error('Expected the inserted mention')
    }

    expect(events).toEqual([
      {
        createdAt: mention.createdAt,
        entity: jane,
        from: 'insert-node',
        metadata: { bgColor: 'blue' },
        uid: mention.uid,
        source: 'user',
      },
    ])
  })

  test('insert emits nodes/insert with the spec payload', () => {
    const editor = makeTypingEditor()
    const commands: DactyloCommandEvent[] = []
    editor.events.commands.subscribe((event) => {
      commands.push(event)
    })
    editor.selection.commands.focus()
    const opts = { spec: { text: 'Hi', type: 'text' as const } }

    const nodeId = editor.nodes.commands.insert(opts, 'ai-agent')
    if (!nodeId) {
      throw new Error('Expected an inserted text node')
    }

    expect(commands.at(-1)).toEqual(
      expect.objectContaining({
        command: 'nodes/insert',
        payload: { opts, source: 'ai-agent' },
        status: 'success',
      }),
    )
  })
})

describe('Dactylo nodes patch', () => {
  const jane = { data: { name: 'jane' }, id: 'jane' }

  test('patches text in place and clamps the caret', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const block = firstInlineBlock(editor.getContext())
    const [node] = block.content
    if (!node || !isTextNode(node)) {
      throw new Error('Expected a text node')
    }
    const before = snapshot(editor.getContext())

    expect(
      editor.nodes.commands.patch({
        blockId: block.id,
        nodeId: node.id,
        spec: { text: 'Hi', type: 'text' },
      }),
    ).toBe(true)

    const [patched] = firstInlineBlock(editor.getContext()).content
    if (!patched || !isTextNode(patched)) {
      throw new Error('Expected the patched text node')
    }
    expect(patched.id).toBe(node.id)
    expect(patched.text).toBe('Hi')
    expect(requireCursor(editor.getContext()).offset).toBe(2)

    const undone = snapshot(editor.getContext())
    editor.history.commands.undo()
    expect(snapshot(editor.getContext())).toEqual(before)
    editor.history.commands.redo()
    expect(snapshot(editor.getContext())).toEqual(undone)
  })

  test('type mismatch is a no-op', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const block = firstInlineBlock(editor.getContext())
    const [node] = block.content
    if (!node) {
      throw new Error('Expected a text node')
    }
    const before = snapshot(editor.getContext())

    expect(
      editor.nodes.commands.patch({
        blockId: block.id,
        nodeId: node.id,
        spec: {
          text: 'Dactylo',
          type: 'link',
          url: { href: 'https://example.com', title: '' },
        },
      }),
    ).toBe(false)
    expect(snapshot(editor.getContext())).toEqual(before)
  })

  test('patches a mention entity without mentionDidCreated', () => {
    const editor = makeTypingEditor()
    const events: MentionDidCreatedEvent[] = []
    editor.events.mentionDidCreated.subscribe((event) => {
      events.push(event)
    })
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const insertedId = editor.nodes.commands.insert({
      spec: { entity: jane, type: 'mention' },
    })
    if (!insertedId) {
      throw new Error('Expected an inserted mention')
    }
    events.length = 0

    const block = firstInlineBlock(editor.getContext())
    const mention = block.content.find(isMentionNode)
    if (!mention) {
      throw new Error('Expected the inserted mention')
    }
    const { uid } = mention

    expect(
      editor.nodes.commands.patch({
        blockId: block.id,
        nodeId: mention.id,
        spec: {
          entity: { data: { name: 'ada' }, id: 'ada' },
          type: 'mention',
        },
      }),
    ).toBe(true)

    const patched = firstInlineBlock(editor.getContext()).content.find(
      isMentionNode,
    )
    if (!patched) {
      throw new Error('Expected the patched mention')
    }
    expect(patched.uid).toBe(uid)
    expect(patched.entity).toEqual({ data: { name: 'ada' }, id: 'ada' })
    expect(events).toEqual([])
  })

  test('applies with an ai-agent source', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const block = firstInlineBlock(editor.getContext())
    const [node] = block.content
    if (!node) {
      throw new Error('Expected a text node')
    }
    const applied: Transaction[] = []
    editor.events.transactionDidApply.subscribe((transaction) => {
      applied.push(transaction)
    })

    expect(
      editor.nodes.commands.patch(
        {
          blockId: block.id,
          nodeId: node.id,
          spec: { metadata: { value: { a: 1 } }, type: 'text' },
        },
        'ai-agent',
      ),
    ).toBe(true)
    expect(applied.at(-1)?.policy?.source).toBe('ai-agent')
  })

  test('emits nodes/patch with the spec payload', () => {
    const editor = makeTypingEditor()
    const commands: DactyloCommandEvent[] = []
    editor.events.commands.subscribe((event) => {
      commands.push(event)
    })
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const block = firstInlineBlock(editor.getContext())
    const [node] = block.content
    if (!node) {
      throw new Error('Expected a text node')
    }
    const opts = {
      blockId: block.id,
      nodeId: node.id,
      spec: { text: 'Hi' as const, type: 'text' as const },
    }

    expect(editor.nodes.commands.patch(opts, 'ai-agent')).toBe(true)
    expect(commands.at(-1)).toEqual(
      expect.objectContaining({
        command: 'nodes/patch',
        payload: { opts, source: 'ai-agent' },
        status: 'success',
      }),
    )
  })
})

describe('Dactylo addDiscussion', () => {
  const discussion = { data: { pending: true }, id: 'discussion-1' }
  const stamped = {
    createdAt: expect.any(Date),
    data: { pending: true },
    id: 'discussion-1',
    resolved: false,
    updatedAt: null,
  }

  test('a caret is a no-op', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const before = snapshot(editor.getContext())

    expect(editor.nodes.commands.addDiscussion({ discussion })).toEqual([])
    expect(snapshot(editor.getContext())).toEqual(before)
  })

  test('stamps an explicit mention and returns its id', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()

    const blockId = editor.blocks.commands.insert({
      spec: {
        content: [
          {
            entity: { data: { name: 'jane' }, id: 'jane' },
            type: 'mention',
          },
        ],
        type: 'paragraph',
      },
    })
    if (!blockId) {
      throw new Error('Expected an inserted paragraph')
    }

    const [jane] = nthInlineBlock(editor.getContext(), 1).content
    if (!jane || !isMentionNode(jane)) {
      throw new Error('Expected a mention')
    }

    const ids = editor.nodes.commands.addDiscussion({
      blockId,
      from: 0,
      nodeId: jane.id,
      discussion,
      to: 0,
    })

    const [after] = nthInlineBlock(editor.getContext(), 1).content
    if (!after || !isMentionNode(after)) {
      throw new Error('Expected the mention to remain')
    }

    expect(ids).toEqual([jane.id])
    expect(after.discussions).toEqual([stamped])
  })

  test('stamps a range over text, a mention, and a link', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()

    const blockId = editor.blocks.commands.insert({
      spec: {
        content: [
          { text: 'hello', type: 'text' },
          {
            entity: { data: { name: 'jane' }, id: 'jane' },
            type: 'mention',
          },
          {
            text: 'docs',
            type: 'link',
            url: { href: 'https://example.com', title: 'Example' },
          },
          { text: 'world', type: 'text' },
        ],
        type: 'paragraph',
      },
    })
    if (!blockId) {
      throw new Error('Expected an inserted paragraph')
    }

    const block = nthInlineBlock(editor.getContext(), 1)
    const [hello, jane, docs, world] = block.content
    if (!hello || !jane || !docs || !world) {
      throw new Error('Expected hello / mention / link / world')
    }

    const ids = editor.nodes.commands.addDiscussion({
      at: createRange(
        { blockId, nodeId: hello.id, offset: 0 },
        {
          blockId,
          nodeId: world.id,
          offset: world.__type === 'text' ? world.text.length : 0,
        },
      ),
      discussion,
    })

    const after = nthInlineBlock(editor.getContext(), 1)
    expect(after.content).toHaveLength(4)

    for (const node of after.content) {
      if (!isDiscussableInlineNode(node)) {
        throw new Error('Expected discussable nodes')
      }
      expect(node.discussions).toEqual([stamped])
    }

    const [, mentionAfter, linkAfter] = after.content
    if (
      !mentionAfter ||
      !linkAfter ||
      !isMentionNode(mentionAfter) ||
      !isLinkNode(linkAfter)
    ) {
      throw new Error('Expected mention and link in the range')
    }

    expect(ids).toEqual(after.content.map((node) => node.id))
    expect(mentionAfter.id).toBe(jane.id)
    expect(linkAfter.id).toBe(docs.id)
  })

  test('a partial link slice returns the middle id', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()

    const blockId = editor.blocks.commands.insert({
      spec: {
        content: [
          {
            text: 'Hello World',
            type: 'link',
            url: { href: 'https://example.com', title: 'Example' },
          },
        ],
        type: 'paragraph',
      },
    })
    if (!blockId) {
      throw new Error('Expected an inserted paragraph')
    }

    const [docs] = nthInlineBlock(editor.getContext(), 1).content
    if (!docs || !isLinkNode(docs)) {
      throw new Error('Expected a link')
    }

    const ids = editor.nodes.commands.addDiscussion({
      blockId,
      from: 3,
      nodeId: docs.id,
      discussion,
      to: 8,
    })

    const { content } = nthInlineBlock(editor.getContext(), 1)
    const [prefix, middle, suffix] = content
    if (
      !prefix ||
      !middle ||
      !suffix ||
      !isLinkNode(prefix) ||
      !isLinkNode(middle) ||
      !isLinkNode(suffix)
    ) {
      throw new Error('Expected a three-way link split')
    }

    expect(ids).toEqual([middle.id])
    expect(middle.discussions).toEqual([stamped])
    expect(prefix.discussions).toEqual([])
    expect(suffix.discussions).toEqual([])
    expect(middle.url).toEqual(docs.url)
  })

  test('throws when the discussion id already exists in the document', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()

    const blockId = editor.blocks.commands.insert({
      spec: {
        content: [
          { text: 'hello', type: 'text' },
          { text: 'world', type: 'text' },
        ],
        type: 'paragraph',
      },
    })
    if (!blockId) {
      throw new Error('Expected an inserted paragraph')
    }

    const [hello, world] = nthInlineBlock(editor.getContext(), 1).content
    if (!hello || !world || !isTextNode(hello) || !isTextNode(world)) {
      throw new Error('Expected hello / world text nodes')
    }

    editor.nodes.commands.addDiscussion({
      blockId,
      from: 0,
      nodeId: hello.id,
      discussion,
      to: hello.text.length,
    })

    const before = snapshot(editor.getContext())
    const restoreErrorLog = silenceDactyloErrorLog()

    try {
      editor.nodes.commands.addDiscussion({
        blockId,
        from: 0,
        nodeId: world.id,
        discussion,
        to: world.text.length,
      })
    } catch (error) {
      expect(error).toBeInstanceOf(DactyloError)
      expect(error instanceof DactyloError ? error.code : undefined).toBe(
        'DISCUSSIONS_INVARIANT_VIOLATION',
      )
      expect(snapshot(editor.getContext())).toEqual(before)
      return
    } finally {
      restoreErrorLog()
    }

    expect.unreachable('Expected addDiscussion to throw')
  })
})

describe('Dactylo nodes.tools.read', () => {
  test('returns the inline node by block and node id', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const block = firstInlineBlock(editor.getContext())
    const [node] = block.content
    if (!node) {
      throw new Error('Expected a text node')
    }

    expect(
      editor.nodes.tools.read({ blockId: block.id, nodeId: node.id }),
    ).toEqual(node)
  })

  test('returns null when the block or node is missing without emitting errors', () => {
    const editor = makeTypingEditor()
    const block = firstInlineBlock(editor.getContext())
    const [node] = block.content
    if (!node) {
      throw new Error('Expected a text node')
    }

    const errors: DactyloErrorEvent[] = []
    editor.events.errors.subscribe((event) => {
      errors.push(event)
    })

    expect(
      editor.nodes.tools.read({
        blockId: 'bl_missing' as BlockId,
        nodeId: node.id,
      }),
    ).toBeNull()
    expect(
      editor.nodes.tools.read({
        blockId: block.id,
        nodeId: generateNodeId(),
      }),
    ).toBeNull()

    const dividerId = editor.blocks.commands.insert({
      pos: { type: 'end' },
      spec: { type: 'divider' },
    })
    if (!dividerId) {
      throw new Error('Expected an inserted divider')
    }
    expect(
      editor.nodes.tools.read({
        blockId: dividerId,
        nodeId: node.id,
      }),
    ).toBeNull()
    expect(errors).toEqual([])
  })

  test('always executes while read-only', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const block = firstInlineBlock(editor.getContext())
    const [node] = block.content
    if (!node) {
      throw new Error('Expected a text node')
    }

    editor.setEditable(false)
    expect(
      editor.nodes.tools.read({ blockId: block.id, nodeId: node.id }),
    ).toEqual(node)
  })

  test('emits a tools event with the read payload', () => {
    const editor = makeTypingEditor()
    const block = firstInlineBlock(editor.getContext())
    const [node] = block.content
    if (!node) {
      throw new Error('Expected a text node')
    }

    const tools: DactyloToolEvent[] = []
    editor.events.tools.subscribe((event) => {
      tools.push(event)
    })

    const opts = { blockId: block.id, nodeId: node.id }
    expect(editor.nodes.tools.read(opts)).toEqual(node)
    expect(tools.at(-1)).toEqual(
      expect.objectContaining({
        payload: { opts },
        result: node,
        status: 'success',
        tool: 'nodes/read',
      }),
    )
  })
})

describe('Dactylo blocks.tools.read', () => {
  test('returns the block by id', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const block = firstInlineBlock(editor.getContext())

    expect(editor.blocks.tools.read(block.id)).toEqual(block)
  })

  test('returns null when the block is missing without emitting errors', () => {
    const editor = makeTypingEditor()

    const errors: DactyloErrorEvent[] = []
    editor.events.errors.subscribe((event) => {
      errors.push(event)
    })

    expect(editor.blocks.tools.read('bl_missing' as BlockId)).toBeNull()
    expect(errors).toEqual([])
  })

  test('returns a divider when the block exists', () => {
    const editor = makeTypingEditor()
    const dividerId = editor.blocks.commands.insert({
      pos: { type: 'end' },
      spec: { type: 'divider' },
    })
    if (!dividerId) {
      throw new Error('Expected an inserted divider')
    }

    const divider = editor.getContext().state.blocks.get(dividerId)
    expect(divider).toBeDefined()
    expect(editor.blocks.tools.read(dividerId)).toEqual(divider)
  })

  test('always executes while read-only', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const block = firstInlineBlock(editor.getContext())

    editor.setEditable(false)
    expect(editor.blocks.tools.read(block.id)).toEqual(block)
  })

  test('emits a tools event with the read payload', () => {
    const editor = makeTypingEditor()
    const block = firstInlineBlock(editor.getContext())

    const tools: DactyloToolEvent[] = []
    editor.events.tools.subscribe((event) => {
      tools.push(event)
    })

    expect(editor.blocks.tools.read(block.id)).toEqual(block)
    expect(tools.at(-1)).toEqual(
      expect.objectContaining({
        payload: { blockId: block.id },
        result: block,
        status: 'success',
        tool: 'blocks/read',
      }),
    )
  })
})

describe('Dactylo discussions.tools', () => {
  const CREATED_AT = '2026-11-23T00:00:00.000Z'

  function editorWithDiscussions(mentions?: { character?: string }) {
    return makeEditor({
      mentions: { enabled: true, ...mentions },
      initialContent: {
        blocks: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'Hel',
                discussions: [{ createdAt: CREATED_AT, id: 'thread-1' }],
              },
              {
                type: 'text',
                text: 'lo',
                discussions: [{ createdAt: CREATED_AT, id: 'thread-1' }],
              },
            ],
          },
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'done',
                discussions: [
                  {
                    createdAt: CREATED_AT,
                    id: 'thread-2',
                    resolved: true,
                  },
                ],
              },
              {
                entity: { data: { name: 'Jane' }, id: 'user-jane' },
                type: 'mention',
                discussions: [{ createdAt: CREATED_AT, id: 'thread-1' }],
              },
            ],
          },
        ],
      },
    })
  }

  test('list returns empty when the document has no discussions', () => {
    expect(makeEditor().discussions.tools.list()).toEqual([])
  })

  test('list groups one discussion across nodes and concatenates text', () => {
    const editor = editorWithDiscussions()
    const first = firstInlineBlock(editor.getContext())
    const [hello, lo] = first.content
    const second = nthInlineBlock(editor.getContext(), 1)
    const [, mention] = second.content
    if (!hello || !lo || !mention) {
      throw new Error('Expected discussion anchors')
    }

    const [thread] = editor.discussions.tools.list()
    expect(thread).toMatchObject({
      anchors: [
        { blockId: first.id, nodeId: hello.id },
        { blockId: first.id, nodeId: lo.id },
        { blockId: second.id, nodeId: mention.id },
      ],
      createdAt: CREATED_AT,
      id: 'thread-1',
      resolved: false,
      text: 'Hello@user-jane',
      updatedAt: null,
    })
  })

  test('list query.unresolved keeps only unresolved discussions', () => {
    const editor = editorWithDiscussions()

    expect(
      editor.discussions.tools
        .list({ query: { unresolved: true } })
        .map((item) => item.id),
    ).toEqual(['thread-1'])
    expect(editor.discussions.tools.list().map((item) => item.id)).toEqual([
      'thread-1',
      'thread-2',
    ])
  })

  test('list unresolved mentions fall back to the configured mention character plus entity id', () => {
    const [thread] = editorWithDiscussions({
      character: '#',
    }).discussions.tools.list()

    expect(thread?.text).toBe('Hello#user-jane')
  })

  test('list resolveMentionsText is called once with distinct entity ids', () => {
    const editor = editorWithDiscussions()
    const resolveMentionsText = vi.fn((entityIds: readonly string[]) =>
      Object.fromEntries(entityIds.map((id) => [id, id.toUpperCase()])),
    )

    const [thread] = editor.discussions.tools.list({ resolveMentionsText })

    expect(resolveMentionsText).toHaveBeenCalledTimes(1)
    expect(resolveMentionsText).toHaveBeenCalledWith(['user-jane'])
    expect(thread?.text).toBe('HelloUSER-JANE')
  })

  test('list always executes while read-only', () => {
    const editor = editorWithDiscussions()
    editor.setEditable(false)

    expect(editor.discussions.tools.list().map((item) => item.id)).toEqual([
      'thread-1',
      'thread-2',
    ])
  })

  test('list emits a tools event with the list payload', () => {
    const editor = editorWithDiscussions()
    const tools: DactyloToolEvent[] = []
    editor.events.tools.subscribe((event) => {
      tools.push(event)
    })

    const query = { unresolved: true }
    const result = editor.discussions.tools.list({ query })

    expect(tools.at(-1)).toEqual(
      expect.objectContaining({
        payload: { query },
        result,
        status: 'success',
        tool: 'discussions/list',
      }),
    )
  })

  test('read returns one discussion by id', () => {
    const editor = editorWithDiscussions()
    const listed = editor.discussions.tools.list()
    const thread = listed.find((item) => item.id === 'thread-1')

    expect(editor.discussions.tools.read('thread-1')).toEqual(thread)
  })

  test('read returns a resolved discussion and null when missing', () => {
    const editor = editorWithDiscussions()

    expect(editor.discussions.tools.read('thread-2')?.resolved).toBe(true)
    expect(editor.discussions.tools.read('missing')).toBeNull()
  })

  test('read resolveMentionsText only sees this discussion', () => {
    const editor = editorWithDiscussions()
    const resolveMentionsText = vi.fn((entityIds: readonly string[]) =>
      Object.fromEntries(entityIds.map((id) => [id, id.toUpperCase()])),
    )

    expect(
      editor.discussions.tools.read('thread-2', { resolveMentionsText })?.text,
    ).toBe('done')
    expect(resolveMentionsText).not.toHaveBeenCalled()

    expect(
      editor.discussions.tools.read('thread-1', { resolveMentionsText })?.text,
    ).toBe('HelloUSER-JANE')
    expect(resolveMentionsText).toHaveBeenCalledTimes(1)
    expect(resolveMentionsText).toHaveBeenCalledWith(['user-jane'])
  })

  test('read always executes while read-only without emitting errors', () => {
    const editor = editorWithDiscussions()
    const errors: DactyloErrorEvent[] = []
    editor.events.errors.subscribe((event) => {
      errors.push(event)
    })

    editor.setEditable(false)
    expect(editor.discussions.tools.read('thread-1')?.id).toBe('thread-1')
    expect(editor.discussions.tools.read('missing')).toBeNull()
    expect(errors).toEqual([])
  })

  test('read emits a tools event with the read payload', () => {
    const editor = editorWithDiscussions()
    const tools: DactyloToolEvent[] = []
    editor.events.tools.subscribe((event) => {
      tools.push(event)
    })

    const result = editor.discussions.tools.read('thread-1')

    expect(tools.at(-1)).toEqual(
      expect.objectContaining({
        payload: { id: 'thread-1' },
        result,
        status: 'success',
        tool: 'discussions/read',
      }),
    )
  })
})

describe('Dactylo discussions.commands.patch', () => {
  const CREATED_AT = '2026-11-23T00:00:00.000Z'

  function editorWithDiscussions() {
    return makeEditor({
      mentions: { enabled: true },
      initialContent: {
        blocks: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'Hel',
                discussions: [{ createdAt: CREATED_AT, id: 'thread-1' }],
              },
              {
                type: 'text',
                text: 'lo',
                discussions: [{ createdAt: CREATED_AT, id: 'thread-1' }],
              },
            ],
          },
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'done',
                discussions: [
                  {
                    createdAt: CREATED_AT,
                    id: 'thread-2',
                    resolved: true,
                  },
                ],
              },
              {
                entity: { data: { name: 'Jane' }, id: 'user-jane' },
                type: 'mention',
                discussions: [{ createdAt: CREATED_AT, id: 'thread-1' }],
              },
            ],
          },
        ],
      },
    })
  }

  function requireAnchors(editor: ReturnType<typeof editorWithDiscussions>) {
    const first = firstInlineBlock(editor.getContext())
    const [hello, lo] = first.content
    const second = nthInlineBlock(editor.getContext(), 1)
    const [, mention] = second.content
    if (
      !hello ||
      !lo ||
      !mention ||
      !isDiscussableInlineNode(hello) ||
      !isDiscussableInlineNode(lo) ||
      !isDiscussableInlineNode(mention)
    ) {
      throw new Error('Expected discussion anchors')
    }

    return { hello, lo, mention }
  }

  test('patches resolved on every anchor of the discussion', () => {
    const editor = editorWithDiscussions()

    expect(
      editor.discussions.commands.patch({ id: 'thread-1', resolved: true }),
    ).toBe(true)

    const discussion = editor.discussions.tools.read('thread-1')
    expect(discussion?.resolved).toBe(true)
    expect(discussion?.data).toEqual({})

    const { hello, lo, mention } = requireAnchors(editor)
    expect(hello.discussions[0]?.resolved).toBe(true)
    expect(lo.discussions[0]?.resolved).toBe(true)
    expect(mention.discussions[0]?.resolved).toBe(true)
    expect(editor.discussions.tools.read('thread-2')?.resolved).toBe(true)
  })

  test('replaces data and keeps omitted resolved', () => {
    const editor = editorWithDiscussions()

    expect(
      editor.discussions.commands.patch({
        data: { pending: false },
        id: 'thread-1',
      }),
    ).toBe(true)

    const discussion = editor.discussions.tools.read('thread-1')
    expect(discussion?.data).toEqual({ pending: false })
    expect(discussion?.resolved).toBe(false)
  })

  test('missing id or identical values is a no-op', () => {
    const editor = editorWithDiscussions()
    const before = snapshot(editor.getContext())

    expect(
      editor.discussions.commands.patch({ id: 'missing', resolved: true }),
    ).toBe(false)
    expect(
      editor.discussions.commands.patch({ id: 'thread-1', resolved: false }),
    ).toBe(false)
    expect(snapshot(editor.getContext())).toEqual(before)
    expect(editor.discussions.tools.read('thread-1')?.resolved).toBe(false)
  })

  test('undo restores the previous discussion and redo reapplies the patch', () => {
    const editor = editorWithDiscussions()

    editor.discussions.commands.patch({
      id: 'thread-1',
      pushToHistory: true,
      resolved: true,
    })
    editor.history.commands.undo()

    expect(editor.discussions.tools.read('thread-1')?.resolved).toBe(false)

    editor.history.commands.redo()

    expect(editor.discussions.tools.read('thread-1')?.resolved).toBe(true)
  })

  test('does not undo by default', () => {
    const editor = editorWithDiscussions()

    expect(editor.history.tools.canUndo()).toBe(false)
    expect(
      editor.discussions.commands.patch({
        id: 'thread-1',
        resolved: true,
      }),
    ).toBe(true)
    expect(editor.history.tools.canUndo()).toBe(false)
    expect(editor.discussions.tools.read('thread-1')?.resolved).toBe(true)

    editor.history.commands.undo()
    expect(editor.discussions.tools.read('thread-1')?.resolved).toBe(true)
  })

  test('read-only patch is a no-op', () => {
    const editor = editorWithDiscussions()
    editor.setEditable(false)

    expect(
      editor.discussions.commands.patch({ id: 'thread-1', resolved: true }),
    ).toBe(false)
    expect(editor.discussions.tools.read('thread-1')?.resolved).toBe(false)
  })

  test('emits discussions/patch with the opts payload', () => {
    const editor = editorWithDiscussions()
    const commands: DactyloCommandEvent[] = []
    editor.events.commands.subscribe((event) => {
      commands.push(event)
    })

    const opts = { id: 'thread-1', resolved: true }
    expect(editor.discussions.commands.patch(opts, 'ai-agent')).toBe(true)

    expect(commands.at(-1)).toEqual(
      expect.objectContaining({
        command: 'discussions/patch',
        payload: { opts, source: 'ai-agent' },
        result: true,
        status: 'success',
      }),
    )
  })
})

describe('Dactylo discussions.commands.remove', () => {
  const CREATED_AT = '2026-11-23T00:00:00.000Z'

  function editorWithDiscussions() {
    return makeEditor({
      mentions: { enabled: true },
      initialContent: {
        blocks: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'Hel',
                discussions: [{ createdAt: CREATED_AT, id: 'thread-1' }],
              },
              {
                type: 'text',
                text: 'lo',
                discussions: [{ createdAt: CREATED_AT, id: 'thread-1' }],
              },
            ],
          },
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'done',
                discussions: [
                  {
                    createdAt: CREATED_AT,
                    id: 'thread-2',
                    resolved: true,
                  },
                ],
              },
              {
                entity: { data: { name: 'Jane' }, id: 'user-jane' },
                type: 'mention',
                discussions: [{ createdAt: CREATED_AT, id: 'thread-1' }],
              },
            ],
          },
        ],
      },
    })
  }

  test('strips the discussion from every anchor including mentions', () => {
    const editor = editorWithDiscussions()
    const first = firstInlineBlock(editor.getContext())
    const [hel] = first.content

    expect(editor.discussions.commands.remove({ id: 'thread-1' })).toBe(true)
    expect(editor.discussions.tools.read('thread-1')).toBeNull()

    const merged = firstInlineBlock(editor.getContext())
    const [mergedNode] = merged.content
    if (!mergedNode || !isTextNode(mergedNode)) {
      throw new Error('Expected coalesced text node')
    }

    expect(merged.content).toHaveLength(1)
    expect(mergedNode.id).toBe(hel?.id)
    expect(mergedNode.text).toBe('Hello')

    const second = nthInlineBlock(editor.getContext(), 1)
    const [done, mention] = second.content
    if (
      !done ||
      !mention ||
      !isDiscussableInlineNode(done) ||
      !isDiscussableInlineNode(mention)
    ) {
      throw new Error('Expected remaining discussion anchors')
    }

    expect(done.discussions[0]?.id).toBe('thread-2')
    expect(mention.discussions).toEqual([])
    expect(editor.discussions.tools.read('thread-2')?.resolved).toBe(true)
  })

  test('leaves other discussions on the same node', () => {
    const editor = makeEditor({
      initialContent: {
        blocks: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'Hello',
                discussions: [
                  { createdAt: CREATED_AT, id: 'thread-1' },
                  {
                    createdAt: CREATED_AT,
                    id: 'thread-2',
                    resolved: true,
                  },
                ],
              },
            ],
          },
        ],
      },
    })

    expect(editor.discussions.commands.remove({ id: 'thread-1' })).toBe(true)
    expect(editor.discussions.tools.read('thread-1')).toBeNull()
    expect(editor.discussions.tools.read('thread-2')?.resolved).toBe(true)

    const [hello] = firstInlineBlock(editor.getContext()).content
    if (!hello || !isDiscussableInlineNode(hello)) {
      throw new Error('Expected remaining discussion anchor')
    }

    expect(hello.discussions.map((item) => item.id)).toEqual(['thread-2'])
  })

  test('missing id is a no-op', () => {
    const editor = editorWithDiscussions()
    const before = snapshot(editor.getContext())

    expect(editor.discussions.commands.remove({ id: 'missing' })).toBe(false)
    expect(snapshot(editor.getContext())).toEqual(before)
    expect(editor.discussions.tools.read('thread-1')?.id).toBe('thread-1')
  })

  test('undo restores the discussion and split nodes and redo removes them again', () => {
    const editor = editorWithDiscussions()
    const before = snapshot(editor.getContext())
    const first = firstInlineBlock(editor.getContext())
    const [hel] = first.content

    editor.discussions.commands.remove({
      id: 'thread-1',
      pushToHistory: true,
    })
    editor.history.commands.undo()

    expect(snapshot(editor.getContext())).toEqual(before)
    expect(editor.discussions.tools.read('thread-1')?.id).toBe('thread-1')

    editor.history.commands.redo()

    expect(editor.discussions.tools.read('thread-1')).toBeNull()
    expect(firstInlineBlock(editor.getContext()).content[0]?.id).toBe(hel?.id)
  })

  test('does not undo by default', () => {
    const editor = editorWithDiscussions()

    expect(editor.history.tools.canUndo()).toBe(false)
    expect(editor.discussions.commands.remove({ id: 'thread-1' })).toBe(true)
    expect(editor.history.tools.canUndo()).toBe(false)
    expect(editor.discussions.tools.read('thread-1')).toBeNull()

    editor.history.commands.undo()
    expect(editor.discussions.tools.read('thread-1')).toBeNull()
  })

  test('read-only remove is a no-op', () => {
    const editor = editorWithDiscussions()
    editor.setEditable(false)

    expect(editor.discussions.commands.remove({ id: 'thread-1' })).toBe(false)
    expect(editor.discussions.tools.read('thread-1')?.id).toBe('thread-1')
  })

  test('emits discussions/remove with the opts payload', () => {
    const editor = editorWithDiscussions()
    const commands: DactyloCommandEvent[] = []
    editor.events.commands.subscribe((event) => {
      commands.push(event)
    })

    const opts = { id: 'thread-1' }
    expect(editor.discussions.commands.remove(opts, 'ai-agent')).toBe(true)

    expect(commands.at(-1)).toEqual(
      expect.objectContaining({
        command: 'discussions/remove',
        payload: { opts, source: 'ai-agent' },
        result: true,
        status: 'success',
      }),
    )
  })
})

describe('Dactylo read-only mode', () => {
  test('setEditable(false) clears selection and emits editable events', () => {
    const editor = makeTypingEditor()
    const editableEvents: boolean[] = []
    editor.events.editable.subscribe((event) => {
      editableEvents.push(event.editable)
    })

    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    editor.setEditable(false)

    expect(editor.canEdit()).toBe(false)
    expect(editor.getContext().selection).toBeNull()
    expect(editableEvents).toEqual([false])

    editor.setEditable(false)
    expect(editableEvents).toEqual([false])

    editor.setEditable(true)
    expect(editor.canEdit()).toBe(true)
    expect(editableEvents).toEqual([false, true])
  })

  test('commands are no-ops and tools return fallbacks while read-only', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const paragraphId = firstInlineBlock(editor.getContext()).id
    editor.setEditable(false)
    const before = snapshot(editor.getContext())

    expect(sendInput(editor, 'insertText', 'x')).toBe(false)
    editor.marks.commands.toggle('bold')
    editor.history.commands.undo()
    expect(
      editor.blocks.commands.insert({ spec: { type: 'paragraph' } }),
    ).toBeNull()
    expect(
      editor.blocks.commands.insert({ spec: { type: 'quote' } }),
    ).toBeNull()
    expect(
      editor.blocks.commands.insert({ spec: { level: 1, type: 'heading' } }),
    ).toBeNull()
    expect(
      editor.blocks.commands.insert({ spec: { type: 'bullet_list_item' } }),
    ).toBeNull()
    expect(
      editor.blocks.commands.insert({ spec: { type: 'numbered_list_item' } }),
    ).toBeNull()
    expect(
      editor.blocks.commands.insert({ spec: { type: 'checkbox_list_item' } }),
    ).toBeNull()
    expect(
      editor.blocks.commands.insert({ spec: { type: 'divider' } }),
    ).toBeNull()
    expect(editor.blocks.commands.delete(paragraphId)).toBe(false)
    expect(editor.blocks.commands.duplicate(paragraphId)).toBeNull()
    expect(editor.blocks.commands.move(paragraphId, { type: 'end' })).toBe(
      false,
    )
    expect(
      editor.blocks.commands.mutate(paragraphId, {
        kind: 'to_heading',
        level: 1,
      }),
    ).toBe(false)
    expect(
      editor.blocks.commands.patch({
        blockId: paragraphId,
        spec: { metadata: { value: { a: 1 } }, type: 'paragraph' },
      }),
    ).toBe(false)
    expect(
      editor.blocks.commands.patch({
        blockId: paragraphId,
        spec: { metadata: { value: { a: 1 } }, type: 'quote' },
      }),
    ).toBe(false)
    expect(
      editor.blocks.commands.patch({
        blockId: paragraphId,
        spec: { level: 2, type: 'heading' },
      }),
    ).toBe(false)
    expect(
      editor.blocks.commands.patch({
        blockId: paragraphId,
        spec: { metadata: { value: { a: 1 } }, type: 'bullet_list_item' },
      }),
    ).toBe(false)
    expect(
      editor.blocks.commands.patch({
        blockId: paragraphId,
        spec: { type: 'numbered_list_item', variant: 'alpha' },
      }),
    ).toBe(false)
    expect(
      editor.blocks.commands.patch({
        blockId: paragraphId,
        spec: { checked: true, type: 'checkbox_list_item' },
      }),
    ).toBe(false)
    expect(
      editor.blocks.commands.patch({
        blockId: paragraphId,
        spec: { metadata: { value: { a: 1 } }, type: 'divider' },
      }),
    ).toBe(false)
    const [readOnlyNode] = firstInlineBlock(editor.getContext()).content
    if (!readOnlyNode) {
      throw new Error('Expected a text node')
    }
    expect(
      editor.nodes.commands.insertText({
        blockId: paragraphId,
        nodeId: readOnlyNode.id,
        offset: 5,
        text: 'x',
      }),
    ).toBe(false)
    expect(editor.nodes.commands.insertText({ text: 'x' })).toBe(false)
    expect(
      editor.nodes.commands.insert({ spec: { text: 'x', type: 'text' } }),
    ).toBeNull()
    expect(
      editor.nodes.commands.isolateText({
        metadata: { value: { fontSize: 24 } },
      }),
    ).toEqual([])
    expect(
      editor.nodes.commands.delete({
        blockId: paragraphId,
        nodeId: readOnlyNode.id,
      }),
    ).toBe(false)
    expect(
      editor.nodes.commands.patch({
        blockId: paragraphId,
        nodeId: readOnlyNode.id,
        spec: { text: 'x', type: 'text' },
      }),
    ).toBe(false)

    expect(snapshot(editor.getContext())).toEqual(before)
    expect(editor.history.tools.canUndo()).toBe(false)
    expect(editor.selection.tools.isFocused()).toBe(false)
    expect(editor.marks.tools.isActive('bold')).toBe(false)

    editor.setEditable(true)
    expect(editor.history.tools.canUndo()).toBe(true)
    expect(blockTexts(editor.getContext())).toEqual(['Hello'])
  })
})

describe('Dactylo DOM', () => {
  test('getActiveRange returns null when nothing is attached', () => {
    const editor = makeTypingEditor()

    expect(editor.dom.tools.getActiveRange()).toBeNull()
  })

  test('getActiveRange emits a tools event', () => {
    const editor = makeTypingEditor()
    const tools: DactyloToolEvent[] = []
    editor.events.tools.subscribe((event) => {
      tools.push(event)
    })

    editor.dom.tools.getActiveRange()

    expect(tools).toEqual([
      expect.objectContaining({
        result: null,
        status: 'success',
        tool: 'dom/get-active-range',
      }),
    ])
  })
})

describe('Dactylo subscribe and events', () => {
  test('subscribe fires after typing and unsubscribe stops further calls', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()

    const contexts: string[][] = []
    const unsubscribe = editor.subscribe((context) => {
      contexts.push(blockTexts(context))
    })

    typeText(editor, 'Hello')
    expect(contexts).toEqual([['Hello']])

    unsubscribe()
    typeText(editor, '!')
    expect(contexts).toEqual([['Hello']])
    expect(blockTexts(editor.getContext())).toEqual(['Hello!'])
  })

  test('events.commands records composer and marks commands', () => {
    const editor = makeTypingEditor()
    const commands: DactyloCommandEvent[] = []
    editor.events.commands.subscribe((event) => {
      commands.push(event)
    })

    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    editor.marks.commands.toggle('bold')

    expect(commands).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          command: 'composer/send-input',
          result: true,
          status: 'success',
        }),
        expect.objectContaining({
          command: 'marks/toggle',
          status: 'success',
        }),
      ]),
    )
  })

  test('events.transactionDidApply fires after a successful type', () => {
    const editor = makeTypingEditor()
    const applied: Transaction[] = []
    editor.events.transactionDidApply.subscribe((transaction) => {
      applied.push(transaction)
    })

    editor.selection.commands.focus()
    const afterFocus = applied.length
    typeText(editor, 'Hello')

    expect(applied.length).toBeGreaterThan(afterFocus)
    expect(applied.at(-1)?.ops.length).toBeGreaterThan(0)
  })
})

describe('Dactylo safe-execute opts', () => {
  test('forwards command payload on success, read-only fallback, and error', () => {
    const editor = makeTypingEditor()
    const commands: DactyloCommandEvent[] = []
    const errors: DactyloErrorEvent[] = []
    editor.events.commands.subscribe((event) => {
      commands.push(event)
    })
    editor.events.errors.subscribe((event) => {
      errors.push(event)
    })

    editor.marks.commands.toggle('bold', 'ai-agent')
    expect(commands.at(-1)).toEqual(
      expect.objectContaining({
        command: 'marks/toggle',
        payload: { mark: 'bold', source: 'ai-agent' },
        status: 'success',
      }),
    )

    editor.setEditable(false)
    editor.marks.commands.toggle('italic')
    expect(commands.at(-1)).toEqual(
      expect.objectContaining({
        command: 'marks/toggle',
        payload: { mark: 'italic', source: 'user' },
        status: 'success',
      }),
    )

    editor.setEditable(true)
    const missingId = 'bl_missing' as BlockId

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {
      /* silence expected DactyloError log */
    })
    const opts = { blockId: missingId, spec: { type: 'paragraph' as const } }
    try {
      expect(() => editor.blocks.commands.patch(opts)).toThrow(DactyloError)
    } finally {
      errorSpy.mockRestore()
    }

    expect(commands.at(-1)).toEqual(
      expect.objectContaining({
        command: 'blocks/patch',
        payload: { opts, source: 'user' },
        status: 'error',
      }),
    )
    expect(errors).toEqual([
      expect.objectContaining({
        command: 'blocks/patch',
        payload: { opts, source: 'user' },
      }),
    ])
    expect(commands.at(-1)?.error).toBe(errors[0]?.error)
  })

  test('insert emits blocks/insert with the spec payload', () => {
    const editor = makeTypingEditor()
    const commands: DactyloCommandEvent[] = []
    editor.events.commands.subscribe((event) => {
      commands.push(event)
    })

    editor.selection.commands.focus()
    const opts = { spec: { type: 'paragraph' as const } }
    const blockId = editor.blocks.commands.insert(opts, 'ai-agent')
    if (!blockId) {
      throw new Error('Expected an inserted paragraph')
    }

    expect(commands.at(-1)).toEqual(
      expect.objectContaining({
        command: 'blocks/insert',
        payload: { opts, source: 'ai-agent' },
        status: 'success',
      }),
    )
  })

  test('patch emits blocks/patch with the spec payload', () => {
    const editor = makeTypingEditor()
    const commands: DactyloCommandEvent[] = []
    editor.events.commands.subscribe((event) => {
      commands.push(event)
    })

    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    const blockId = firstInlineBlock(editor.getContext()).id
    const opts = {
      blockId,
      spec: { metadata: { value: { a: 1 } }, type: 'paragraph' as const },
    }

    expect(editor.blocks.commands.patch(opts, 'ai-agent')).toBe(true)

    expect(commands.at(-1)).toEqual(
      expect.objectContaining({
        command: 'blocks/patch',
        payload: { opts, source: 'ai-agent' },
        status: 'success',
      }),
    )
  })

  test('forwards tool payload on success and read-only fallback', () => {
    const editor = makeTypingEditor()
    const tools: DactyloToolEvent[] = []
    editor.events.tools.subscribe((event) => {
      tools.push(event)
    })

    expect(editor.marks.tools.isActive('bold')).toBe(false)
    expect(tools.at(-1)).toEqual(
      expect.objectContaining({
        payload: { mark: 'bold' },
        result: false,
        status: 'success',
        tool: 'marks/is-active',
      }),
    )

    editor.setEditable(false)
    expect(editor.marks.tools.isActive('italic')).toBe(false)
    expect(tools.at(-1)).toEqual(
      expect.objectContaining({
        payload: { mark: 'italic' },
        result: false,
        status: 'success',
        tool: 'marks/is-active',
      }),
    )
  })

  test('omits payload from events when the call has none', () => {
    const editor = makeTypingEditor()
    const commands: DactyloCommandEvent[] = []
    const tools: DactyloToolEvent[] = []
    editor.events.commands.subscribe((event) => {
      commands.push(event)
    })
    editor.events.tools.subscribe((event) => {
      tools.push(event)
    })

    editor.selection.commands.focus()
    expect(editor.history.tools.canUndo()).toBe(false)

    expect(commands).toEqual([
      expect.objectContaining({
        command: 'selection/focus',
        payload: undefined,
        status: 'success',
      }),
    ])
    expect(tools).toEqual([
      expect.objectContaining({
        payload: undefined,
        result: false,
        status: 'success',
        tool: 'history/can-undo',
      }),
    ])
  })

  test('client-only command falls back without DOM and still forwards payload', () => {
    const editor = makeTypingEditor()
    const commands: DactyloCommandEvent[] = []
    editor.events.commands.subscribe((event) => {
      commands.push(event)
    })
    editor.selection.commands.focus()

    withUnavailableDOM(() => {
      expect(sendInput(editor, 'insertText', 'x')).toBe(false)
    })

    expect(commands.at(-1)).toEqual(
      expect.objectContaining({
        command: 'composer/send-input',
        payload: expect.objectContaining({ event: expect.anything() }),
        result: false,
        status: 'success',
      }),
    )
    expect(blockTexts(editor.getContext())).toEqual([''])
  })

  test('client-only tool falls back without DOM', () => {
    const editor = makeMentionsEditor()
    editor.selection.commands.focus()
    typeMentionQuery(editor, 'john')
    expect(editor.mentions.tools.isBuffering()).toBe(true)
    expect(editor.mentions.tools.getBufferedText()).toBe('john')

    const tools: DactyloToolEvent[] = []
    editor.events.tools.subscribe((event) => {
      tools.push(event)
    })

    withUnavailableDOM(() => {
      expect(editor.mentions.tools.isBuffering()).toBe(false)
      expect(editor.mentions.tools.getBufferedText()).toBeNull()
    })

    expect(tools).toEqual([
      expect.objectContaining({
        result: false,
        status: 'success',
        tool: 'mentions/is-buffering',
      }),
      expect.objectContaining({
        result: null,
        status: 'success',
        tool: 'mentions/get-buffered-text',
      }),
    ])
  })

  test('client-only command still runs when DOM is available', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()

    expect(sendInput(editor, 'insertText', 'Hello')).toBe(true)
    expect(blockTexts(editor.getContext())).toEqual(['Hello'])
  })

  test('`alwaysExecute` tools still run while read-only', () => {
    const empty = makeTypingEditor()
    const emptyId = firstInlineBlock(empty.getContext()).id
    empty.setEditable(false)
    expect(empty.blocks.tools.isWithEmptyInlineContent(emptyId)).toBe('empty')
    expect(empty.history.tools.canUndo()).toBe(false)

    const filled = makeTypingEditor()
    filled.selection.commands.focus()
    typeText(filled, 'Hello')
    const filledId = firstInlineBlock(filled.getContext()).id
    filled.setEditable(false)
    expect(filled.blocks.tools.isWithEmptyInlineContent(filledId)).toBe(
      'not-empty',
    )
  })

  test('isWithEmptyInlineContent returns never for a missing block without emitting errors', () => {
    const editor = makeTypingEditor()
    const missingId = 'bl_missing' as BlockId

    const tools: DactyloToolEvent[] = []
    const errors: DactyloErrorEvent[] = []
    editor.events.tools.subscribe((event) => {
      tools.push(event)
    })
    editor.events.errors.subscribe((event) => {
      errors.push(event)
    })

    expect(editor.blocks.tools.isWithEmptyInlineContent(missingId)).toBe(
      'never',
    )

    expect(tools.at(-1)).toEqual(
      expect.objectContaining({
        payload: undefined,
        result: 'never',
        status: 'success',
        tool: 'blocks/is-with-empty-inline-content',
      }),
    )
    expect(errors).toEqual([])
  })
})

describe('Dactylo commands batch', () => {
  test('groups several commands into one undo', async () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    const before = snapshot(editor.getContext())

    await editor.commands.batch(() => {
      if (
        !editor.blocks.commands.insert({
          pos: { type: 'end' },
          spec: { type: 'quote' },
        })
      ) {
        throw new Error('Expected an inserted quote')
      }
      if (
        !editor.blocks.commands.insert({
          pos: { type: 'end' },
          spec: { type: 'divider' },
        })
      ) {
        throw new Error('Expected an inserted divider')
      }
    }, {})

    expect(editor.getContext().state.blockOrderById.length).toBeGreaterThan(
      before.blocks.length,
    )
    expect(editor.history.tools.canUndo()).toBe(true)

    editor.history.commands.undo()
    expect(snapshot(editor.getContext())).toEqual(before)
    expect(editor.history.tools.canRedo()).toBe(true)
  })

  test('is the path for an AI agent step: apply now, one commit, one undo', async () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    const before = snapshot(editor.getContext())

    const applied: Transaction[] = []
    editor.events.transactionDidApply.subscribe((transaction) => {
      applied.push(transaction)
    })
    const commands: DactyloCommandEvent[] = []
    editor.events.commands.subscribe((event) => {
      commands.push(event)
    })

    await editor.commands.batch(
      async () => {
        const output = await Promise.resolve({
          blocks: [
            {
              content: [{ text: 'Title', type: 'text' as const }],
              level: 1 as const,
              type: 'heading' as const,
            },
            {
              content: [{ text: 'Body', type: 'text' as const }],
              type: 'paragraph' as const,
            },
          ],
        })

        for (const spec of output.blocks) {
          const blockId = editor.blocks.commands.insert(
            { pos: { type: 'end' }, spec },
            'ai-agent',
          )
          if (!blockId) {
            throw new Error('Expected an inserted block')
          }

          expect(editor.getContext().state.blocks.has(blockId)).toBe(true)
          expect(applied).toHaveLength(0)
        }
      },
      { label: 'agent-edit', source: 'ai-agent' },
    )

    expect(blockTexts(editor.getContext())).toEqual(['', 'Title', 'Body'])
    expect(applied).toHaveLength(1)
    expect(applied[0]?.policy).toEqual(
      expect.objectContaining({
        label: 'agent-edit',
        source: 'ai-agent',
      }),
    )
    expect(
      commands.filter((event) => event.command === 'blocks/insert'),
    ).toHaveLength(2)

    editor.history.commands.undo()
    expect(snapshot(editor.getContext())).toEqual(before)
  })

  test('restores the snapshot when fn throws', async () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    const before = snapshot(editor.getContext())

    await expect(
      editor.commands.batch(
        () => {
          if (!editor.blocks.commands.insert({ spec: { type: 'quote' } })) {
            throw new Error('Expected an inserted quote')
          }
          throw new Error('agent failed')
        },
        { source: 'ai-agent' },
      ),
    ).rejects.toThrow('agent failed')

    expect(snapshot(editor.getContext())).toEqual(before)
    expect(editor.history.tools.canUndo()).toBe(false)
  })

  test('notifies context once by default and after each command when notifyBehavior is each', async () => {
    const endEditor = makeTypingEditor()
    endEditor.selection.commands.focus()
    let endPaints = 0
    endEditor.subscribe(() => {
      endPaints += 1
    })

    await endEditor.commands.batch(() => {
      if (!endEditor.blocks.commands.insert({ spec: { type: 'quote' } })) {
        throw new Error('Expected an inserted quote')
      }
      if (!endEditor.blocks.commands.insert({ spec: { type: 'divider' } })) {
        throw new Error('Expected an inserted divider')
      }
      expect(endPaints).toBe(0)
    }, {})

    expect(endPaints).toBe(1)

    const eachEditor = makeTypingEditor()
    eachEditor.selection.commands.focus()
    let eachPaints = 0
    eachEditor.subscribe(() => {
      eachPaints += 1
    })

    await eachEditor.commands.batch(
      () => {
        if (!eachEditor.blocks.commands.insert({ spec: { type: 'quote' } })) {
          throw new Error('Expected an inserted quote')
        }
        expect(eachPaints).toBe(1)
        if (!eachEditor.blocks.commands.insert({ spec: { type: 'divider' } })) {
          throw new Error('Expected an inserted divider')
        }
        expect(eachPaints).toBe(2)
      },
      { notifyBehavior: 'each' },
    )

    expect(eachPaints).toBe(2)
  })

  test('nested batch shares the same undo', async () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    const before = snapshot(editor.getContext())

    await editor.commands.batch(
      async () => {
        await editor.commands.batch(() => {
          if (!editor.blocks.commands.insert({ spec: { type: 'quote' } })) {
            throw new Error('Expected an inserted quote')
          }
          if (!editor.blocks.commands.insert({ spec: { type: 'divider' } })) {
            throw new Error('Expected an inserted divider')
          }
        }, {})
      },
      { source: 'ai-agent' },
    )

    editor.history.commands.undo()
    expect(snapshot(editor.getContext())).toEqual(before)
    expect(editor.history.tools.canRedo()).toBe(true)
  })

  test('rejects a second run while the first is awaiting', async () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()

    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })

    const first = editor.commands.batch(
      async () => {
        await gate
      },
      { source: 'ai-agent' },
    )

    try {
      void editor.commands.batch(() => {
        /* overlap */
      }, {})
      throw new Error('Expected overlapping batch to throw')
    } catch (error) {
      expect(error).toBeInstanceOf(DactyloError)
      expect((error as DactyloError).code).toBe('TRANSACTION_BATCH_NOT_ALLOWED')
    }

    release()
    await first
  })

  test('cannot undo while a batch run is open', async () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    const before = snapshot(editor.getContext())
    const restoreErrorLog = silenceDactyloErrorLog()

    try {
      await expect(
        editor.commands.batch(() => {
          if (!editor.blocks.commands.insert({ spec: { type: 'quote' } })) {
            throw new Error('Expected an inserted quote')
          }
          expect(editor.history.tools.canUndo()).toBe(false)
          editor.history.commands.undo()
        }, {}),
      ).rejects.toThrow(DactyloError)
    } finally {
      restoreErrorLog()
    }

    expect(snapshot(editor.getContext())).toEqual(before)
  })

  test('syncs an open mention buffer on flush', async () => {
    const editor = makeMentionsEditor()
    editor.selection.commands.focus()
    typeMentionQuery(editor, 'john')

    await editor.commands.batch(() => {
      deleteBackward(editor)
      expect(blockTexts(editor.getContext())).toEqual(['@joh'])
      expect(editor.mentions.tools.getBufferedText()).toBe('john')
    }, {})

    expect(editor.mentions.tools.isBuffering()).toBe(true)
    expect(editor.mentions.tools.getBufferedText()).toBe('joh')
  })

  test('aborts an open mention buffer on flush when the opener is gone', async () => {
    const editor = makeMentionsEditor()
    editor.selection.commands.focus()
    typeMentionQuery(editor, 'john')

    await editor.commands.batch(() => {
      deleteBackward(editor)
      deleteBackward(editor)
      deleteBackward(editor)
      deleteBackward(editor)
      deleteBackward(editor)
      expect(editor.mentions.tools.isBuffering()).toBe(true)
    }, {})

    expect(blockTexts(editor.getContext())).toEqual([''])
    expect(editor.mentions.tools.isBuffering()).toBe(false)
    expect(editor.mentions.tools.getBufferedText()).toBeNull()
  })
})

const EXPORT_CREATED_AT = '2026-11-23T00:00:00.000Z'

function exportNodeBase() {
  return {
    createdAt: EXPORT_CREATED_AT,
    metadata: { bag: 'node' },
    updatedAt: null,
  }
}

function exportBlockBase() {
  return {
    createdAt: EXPORT_CREATED_AT,
    metadata: { bag: 'block' },
    updatedAt: null,
  }
}

function exportMarks() {
  return {
    bold: false,
    code: false,
    italic: false,
    strikethrough: false,
    subscript: false,
    superscript: false,
    underline: false,
  }
}

function exportTextNode(text = 'Hello') {
  return {
    ...exportNodeBase(),
    marks: exportMarks(),
    text,
    type: 'text' as const,
  }
}

describe('Dactylo export', () => {
  test('toJSON snapshots the empty editor as a paragraph with an empty text node', () => {
    const editor = makeEditor()
    const json = editor.export.toJSON()
    const [block] = json.blocks

    expect(json.blocks).toHaveLength(1)
    if (block === undefined || block.type !== 'paragraph') {
      throw new Error('Expected a paragraph block')
    }

    expect(block).not.toHaveProperty('id')
    expect(block).not.toHaveProperty('parentId')
    expect(block).not.toHaveProperty('posKey')
    expect(block).not.toHaveProperty('__type')
    expect(block.content).toHaveLength(1)
    const [node] = block.content
    if (node === undefined || node.type !== 'text') {
      throw new Error('Expected a text node')
    }

    expect(node).not.toHaveProperty('id')
    expect(node.text).toBe('')
    expect(node.marks).toEqual(exportMarks())
    expect(node.updatedAt).toBeNull()
  })

  test('toJSON maps initialContent, drops identity, and keeps mention entity.id', () => {
    const editor = makeEditor({
      initialContent: {
        blocks: [
          {
            ...exportBlockBase(),
            content: [exportTextNode('Title')],
            level: 2,
            type: 'heading',
          },
          {
            ...exportBlockBase(),
            content: [
              exportTextNode('Hello'),
              {
                ...exportNodeBase(),
                entity: { data: { email: 'jane@example.com' }, id: 'user_1' },
                type: 'mention',
              },
            ],
            type: 'paragraph',
          },
          {
            ...exportBlockBase(),
            type: 'divider',
          },
        ],
      },
    })
    const json = editor.export.toJSON()

    expect(json.blocks.map((block) => block.type)).toEqual([
      'heading',
      'paragraph',
      'divider',
    ])

    const [heading, paragraph, divider] = json.blocks
    if (
      heading === undefined ||
      paragraph === undefined ||
      divider === undefined
    ) {
      throw new Error('Expected heading, paragraph, and divider')
    }

    expect(heading).not.toHaveProperty('id')
    expect(heading).not.toHaveProperty('parentId')
    expect(heading).not.toHaveProperty('posKey')
    expect(paragraph).not.toHaveProperty('id')
    expect(divider).not.toHaveProperty('content')

    if (heading.type !== 'heading' || paragraph.type !== 'paragraph') {
      throw new Error('Expected heading and paragraph types')
    }

    expect(heading.level).toBe(2)
    expect(heading.createdAt).toBe(EXPORT_CREATED_AT)
    expect(paragraph.content.map((node) => node.type)).toEqual([
      'text',
      'mention',
    ])
    const [, mention] = paragraph.content
    if (mention === undefined || mention.type !== 'mention') {
      throw new Error('Expected a mention node')
    }

    expect(mention).not.toHaveProperty('id')
    expect(mention.entity).toEqual({
      data: { email: 'jane@example.com' },
      id: 'user_1',
    })
  })

  test('toJSON is always executable while read-only', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    editor.setEditable(false)

    const json = editor.export.toJSON()
    const [block] = json.blocks
    if (block === undefined || block.type !== 'paragraph') {
      throw new Error('Expected a paragraph block')
    }
    if (block.content[0] === undefined || block.content[0].type !== 'text') {
      throw new Error('Expected a text node')
    }

    expect(block.content[0].text).toBe('Hello')
  })

  test('toJSON emits export/to-json tool events', () => {
    const editor = makeEditor()
    const tools: DactyloToolEvent[] = []
    editor.events.tools.subscribe((event) => {
      tools.push(event)
    })

    const json = editor.export.toJSON()

    expect(tools).toEqual([
      expect.objectContaining({
        result: json,
        status: 'success',
        tool: 'export/to-json',
      }),
    ])
  })

  test('toJSON reuses the same object until the document changes', () => {
    const editor = makeTypingEditor()
    const first = editor.export.toJSON()
    const second = editor.export.toJSON()

    expect(second).toBe(first)

    editor.selection.commands.focus()
    expect(editor.export.toJSON()).toBe(first)

    typeText(editor, 'Hi')
    const afterType = editor.export.toJSON()
    expect(afterType).not.toBe(first)
    expect(afterType.blocks[0]).not.toBe(first.blocks[0])
  })

  test('toJSON reuses unchanged block JSON after a sibling edit', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    const inserted = editor.blocks.commands.insert({
      pos: { type: 'end' },
      spec: { type: 'paragraph' },
    })
    if (!inserted) {
      throw new Error('Expected an inserted paragraph')
    }

    const before = editor.export.toJSON()
    typeText(editor, 'x')
    const afterJson = editor.export.toJSON()

    expect(afterJson.blocks[0]).toBe(before.blocks[0])
    expect(afterJson.blocks[1]).not.toBe(before.blocks[1])
  })

  test('toMarkdown snapshots the empty editor as an empty string', () => {
    const editor = makeEditor()
    expect(editor.export.toMarkdown()).toBe('')
  })

  test('toMarkdown maps blocks and inlines to CommonMark', () => {
    const editor = makeEditor({
      initialContent: {
        blocks: [
          {
            ...exportBlockBase(),
            content: [exportTextNode('Title')],
            level: 2,
            type: 'heading',
          },
          {
            ...exportBlockBase(),
            content: [
              exportTextNode('Hello'),
              {
                ...exportNodeBase(),
                entity: { data: { email: 'jane@example.com' }, id: 'user_1' },
                type: 'mention',
              },
            ],
            type: 'paragraph',
          },
          {
            ...exportBlockBase(),
            type: 'divider',
          },
        ],
      },
    })

    expect(editor.export.toMarkdown()).toBe('## Title\n\nHello@user\\_1\n\n---')
    expect(
      editor.export.toMarkdown({
        resolveMentionsText: () => ({ user_1: 'Jane' }),
      }),
    ).toBe('## Title\n\nHelloJane\n\n---')
  })

  test('toMarkdown round-trips initial markdown content', () => {
    const editor = makeEditor({
      initialContent: [
        '# Title',
        '',
        'Hello __bold__ and _italic_',
        '',
        '> quoted',
        '',
        '- item',
        '',
        '1. one',
        '9. two',
        '',
        '- [ ] todo',
        '',
        '---',
      ].join('\n'),
    })

    expect(editor.getDocumentStatus()).toBe('ready')
    expect(editor.export.toMarkdown()).toBe(
      [
        '# Title',
        '',
        'Hello **bold** and *italic*',
        '',
        '> quoted',
        '',
        '- item',
        '',
        '1. one',
        '2. two',
        '',
        '- [ ] todo',
        '',
        '---',
      ].join('\n'),
    )
  })

  test('toMarkdown round-trips initial roman numbered lists', () => {
    const editor = makeEditor({ initialContent: 'i. one\nix. two' })
    const { state } = editor.getContext()

    expect(editor.getDocumentStatus()).toBe('ready')
    expect(
      state.blockOrderById.map((id) => {
        const block = state.blocks.get(id)
        return block && isNumberedListItemBlock(block)
          ? [block.variant, block.markerNumbering]
          : null
      }),
    ).toEqual([
      ['roman', 'i.'],
      ['roman', 'ii.'],
    ])
    expect(editor.export.toMarkdown()).toBe('i. one\nii. two')
  })

  test('toMarkdown is always executable while read-only', () => {
    const editor = makeTypingEditor()
    editor.selection.commands.focus()
    typeText(editor, 'Hello')
    editor.setEditable(false)

    expect(editor.export.toMarkdown()).toBe('Hello')
  })

  test('toMarkdown emits export/to-markdown tool events', () => {
    const editor = makeEditor()
    const tools: DactyloToolEvent[] = []
    editor.events.tools.subscribe((event) => {
      tools.push(event)
    })

    const markdown = editor.export.toMarkdown()

    expect(tools).toEqual([
      expect.objectContaining({
        result: markdown,
        status: 'success',
        tool: 'export/to-markdown',
      }),
    ])
  })

  test('toMarkdown reuses the same string until the document changes', () => {
    const editor = makeTypingEditor()
    const first = editor.export.toMarkdown()
    const second = editor.export.toMarkdown()

    expect(second).toBe(first)

    editor.selection.commands.focus()
    expect(editor.export.toMarkdown()).toBe(first)

    typeText(editor, 'Hi')
    const afterType = editor.export.toMarkdown()
    expect(afterType).not.toBe(first)
    expect(afterType).toBe('Hi')
  })

  test('toMarkdown uses the configured mention character for unresolved mentions', () => {
    const editor = makeEditor({
      mentions: { character: '#' },
      initialContent: {
        blocks: [
          {
            ...exportBlockBase(),
            content: [
              exportTextNode('Hello '),
              {
                ...exportNodeBase(),
                entity: { data: { email: 'jane@example.com' }, id: 'user_1' },
                type: 'mention',
              },
            ],
            type: 'paragraph',
          },
        ],
      },
    })

    expect(editor.export.toMarkdown()).toBe('Hello \\#user\\_1')
  })

  test('toMarkdown named export does not poison the unresolved-mention cache', () => {
    const editor = makeEditor({
      initialContent: {
        blocks: [
          {
            ...exportBlockBase(),
            content: [
              exportTextNode('Hello '),
              {
                ...exportNodeBase(),
                entity: { data: { email: 'jane@example.com' }, id: 'user_1' },
                type: 'mention',
              },
            ],
            type: 'paragraph',
          },
        ],
      },
    })

    const unresolved = editor.export.toMarkdown()
    const named = editor.export.toMarkdown({
      resolveMentionsText: () => ({ user_1: 'Jane' }),
    })

    expect(unresolved).toBe('Hello @user\\_1')
    expect(named).toBe('Hello Jane')
    expect(editor.export.toMarkdown()).toBe(unresolved)
    expect(
      editor.export.toMarkdown({
        resolveMentionsText: () => ({ user_1: 'Janet' }),
      }),
    ).toBe('Hello Janet')
  })
})
