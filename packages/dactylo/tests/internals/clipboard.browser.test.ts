// @vitest-environment happy-dom
import { describe, expect, test, vi } from 'vitest'

import { getBlock } from '../../src/internals/document'
import type { DocumentSliceJson } from '../../src/internals/document-slice'
import type { EditorContext } from '../../src/internals/editor-context'
import { isLinkNode } from '../../src/internals/inline-nodes'
import type {
  MentionDidCreatedEvent,
  TransactionPipeline,
} from '../../src/internals/transaction'
import { readTransferredData } from '../../src/internals/transferred-data'
import {
  assertUndoRedo,
  blockTexts,
  endOfBlock,
  firstInlineBlock,
  focus,
  makePipeline,
  nthInlineBlock,
  requireCursor,
  selectRange,
  setCursor,
  snapshot,
  startOfBlock,
  typeLines,
  typeText,
} from '../utils/pipeline'

const DACTYLO_MIME_TYPE = 'application/x-dactylo-data'

/** In-memory {@link DataTransfer} stub. */
function createDataTransfer(
  entries: Record<string, string> = {},
): DataTransfer {
  const data = new Map(Object.entries(entries))

  return {
    getData: (type: string) => data.get(type) ?? '',
    setData: (type: string, value: string) => {
      data.set(type, value)
    },
    get types() {
      return [...data.keys()]
    },
  } as unknown as DataTransfer
}

/** Sends a clipboard event stub. Returns whether it was handled and prevented. */
function sendClipboard(
  pipeline: TransactionPipeline,
  type: 'copy' | 'cut' | 'paste',
  clipboardData: DataTransfer = createDataTransfer(),
): { handled: boolean; prevented: boolean; clipboardData: DataTransfer } {
  const preventDefault = vi.fn()
  const handled = pipeline.digestClipboardEvent({
    clipboardData,
    defaultPrevented: false,
    preventDefault,
    stopPropagation: vi.fn(),
    type,
  } as unknown as ClipboardEvent)

  return {
    clipboardData,
    handled,
    prevented: preventDefault.mock.calls.length > 0,
  }
}

/** Copies the current selection and returns the written clipboard data. */
function copy(pipeline: TransactionPipeline): DataTransfer {
  const { handled, clipboardData } = sendClipboard(pipeline, 'copy')
  if (!handled) {
    throw new Error('copy was not handled')
  }
  return clipboardData
}

/** Reads the {@link DocumentSliceJson} written to clipboard data. */
function readSliceJson(clipboardData: DataTransfer): DocumentSliceJson {
  return JSON.parse(clipboardData.getData(DACTYLO_MIME_TYPE))
}

/** Presses `Mod+Shift+V` (or another chord) on the pipeline. */
function pressChord(
  pipeline: TransactionPipeline,
  code: string,
  shift: boolean,
): { handled: boolean; prevented: boolean } {
  const preventDefault = vi.fn()
  const handled = pipeline.digestKeydownEvent({
    altKey: false,
    code,
    ctrlKey: false,
    defaultPrevented: false,
    key: code,
    metaKey: true,
    preventDefault,
    shiftKey: shift,
    stopPropagation: vi.fn(),
  } as unknown as KeyboardEvent)

  return { handled, prevented: preventDefault.mock.calls.length > 0 }
}

/** Block types in document order. */
function blockTypes(context: EditorContext): string[] {
  return context.state.blockOrderById.map(
    (id) => getBlock(context.state, id).__type,
  )
}

/** Pipeline with `Hello` / `World` paragraphs and markdown off. */
function makeHelloWorldPipeline(): TransactionPipeline {
  const pipeline = makePipeline({ markdown: false })
  typeLines(pipeline, ['Hello', 'World'])
  return pipeline
}

/** Selects `[from, to)` in the inline block at `index`. */
function selectInBlock(
  pipeline: TransactionPipeline,
  index: number,
  from: number,
  to: number,
): void {
  const start = startOfBlock(nthInlineBlock(pipeline.context, index))
  selectRange(pipeline, { ...start, offset: from }, { ...start, offset: to })
}

/** Puts the caret at `offset` in the inline block at `index`. */
function caretInBlock(
  pipeline: TransactionPipeline,
  index: number,
  offset: number,
): void {
  setCursor(pipeline, {
    ...startOfBlock(nthInlineBlock(pipeline.context, index)),
    offset,
  })
}

describe('readTransferredData', () => {
  const slice: DocumentSliceJson = {
    blocks: [{ content: [{ text: 'Rich', type: 'text' }], type: 'paragraph' }],
    openEnd: true,
    openStart: true,
  }

  test('reads the first accepted type in priority order', () => {
    const dataTransfer = createDataTransfer({
      [DACTYLO_MIME_TYPE]: JSON.stringify(slice),
      'text/plain': 'Plain',
    })

    expect(
      readTransferredData(dataTransfer, [DACTYLO_MIME_TYPE, 'text/plain']),
    ).toEqual({ __type: 'dactylo', data: slice })
    expect(readTransferredData(dataTransfer, ['text/plain'])).toEqual({
      __type: 'text/plain',
      text: 'Plain',
    })
  })

  test('reads Dactylo data embedded in text/html', () => {
    const dataTransfer = createDataTransfer({
      'text/html': `<meta charset="utf-8"><div data-dactylo="${JSON.stringify(slice).replaceAll('"', '&quot;')}"><p>Rich</p></div>`,
    })

    expect(readTransferredData(dataTransfer, [DACTYLO_MIME_TYPE])).toEqual({
      __type: 'dactylo',
      data: slice,
    })
  })

  test('does not parse text/html without embedded Dactylo data', () => {
    const parseFromString = vi.spyOn(DOMParser.prototype, 'parseFromString')
    const dataTransfer = createDataTransfer({ 'text/html': '<p>Rich</p>' })

    expect(readTransferredData(dataTransfer, [DACTYLO_MIME_TYPE])).toBeNull()
    expect(parseFromString).not.toHaveBeenCalled()

    parseFromString.mockRestore()
  })

  test('ignores malformed Dactylo data and falls back to the next type', () => {
    const dataTransfer = createDataTransfer({
      [DACTYLO_MIME_TYPE]: '{ not json',
      'text/plain': 'Plain',
    })

    expect(
      readTransferredData(dataTransfer, [DACTYLO_MIME_TYPE, 'text/plain']),
    ).toEqual({ __type: 'text/plain', text: 'Plain' })
  })
})

describe('TransactionPipeline clipboard copy and cut', () => {
  test('copies a partial range as Dactylo data, HTML and plain text', () => {
    const pipeline = makeHelloWorldPipeline()
    selectInBlock(pipeline, 0, 1, 4)
    const before = snapshot(pipeline.context)

    const { handled, prevented, clipboardData } = sendClipboard(
      pipeline,
      'copy',
    )

    expect(handled).toBe(true)
    expect(prevented).toBe(true)
    expect(clipboardData.getData('text/plain')).toBe('ell')
    expect(clipboardData.getData('text/html')).toContain('<p>ell</p>')
    expect(clipboardData.getData('text/html')).toContain('data-dactylo=')
    expect(readSliceJson(clipboardData)).toMatchObject({
      blocks: [{ content: [{ text: 'ell', type: 'text' }], type: 'paragraph' }],
      openEnd: true,
      openStart: true,
    })
    expect(snapshot(pipeline.context)).toEqual(before)
  })

  test('resolves copied mentions text, unresolved ones fall back to the entity id', () => {
    const resolveMentionsText = vi.fn(() => ({ 'user-1': 'Jane' }))
    const pipeline = makePipeline({
      initialContent: {
        blocks: [
          {
            content: [
              { text: 'Hi ', type: 'text' },
              { entity: { data: {}, id: 'user-1' }, type: 'mention' },
              { text: ' and ', type: 'text' },
              { entity: { data: {}, id: 'user-2' }, type: 'mention' },
              { text: ' !', type: 'text' },
            ],
            type: 'paragraph',
          },
        ],
      },
      resolveMentionsText,
    })
    selectRange(
      pipeline,
      startOfBlock(nthInlineBlock(pipeline.context, 0)),
      endOfBlock(nthInlineBlock(pipeline.context, 0)),
    )

    const clipboardData = copy(pipeline)

    expect(resolveMentionsText).toHaveBeenCalledExactlyOnceWith([
      'user-1',
      'user-2',
    ])
    expect(clipboardData.getData('text/plain')).toBe('Hi Jane and @user-2 !')
    expect(clipboardData.getData('text/html')).toContain(
      '<span data-mention="user-1">Jane</span>',
    )
    expect(clipboardData.getData(DACTYLO_MIME_TYPE)).toContain(
      '"entity":{"id":"user-1","data":{}}',
    )
  })

  test('closes the ends of fully covered blocks', () => {
    const pipeline = makeHelloWorldPipeline()
    selectRange(
      pipeline,
      startOfBlock(nthInlineBlock(pipeline.context, 0)),
      endOfBlock(nthInlineBlock(pipeline.context, 1)),
    )

    const json = readSliceJson(copy(pipeline))

    expect(json.blocks).toHaveLength(2)
    expect(json.openStart).toBe(false)
    expect(json.openEnd).toBe(false)
  })

  test('copies a cross-block range with open ends', () => {
    const pipeline = makeHelloWorldPipeline()
    selectRange(
      pipeline,
      { ...startOfBlock(nthInlineBlock(pipeline.context, 0)), offset: 3 },
      { ...startOfBlock(nthInlineBlock(pipeline.context, 1)), offset: 2 },
    )

    const clipboardData = copy(pipeline)

    expect(clipboardData.getData('text/plain')).toBe('lo\nWo')
    expect(readSliceJson(clipboardData)).toMatchObject({
      openEnd: true,
      openStart: true,
    })
  })

  test('strips inline discussions from the copied content', () => {
    const pipeline = makePipeline({
      initialContent: {
        blocks: [
          {
            content: [
              {
                discussions: [{ id: 'thread-1' }],
                text: 'Hello',
                type: 'text',
              },
            ],
            type: 'paragraph',
          },
        ],
      },
    })
    selectInBlock(pipeline, 0, 0, 5)

    expect(readSliceJson(copy(pipeline)).blocks[0]).toMatchObject({
      content: [{ discussions: [], text: 'Hello' }],
    })
  })

  test('copy with a cursor selection is a no-op', () => {
    const pipeline = makeHelloWorldPipeline()

    const { handled, prevented, clipboardData } = sendClipboard(
      pipeline,
      'copy',
    )

    expect(handled).toBe(false)
    expect(prevented).toBe(true)
    expect(clipboardData.types).toEqual([])
  })

  test('cuts the range as one history entry', () => {
    const pipeline = makeHelloWorldPipeline()
    selectInBlock(pipeline, 0, 1, 4)
    const before = snapshot(pipeline.context)

    const { handled, clipboardData } = sendClipboard(pipeline, 'cut')

    expect(handled).toBe(true)
    expect(clipboardData.getData('text/plain')).toBe('ell')
    expect(blockTexts(pipeline.context)).toEqual(['Ho', 'World'])
    assertUndoRedo(pipeline, before)
  })

  test('Mod+C keydown is left to the native copy event', () => {
    const pipeline = makeHelloWorldPipeline()
    selectInBlock(pipeline, 0, 1, 4)

    expect(pressChord(pipeline, 'KeyC', false)).toEqual({
      handled: false,
      prevented: false,
    })
  })
})

describe('TransactionPipeline clipboard paste', () => {
  test('pastes a single open block inline at the caret', () => {
    const pipeline = makeHelloWorldPipeline()
    selectInBlock(pipeline, 0, 1, 4)
    const clipboardData = copy(pipeline)
    caretInBlock(pipeline, 1, 2)
    const before = snapshot(pipeline.context)

    const { handled, prevented } = sendClipboard(
      pipeline,
      'paste',
      clipboardData,
    )

    expect(handled).toBe(true)
    expect(prevented).toBe(true)
    expect(blockTexts(pipeline.context)).toEqual(['Hello', 'Woellrld'])
    expect(requireCursor(pipeline.context).offset).toBe(5)
    assertUndoRedo(pipeline, before)
  })

  test('merges open ends with the head and the tail of the caret block', () => {
    const pipeline = makePipeline({ markdown: false })
    typeLines(pipeline, ['Hello', 'World', 'Third'])
    selectRange(
      pipeline,
      { ...startOfBlock(nthInlineBlock(pipeline.context, 0)), offset: 3 },
      { ...startOfBlock(nthInlineBlock(pipeline.context, 1)), offset: 2 },
    )
    const clipboardData = copy(pipeline)
    caretInBlock(pipeline, 2, 2)
    const before = snapshot(pipeline.context)

    sendClipboard(pipeline, 'paste', clipboardData)

    expect(blockTexts(pipeline.context)).toEqual([
      'Hello',
      'World',
      'Thlo',
      'Woird',
    ])
    expect(requireCursor(pipeline.context)).toMatchObject({
      blockId: nthInlineBlock(pipeline.context, 3).id,
      offset: 2,
    })
    assertUndoRedo(pipeline, before)
  })

  test('a closed block replaces an empty caret block', () => {
    const pipeline = makePipeline({
      initialContent: {
        blocks: [
          {
            content: [{ text: 'Title', type: 'text' }],
            level: 2,
            type: 'heading',
          },
          { content: [], type: 'paragraph' },
        ],
      },
    })
    selectRange(
      pipeline,
      startOfBlock(firstInlineBlock(pipeline.context)),
      endOfBlock(firstInlineBlock(pipeline.context)),
    )
    const clipboardData = copy(pipeline)
    caretInBlock(pipeline, 1, 0)
    const before = snapshot(pipeline.context)

    sendClipboard(pipeline, 'paste', clipboardData)

    expect(blockTypes(pipeline.context)).toEqual(['heading', 'heading'])
    expect(blockTexts(pipeline.context)).toEqual(['Title', 'Title'])
    assertUndoRedo(pipeline, before)
  })

  test('a closed block splits the caret block', () => {
    const pipeline = makePipeline({
      initialContent: {
        blocks: [
          {
            content: [{ text: 'Title', type: 'text' }],
            level: 2,
            type: 'heading',
          },
          { content: [{ text: 'abcd', type: 'text' }], type: 'paragraph' },
        ],
      },
    })
    selectRange(
      pipeline,
      startOfBlock(firstInlineBlock(pipeline.context)),
      endOfBlock(firstInlineBlock(pipeline.context)),
    )
    const clipboardData = copy(pipeline)
    caretInBlock(pipeline, 1, 2)
    const before = snapshot(pipeline.context)

    sendClipboard(pipeline, 'paste', clipboardData)

    expect(blockTypes(pipeline.context)).toEqual([
      'heading',
      'paragraph',
      'heading',
      'paragraph',
    ])
    expect(blockTexts(pipeline.context)).toEqual(['Title', 'ab', 'Title', 'cd'])
    expect(requireCursor(pipeline.context)).toMatchObject({
      blockId: nthInlineBlock(pipeline.context, 2).id,
      offset: 5,
    })
    assertUndoRedo(pipeline, before)
  })

  test('replaces a range selection', () => {
    const pipeline = makeHelloWorldPipeline()
    selectInBlock(pipeline, 0, 1, 4)
    const clipboardData = copy(pipeline)
    selectInBlock(pipeline, 1, 1, 4)
    const before = snapshot(pipeline.context)

    sendClipboard(pipeline, 'paste', clipboardData)

    expect(blockTexts(pipeline.context)).toEqual(['Hello', 'Welld'])
    assertUndoRedo(pipeline, before)
  })

  test('re-indexes numbered list items after the paste', () => {
    const pipeline = makePipeline({
      initialContent: {
        blocks: [
          {
            content: [{ text: 'One', type: 'text' }],
            markerNumbering: '1.',
            type: 'numbered_list_item',
            variant: 'default',
          },
          {
            content: [{ text: 'Two', type: 'text' }],
            markerNumbering: '2.',
            type: 'numbered_list_item',
            variant: 'default',
          },
        ],
      },
    })
    selectRange(
      pipeline,
      startOfBlock(nthInlineBlock(pipeline.context, 0)),
      endOfBlock(nthInlineBlock(pipeline.context, 1)),
    )
    const clipboardData = copy(pipeline)
    setCursor(pipeline, endOfBlock(nthInlineBlock(pipeline.context, 1)))

    sendClipboard(pipeline, 'paste', clipboardData)

    expect(blockTexts(pipeline.context)).toEqual(['One', 'Two', 'One', 'Two'])
    expect(
      pipeline.context.state.blockOrderById.map((id) => {
        const block = getBlock(pipeline.context.state, id)
        return 'markerNumbering' in block ? block.markerNumbering : null
      }),
    ).toEqual(['1.', '2.', '3.', '4.'])
  })

  test('notifies pasted mentions', () => {
    const pipeline = makePipeline({
      initialContent: {
        blocks: [
          {
            content: [
              { text: 'Hi ', type: 'text' },
              { entity: { data: {}, id: 'user-1' }, type: 'mention' },
              { text: ' !', type: 'text' },
            ],
            type: 'paragraph',
          },
          { content: [], type: 'paragraph' },
        ],
      },
    })
    selectRange(
      pipeline,
      startOfBlock(nthInlineBlock(pipeline.context, 0)),
      endOfBlock(nthInlineBlock(pipeline.context, 0)),
    )
    const clipboardData = copy(pipeline)
    caretInBlock(pipeline, 1, 0)
    const events: MentionDidCreatedEvent[] = []
    pipeline.events.mentionDidCreated.subscribe((event) => {
      events.push(event)
    })

    sendClipboard(pipeline, 'paste', clipboardData)

    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      entity: { id: 'user-1' },
      from: 'paste',
      source: 'user',
    })
  })

  test('insertFromPaste fallback pastes Dactylo data too', () => {
    const pipeline = makeHelloWorldPipeline()
    selectInBlock(pipeline, 0, 1, 4)
    const clipboardData = copy(pipeline)
    caretInBlock(pipeline, 1, 2)

    const handled = pipeline.digestInputEvent({
      dataTransfer: clipboardData,
      inputType: 'insertFromPaste',
      isComposing: false,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    } as unknown as InputEvent)

    expect(handled).toBe(true)
    expect(blockTexts(pipeline.context)).toEqual(['Hello', 'Woellrld'])
  })
})

/** Pipeline with a copied heading block and the caret in `ab|cd`. */
function makeCopiedHeadingPipeline(): {
  pipeline: TransactionPipeline
  clipboardData: DataTransfer
} {
  const pipeline = makePipeline({
    initialContent: {
      blocks: [
        {
          content: [{ text: 'Title', type: 'text' }],
          level: 2,
          type: 'heading',
        },
        { content: [{ text: 'abcd', type: 'text' }], type: 'paragraph' },
      ],
    },
  })
  selectRange(
    pipeline,
    startOfBlock(firstInlineBlock(pipeline.context)),
    endOfBlock(firstInlineBlock(pipeline.context)),
  )
  const clipboardData = copy(pipeline)
  caretInBlock(pipeline, 1, 2)

  return { clipboardData, pipeline }
}

describe('TransactionPipeline clipboard paste as plain text', () => {
  test('Mod+Shift+V pastes plain text instead of Dactylo data', () => {
    const { pipeline, clipboardData } = makeCopiedHeadingPipeline()

    expect(pressChord(pipeline, 'KeyV', true)).toEqual({
      handled: false,
      prevented: false,
    })
    sendClipboard(pipeline, 'paste', clipboardData)

    expect(blockTypes(pipeline.context)).toEqual(['heading', 'paragraph'])
    expect(blockTexts(pipeline.context)).toEqual(['Title', 'abTitlecd'])
  })

  test('the plain text intent only applies to the next paste', () => {
    const { pipeline, clipboardData } = makeCopiedHeadingPipeline()

    pressChord(pipeline, 'KeyV', true)
    pressChord(pipeline, 'KeyB', false)
    sendClipboard(pipeline, 'paste', clipboardData)

    expect(blockTypes(pipeline.context)).toEqual([
      'heading',
      'paragraph',
      'heading',
      'paragraph',
    ])
  })

  test('pastes plain text on one line into an active inline buffer', () => {
    const pipeline = makePipeline({
      autolink: true,
      markdown: false,
      mentions: true,
    })
    focus(pipeline)
    typeText(pipeline, '@')

    sendClipboard(
      pipeline,
      'paste',
      createDataTransfer({ 'text/plain': 'jo\nhttps://liveblocks.io' }),
    )

    expect(pipeline.mentionInlineBuffer.isBuffering).toBe(true)
    expect(pipeline.mentionInlineBuffer.get()[1]).toBe(
      'jo https://liveblocks.io',
    )
    expect(firstInlineBlock(pipeline.context).content.some(isLinkNode)).toBe(
      false,
    )
  })
})

/** Pastes `text/plain` through the clipboard event. */
function pasteText(pipeline: TransactionPipeline, text: string): void {
  sendClipboard(pipeline, 'paste', createDataTransfer({ 'text/plain': text }))
}

describe('TransactionPipeline clipboard paste of multi-line text and markdown', () => {
  test('pastes each line as a paragraph merged at the caret', () => {
    const pipeline = makeHelloWorldPipeline()
    caretInBlock(pipeline, 0, 2)
    const before = snapshot(pipeline.context)

    pasteText(pipeline, 'one\r\n\r\ntwo\nthree\n')

    expect(blockTexts(pipeline.context)).toEqual([
      'Heone',
      'two',
      'threello',
      'World',
    ])
    expect(requireCursor(pipeline.context)).toMatchObject({
      blockId: nthInlineBlock(pipeline.context, 2).id,
      offset: 5,
    })
    assertUndoRedo(pipeline, before)
  })

  test('replaces a cross-block range', () => {
    const pipeline = makeHelloWorldPipeline()
    selectRange(
      pipeline,
      { ...startOfBlock(nthInlineBlock(pipeline.context, 0)), offset: 1 },
      { ...startOfBlock(nthInlineBlock(pipeline.context, 1)), offset: 4 },
    )
    const before = snapshot(pipeline.context)

    pasteText(pipeline, 'one\ntwo')

    expect(blockTexts(pipeline.context)).toEqual(['Hone', 'twod'])
    assertUndoRedo(pipeline, before)
  })

  test('interprets markdown blocks', () => {
    const pipeline = makePipeline()
    focus(pipeline)

    pasteText(
      pipeline,
      '# Title\n\nText\n- a\n- [x] b\n1. c\n2. d\n> e\n---\nend',
    )

    expect(blockTypes(pipeline.context)).toEqual([
      'heading',
      'paragraph',
      'bullet_list_item',
      'checkbox_list_item',
      'numbered_list_item',
      'numbered_list_item',
      'quote',
      'divider',
      'paragraph',
    ])
    expect(blockTexts(pipeline.context)).toEqual([
      'Title',
      'Text',
      'a',
      'b',
      'c',
      'd',
      'e',
      '',
      'end',
    ])
  })

  test('interprets inline markdown at the caret', () => {
    const pipeline = makeHelloWorldPipeline()
    const markdownPipeline = makePipeline({ initialContent: 'abcd' })
    caretInBlock(pipeline, 0, 2)
    caretInBlock(markdownPipeline, 0, 2)
    const before = snapshot(markdownPipeline.context)

    pasteText(pipeline, '**x**')
    pasteText(markdownPipeline, '**x**')

    expect(blockTexts(pipeline.context)).toEqual(['He**x**llo', 'World'])
    expect(firstInlineBlock(markdownPipeline.context).content).toMatchObject([
      { marks: { bold: false }, text: 'ab' },
      { marks: { bold: true }, text: 'x' },
      { marks: { bold: false }, text: 'cd' },
    ])
    assertUndoRedo(markdownPipeline, before)
  })

  test('keeps markdown hard line breaks in the same block', () => {
    const pipeline = makePipeline()
    focus(pipeline)

    pasteText(pipeline, '- a\\\n  b\n- c')

    expect(blockTypes(pipeline.context)).toEqual([
      'bullet_list_item',
      'bullet_list_item',
    ])
    expect(firstInlineBlock(pipeline.context).content).toMatchObject([
      { text: 'a' },
      { __type: 'line_break' },
      { text: 'b' },
    ])
  })

  test('keeps backslashes that escape nothing', () => {
    const pipeline = makePipeline()
    focus(pipeline)

    pasteText(pipeline, 'C:\\Users\\me\n**b** \\*c\\*')

    expect(blockTexts(pipeline.context)).toEqual(['C:\\Users\\me', 'b *c*'])
  })

  test('Mod+Shift+V keeps markdown as text', () => {
    const pipeline = makePipeline()
    focus(pipeline)

    pressChord(pipeline, 'KeyV', true)
    pasteText(pipeline, '# Title\n**b**')

    expect(blockTypes(pipeline.context)).toEqual(['paragraph', 'paragraph'])
    expect(blockTexts(pipeline.context)).toEqual(['# Title', '**b**'])
  })

  test.each([true, false])('autolink %s applies to every line', (autolink) => {
    const pipeline = makePipeline({ autolink })
    focus(pipeline)

    pasteText(
      pipeline,
      'see https://liveblocks.io now\n`https://liveblocks.io`',
    )

    expect(blockTexts(pipeline.context)).toEqual([
      'see https://liveblocks.io now',
      'https://liveblocks.io',
    ])
    expect(firstInlineBlock(pipeline.context).content.some(isLinkNode)).toBe(
      autolink,
    )
    expect(nthInlineBlock(pipeline.context, 1).content.some(isLinkNode)).toBe(
      false,
    )
  })
})
