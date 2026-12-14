import { describe, expect, test } from 'vitest'

import {
  isNumberedListItemBlock,
  isParagraphBlock,
} from '../../src/internals/blocks'
import type { ParagraphBlock } from '../../src/internals/blocks'
import { getBlock } from '../../src/internals/document'
import type { DocumentJsonInput } from '../../src/internals/document-json-input'
import {
  createTextNode,
  isMentionNode,
  isTextNode,
} from '../../src/internals/inline-nodes'
import type {
  DeleteBlockOp,
  InsertBlockOp,
  SetSelectionOp,
} from '../../src/internals/operations'
import type { OperationsBuilderInitialMetadata } from '../../src/internals/operations-builder'
import { resolvePatchContent } from '../../src/internals/operations-builder'
import { OperationsEngine } from '../../src/internals/operations-engine'
import {
  after,
  makeInitialPosition,
  makePosition,
} from '../../src/internals/position'
import { TransactionPipeline } from '../../src/internals/transaction'
import { makePipeline } from '../utils/pipeline'

const CREATED_AT = '2026-11-23T00:00:00.000Z'

function nodeBase() {
  return {
    createdAt: CREATED_AT,
    metadata: {},
    updatedAt: null,
  }
}

function blockBase() {
  return {
    createdAt: CREATED_AT,
    metadata: {},
    parentId: null,
    updatedAt: null,
  }
}

function marks() {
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

function textNode(text = 'Hello') {
  return {
    ...nodeBase(),
    marks: marks(),
    text,
    type: 'text' as const,
  }
}

function coveringDocument(): DocumentJsonInput {
  return {
    blocks: [
      {
        ...blockBase(),
        content: [textNode('Title')],
        level: 1,
        type: 'heading',
      },
      {
        ...blockBase(),
        content: [
          textNode('Hello'),
          {
            ...nodeBase(),
            marks: marks(),
            text: 'link',
            type: 'link',
            url: { href: 'https://example.com', title: 'Example' },
          },
          {
            ...nodeBase(),
            entity: { data: { email: 'jane@example.com' }, id: 'user_1' },
            type: 'mention',
          },
          {
            ...nodeBase(),
            type: 'line_break',
          },
          textNode('world'),
        ],
        type: 'paragraph',
      },
      {
        ...blockBase(),
        content: [textNode('quoted')],
        type: 'quote',
      },
      {
        ...blockBase(),
        content: [textNode('item')],
        type: 'bullet_list_item',
      },
      {
        ...blockBase(),
        content: [textNode('one')],
        markerNumbering: '1.',
        type: 'numbered_list_item',
        variant: 'default',
      },
      {
        ...blockBase(),
        checked: false,
        content: [textNode('todo')],
        type: 'checkbox_list_item',
      },
      {
        ...blockBase(),
        type: 'divider',
      },
    ],
  }
}

function coveringMarkdown(): string {
  return [
    '# Title',
    '',
    'Hello',
    '',
    '> quoted',
    '',
    '- item',
    '',
    '1. one',
    '',
    '- [ ] todo',
    '',
    '---',
  ].join('\n')
}

function emptyInitialMetadata(): OperationsBuilderInitialMetadata {
  return {
    bulletedList: {},
    checkboxList: {},
    divider: {},
    heading: {},
    lineBreak: {},
    link: {},
    mentions: {},
    numberedList: {},
    paragraph: { source: 'init-paragraph' },
    quote: {},
    text: { source: 'init-text' },
  }
}

function makeEngine(): OperationsEngine {
  return new OperationsEngine({
    autolink: { enabled: false },
    debug: false,
    initialMetadata: emptyInitialMetadata(),
    locales: 'en-US',
  })
}

function expectInsertBlockOps(
  ops: readonly { readonly __type: string }[],
): asserts ops is InsertBlockOp[] {
  for (const op of ops) {
    expect(op.__type).toBe('insert_block')
  }
}

describe('OperationsEngine.buildInitialEmptyDocumentOps', () => {
  test('inserts one empty paragraph at the initial position', () => {
    const { label, ops } = makeEngine().buildInitialEmptyDocumentOps()

    expect(label).toBe('initialize-empty-document')
    expectInsertBlockOps(ops)
    expect(ops).toHaveLength(1)

    const [op] = ops
    if (op === undefined) {
      throw new Error('op is undefined')
    }

    expect(op.afterBlockId).toBeNull()
    expect(isParagraphBlock(op.block)).toBe(true)
    if (!isParagraphBlock(op.block)) {
      return
    }

    expect(op.block.posKey).toBe(makeInitialPosition())
    expect(op.block.metadata).toEqual({ source: 'init-paragraph' })
    if (op.block.content[0] === undefined) {
      throw new Error('op.block.content[0] is undefined')
    }
    expect(isTextNode(op.block.content[0]) && op.block.content[0].text).toBe('')
    expect(op.block.content[0]?.metadata).toEqual({ source: 'init-text' })
  })
})

describe('OperationsEngine.buildClearDocumentOps', () => {
  test('returns null when the document is already empty', () => {
    const pipeline = makePipeline({ markdown: false })

    expect(makeEngine().buildClearDocumentOps(pipeline.context)).toBeNull()
  })

  test('inserts an empty paragraph after the last block, then deletes the originals', () => {
    const pipeline = makePipeline({
      initialContent: {
        blocks: [
          {
            ...blockBase(),
            content: [textNode('Hello')],
            type: 'paragraph',
          },
          {
            ...blockBase(),
            content: [textNode('World')],
            type: 'paragraph',
          },
        ],
      },
      markdown: false,
    })
    const { state, selection } = pipeline.context
    const originalOrder = [...state.blockOrderById]
    const lastBlockId = originalOrder.at(-1)
    if (!lastBlockId) {
      throw new Error('Expected a last block')
    }
    const lastBlock = getBlock(state, lastBlockId)

    const intent = makeEngine().buildClearDocumentOps(pipeline.context)
    expect(intent).not.toBeNull()
    if (intent === null) {
      throw new Error('intent is null')
    }

    const { label, ops } = intent
    expect(label).toBe('clear-document')
    expect(ops).toHaveLength(originalOrder.length + 2)

    const [insertOp, ...rest] = ops
    if (insertOp === undefined || insertOp.__type !== 'insert_block') {
      throw new Error('Expected insert_block first')
    }
    const insert: InsertBlockOp = insertOp

    expect(insert.afterBlockId).toBe(lastBlockId)
    expect(isParagraphBlock(insert.block)).toBe(true)
    expect(insert.block.posKey).toBe(after(lastBlock.posKey))
    expect(insert.block.metadata).toEqual({ source: 'init-paragraph' })
    const [text] = (insert.block as ParagraphBlock).content
    if (text === undefined || !isTextNode(text)) {
      throw new Error('Expected an empty text node')
    }
    expect(text.text).toBe('')
    expect(text.metadata).toEqual({ source: 'init-text' })

    const deleteOps = rest.slice(0, -1)
    const selectionOp = rest.at(-1)
    expect(deleteOps).toHaveLength(originalOrder.length)
    for (const [index, op] of deleteOps.entries()) {
      if (op === undefined || op.__type !== 'delete_block') {
        throw new Error('Expected delete_block')
      }
      const deleteOp: DeleteBlockOp = op
      expect(deleteOp.blockId).toBe(originalOrder[index])
      expect(deleteOp.afterBlockId).toBe(
        index > 0 ? (originalOrder[index - 1] ?? null) : null,
      )
      expect(deleteOp.snapshot.id).toBe(originalOrder[index])
    }

    if (selectionOp === undefined || selectionOp.__type !== 'set_selection') {
      throw new Error('Expected trailing set_selection')
    }
    const setSelection: SetSelectionOp = selectionOp
    expect(setSelection.prev).toBe(selection)
    expect(setSelection.next).toEqual({
      __type: 'cursor',
      anchor: {
        blockId: insert.block.id,
        nodeId: text.id,
        offset: 0,
      },
    })
  })
})

describe('OperationsEngine.buildInitialDocumentOpsFromJsonInput', () => {
  test('returns null when JSON has no blocks', () => {
    const engine = makeEngine()
    const fromJson = engine.buildInitialDocumentOpsFromJsonInput({ blocks: [] })

    expect(fromJson).toBeNull()
  })

  test('emits one insert_block per JSON block, chained in order', () => {
    const intent =
      makeEngine().buildInitialDocumentOpsFromJsonInput(coveringDocument())

    expect(intent).not.toBeNull()
    if (intent === null) {
      throw new Error('intent is null')
    }

    const { label, ops } = intent
    expect(label).toBe('initialize-document-from-json')
    expectInsertBlockOps(ops)
    expect(ops).toHaveLength(7)

    expect(ops.map((op) => op.block.__type)).toEqual([
      'heading',
      'paragraph',
      'quote',
      'bullet_list_item',
      'numbered_list_item',
      'checkbox_list_item',
      'divider',
    ])

    expect(ops[0]?.afterBlockId).toBeNull()
    expect(ops[0]?.block.posKey).toBe(makeInitialPosition())

    for (let i = 1; i < ops.length; i += 1) {
      const prev = ops[i - 1]
      const current = ops[i]
      expect(current?.afterBlockId).toBe(prev?.block.id)
      expect(current?.block.posKey).toBe(makePosition(prev?.block.posKey))
      expect(prev && current && prev.block.posKey < current.block.posKey).toBe(
        true,
      )
    }

    const numbered = ops[4]?.block
    expect(numbered?.__type).toBe('numbered_list_item')
    if (numbered?.__type === 'numbered_list_item') {
      expect(numbered.markerNumbering).toBe('1.')
      expect(numbered.variant).toBe('default')
    }

    const paragraph = ops[1]?.block
    expect(paragraph?.__type).toBe('paragraph')
    if (paragraph?.__type === 'paragraph') {
      expect(paragraph.content.map((node) => node.__type)).toEqual([
        'text',
        'link',
        'mention',
        'line_break',
        'text',
      ])
    }
  })

  test('fills omitted JSON metadata from engine initialMetadata', () => {
    const intent = makeEngine().buildInitialDocumentOpsFromJsonInput({
      blocks: [
        {
          content: [{ text: 'Hello', type: 'text' }],
          type: 'paragraph',
        },
      ],
    })

    expect(intent).not.toBeNull()
    if (intent === null) {
      throw new Error('intent is null')
    }

    const { ops } = intent
    expectInsertBlockOps(ops)
    const [op] = ops
    if (op === undefined) {
      throw new Error('op is undefined')
    }

    expect(isParagraphBlock(op.block)).toBe(true)
    if (!isParagraphBlock(op.block)) {
      return
    }

    expect(op.block.metadata).toEqual({ source: 'init-paragraph' })
    expect(op.block.parentId).toBeNull()
    if (op.block.content[0] === undefined) {
      throw new Error('op.block.content[0] is undefined')
    }
    expect(isTextNode(op.block.content[0])).toBe(true)
    if (!isTextNode(op.block.content[0])) {
      return
    }
    expect(op.block.content[0].metadata).toEqual({ source: 'init-text' })
  })
})

describe('OperationsEngine.buildInitialDocumentOpsFromMarkdownString', () => {
  test('returns null when markdown is empty', () => {
    const fromMarkdown =
      makeEngine().buildInitialDocumentOpsFromMarkdownString('')

    expect(fromMarkdown).toBeNull()
  })

  test('emits one insert_block per markdown block, chained in order', () => {
    const intent =
      makeEngine().buildInitialDocumentOpsFromMarkdownString(coveringMarkdown())

    expect(intent).not.toBeNull()
    if (intent === null) {
      throw new Error('intent is null')
    }

    const { label, ops } = intent
    expect(label).toBe('initialize-document-from-markdown')
    expectInsertBlockOps(ops)
    expect(ops).toHaveLength(7)

    expect(ops.map((op) => op.block.__type)).toEqual([
      'heading',
      'paragraph',
      'quote',
      'bullet_list_item',
      'numbered_list_item',
      'checkbox_list_item',
      'divider',
    ])

    expect(ops[0]?.afterBlockId).toBeNull()
    expect(ops[0]?.block.posKey).toBe(makeInitialPosition())

    for (let i = 1; i < ops.length; i += 1) {
      const prev = ops[i - 1]
      const current = ops[i]
      expect(current?.afterBlockId).toBe(prev?.block.id)
      expect(current?.block.posKey).toBe(makePosition(prev?.block.posKey))
      expect(prev && current && prev.block.posKey < current.block.posKey).toBe(
        true,
      )
    }

    const numbered = ops[4]?.block
    expect(numbered?.__type).toBe('numbered_list_item')
    if (numbered?.__type === 'numbered_list_item') {
      expect(numbered.markerNumbering).toBe('1.')
      expect(numbered.variant).toBe('default')
    }
  })
})

describe('OperationsEngine.buildReplaceDocumentOpsFromJsonInput', () => {
  test('returns null when JSON has no blocks', () => {
    const pipeline = makePipeline({ markdown: false })

    expect(
      makeEngine().buildReplaceDocumentOpsFromJsonInput(pipeline.context, {
        blocks: [],
      }),
    ).toBeNull()
  })

  test('inserts JSON blocks after the last block, then deletes the originals', () => {
    const pipeline = makePipeline({
      initialContent: {
        blocks: [
          {
            ...blockBase(),
            content: [textNode('Old')],
            type: 'paragraph',
          },
        ],
      },
      markdown: false,
    })
    const { state, selection } = pipeline.context
    const originalOrder = [...state.blockOrderById]
    const lastBlockId = originalOrder.at(-1)
    if (!lastBlockId) {
      throw new Error('Expected a last block')
    }
    const lastBlock = getBlock(state, lastBlockId)

    const result = makeEngine().buildReplaceDocumentOpsFromJsonInput(
      pipeline.context,
      {
        blocks: [
          {
            ...blockBase(),
            content: [textNode('Hello')],
            level: 1,
            type: 'heading',
          },
          {
            ...blockBase(),
            content: [textNode('World')],
            type: 'paragraph',
          },
        ],
      },
    )
    expect(result).not.toBeNull()
    if (result === null) {
      throw new Error('result is null')
    }

    const [intent, mentionGroups] = result
    expect(intent.label).toBe('replace-document-from-json')
    expect(mentionGroups).toEqual([])
    expect(intent.ops).toHaveLength(originalOrder.length + 3)

    const [firstInsert, secondInsert, ...rest] = intent.ops
    if (
      firstInsert === undefined ||
      firstInsert.__type !== 'insert_block' ||
      secondInsert === undefined ||
      secondInsert.__type !== 'insert_block'
    ) {
      throw new Error('Expected two insert_block ops')
    }

    expect(firstInsert.afterBlockId).toBe(lastBlockId)
    expect(firstInsert.block.posKey).toBe(after(lastBlock.posKey))
    expect(firstInsert.block.__type).toBe('heading')
    expect(secondInsert.afterBlockId).toBe(firstInsert.block.id)
    expect(secondInsert.block.posKey).toBe(
      makePosition(firstInsert.block.posKey),
    )
    expect(secondInsert.block.__type).toBe('paragraph')
    expect(isParagraphBlock(secondInsert.block)).toBe(true)
    if (!isParagraphBlock(secondInsert.block)) {
      return
    }
    const [text] = secondInsert.block.content
    if (text === undefined || !isTextNode(text)) {
      throw new Error('Expected a text node')
    }

    const deleteOps = rest.slice(0, -1)
    const selectionOp = rest.at(-1)
    expect(deleteOps).toHaveLength(originalOrder.length)
    for (const [index, op] of deleteOps.entries()) {
      if (op === undefined || op.__type !== 'delete_block') {
        throw new Error('Expected delete_block')
      }
      const deleteOp: DeleteBlockOp = op
      expect(deleteOp.blockId).toBe(originalOrder[index])
      expect(deleteOp.afterBlockId).toBe(
        index > 0 ? (originalOrder[index - 1] ?? null) : null,
      )
      expect(deleteOp.snapshot.id).toBe(originalOrder[index])
    }

    if (selectionOp === undefined || selectionOp.__type !== 'set_selection') {
      throw new Error('Expected trailing set_selection')
    }
    const setSelection: SetSelectionOp = selectionOp
    expect(setSelection.prev).toBe(selection)
    expect(setSelection.next).toEqual({
      __type: 'cursor',
      anchor: {
        blockId: secondInsert.block.id,
        nodeId: text.id,
        offset: text.text.length,
      },
    })
  })

  test('places the caret on the last inline block when the document ends with a divider', () => {
    const pipeline = makePipeline({ markdown: false })
    const result = makeEngine().buildReplaceDocumentOpsFromJsonInput(
      pipeline.context,
      {
        blocks: [
          {
            ...blockBase(),
            content: [textNode('Title')],
            level: 1,
            type: 'heading',
          },
          {
            ...blockBase(),
            type: 'divider',
          },
        ],
      },
    )
    expect(result).not.toBeNull()
    if (result === null) {
      throw new Error('result is null')
    }

    const [intent] = result
    const headingInsert = intent.ops.find(
      (op): op is InsertBlockOp => op.__type === 'insert_block',
    )
    const heading = headingInsert?.block
    const selectionOp = intent.ops.at(-1)
    if (
      heading === undefined ||
      heading.__type !== 'heading' ||
      selectionOp === undefined ||
      selectionOp.__type !== 'set_selection'
    ) {
      throw new Error('Expected heading insert and trailing set_selection')
    }
    const [text] = heading.content
    if (text === undefined || !isTextNode(text)) {
      throw new Error('Expected a heading text node')
    }
    expect(selectionOp.next).toEqual({
      __type: 'cursor',
      anchor: {
        blockId: heading.id,
        nodeId: text.id,
        offset: text.text.length,
      },
    })
  })

  test('reindexes numbered list markers on the new blocks before insert', () => {
    const pipeline = makePipeline({ markdown: false })
    const result = makeEngine().buildReplaceDocumentOpsFromJsonInput(
      pipeline.context,
      {
        blocks: [
          {
            ...blockBase(),
            content: [textNode('A')],
            markerNumbering: '1.',
            type: 'numbered_list_item',
            variant: 'default',
          },
          {
            ...blockBase(),
            content: [textNode('B')],
            markerNumbering: '1.',
            type: 'numbered_list_item',
            variant: 'default',
          },
        ],
      },
    )
    expect(result).not.toBeNull()
    if (result === null) {
      throw new Error('result is null')
    }

    const [intent] = result
    const inserts = intent.ops.filter(
      (op): op is InsertBlockOp => op.__type === 'insert_block',
    )
    const [first, second] = inserts
    if (
      first === undefined ||
      second === undefined ||
      !isNumberedListItemBlock(first.block) ||
      !isNumberedListItemBlock(second.block)
    ) {
      throw new Error('Expected numbered list items')
    }
    expect(first.block.markerNumbering).toBe('1.')
    expect(second.block.markerNumbering).toBe('2.')
  })

  test('collects mentions grouped by the new block id', () => {
    const pipeline = makePipeline({ markdown: false })
    const result = makeEngine().buildReplaceDocumentOpsFromJsonInput(
      pipeline.context,
      {
        blocks: [
          {
            ...blockBase(),
            content: [
              {
                ...nodeBase(),
                entity: { data: { email: 'jane@example.com' }, id: 'user_1' },
                type: 'mention',
              },
              textNode('hello'),
            ],
            type: 'paragraph',
          },
        ],
      },
    )
    expect(result).not.toBeNull()
    if (result === null) {
      throw new Error('result is null')
    }

    const [intent, mentionGroups] = result
    const [insertOp] = intent.ops
    if (insertOp === undefined || insertOp.__type !== 'insert_block') {
      throw new Error('Expected insert_block')
    }
    expect(mentionGroups).toHaveLength(1)
    expect(mentionGroups[0]?.blockId).toBe(insertOp.block.id)
    expect(mentionGroups[0]?.mentions).toHaveLength(1)
    if (mentionGroups[0]?.mentions[0] === undefined) {
      throw new Error('Expected a mention')
    }
    expect(isMentionNode(mentionGroups[0]?.mentions[0])).toBe(true)
  })
})

describe('OperationsEngine.buildReplaceDocumentOpsFromMarkdownString', () => {
  test('returns null when markdown is empty', () => {
    const pipeline = makePipeline({ markdown: false })

    expect(
      makeEngine().buildReplaceDocumentOpsFromMarkdownString(
        pipeline.context,
        '',
      ),
    ).toBeNull()
    expect(
      makeEngine().buildReplaceDocumentOpsFromMarkdownString(
        pipeline.context,
        '\n\n',
      ),
    ).toBeNull()
  })

  test('emits chained insert_block ops then deletes the originals', () => {
    const pipeline = makePipeline({ markdown: false })
    const lastBlockId = pipeline.context.state.blockOrderById.at(-1)
    if (!lastBlockId) {
      throw new Error('Expected a last block')
    }
    const originalOrder = [...pipeline.context.state.blockOrderById]

    const result = makeEngine().buildReplaceDocumentOpsFromMarkdownString(
      pipeline.context,
      '# Title\n\nHello',
    )
    expect(result).not.toBeNull()
    if (result === null) {
      throw new Error('result is null')
    }

    const [intent, mentionGroups] = result
    expect(intent.label).toBe('replace-document-from-markdown')
    expect(mentionGroups).toEqual([])

    const inserts = intent.ops.filter(
      (op): op is InsertBlockOp => op.__type === 'insert_block',
    )
    expect(inserts.map((op) => op.block.__type)).toEqual([
      'heading',
      'paragraph',
    ])
    expect(inserts[0]?.afterBlockId).toBe(lastBlockId)
    expect(inserts[1]?.afterBlockId).toBe(inserts[0]?.block.id)

    const deleteOps = intent.ops.filter((op) => op.__type === 'delete_block')
    expect(deleteOps).toHaveLength(originalOrder.length)
  })
})

describe('TransactionPipeline JSON initialContent', () => {
  test('applies JSON init ops onto document state', () => {
    const pipeline = new TransactionPipeline({
      autolink: { enabled: false },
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
      initialContent: coveringDocument(),
      markdown: { enabled: false },
      mentions: {
        character: '@',
        enabled: false,
        abortOnConsecutiveSpaces: false,
      },
    })

    const { state } = pipeline.context
    expect(pipeline.documentStatus).toBe('ready')
    expect(state.blockOrderById).toHaveLength(7)
    expect(
      state.blockOrderById.map((id) => state.blocks.get(id)?.__type),
    ).toEqual([
      'heading',
      'paragraph',
      'quote',
      'bullet_list_item',
      'numbered_list_item',
      'checkbox_list_item',
      'divider',
    ])
  })

  test('reindexes gapped numbered-list markers after JSON init', () => {
    const pipeline = new TransactionPipeline({
      autolink: { enabled: false },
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
      initialContent: {
        blocks: [
          {
            ...blockBase(),
            content: [textNode('one')],
            markerNumbering: '1.',
            type: 'numbered_list_item',
            variant: 'default',
          },
          {
            ...blockBase(),
            content: [textNode('two')],
            markerNumbering: '9.',
            type: 'numbered_list_item',
            variant: 'default',
          },
          {
            ...blockBase(),
            content: [textNode('gap')],
            type: 'paragraph',
          },
          {
            ...blockBase(),
            content: [textNode('alpha')],
            markerNumbering: 'c.',
            type: 'numbered_list_item',
            variant: 'alpha',
          },
          {
            ...blockBase(),
            content: [textNode('next')],
            markerNumbering: 'z.',
            type: 'numbered_list_item',
            variant: 'alpha',
          },
          {
            ...blockBase(),
            content: [textNode('gap')],
            type: 'paragraph',
          },
          {
            ...blockBase(),
            content: [textNode('roman')],
            markerNumbering: 'i.',
            type: 'numbered_list_item',
            variant: 'roman',
          },
          {
            ...blockBase(),
            content: [textNode('later')],
            markerNumbering: 'ix.',
            type: 'numbered_list_item',
            variant: 'roman',
          },
        ],
      },
      markdown: { enabled: false },
      mentions: {
        character: '@',
        enabled: false,
        abortOnConsecutiveSpaces: false,
      },
    })

    const markers = pipeline.context.state.blockOrderById.map((id) => {
      const block = pipeline.context.state.blocks.get(id)
      return block && isNumberedListItemBlock(block)
        ? block.markerNumbering
        : ''
    })

    expect(markers).toEqual(['1.', '2.', '', 'c.', 'd.', '', 'i.', 'ii.'])
  })
})

describe('resolvePatchContent', () => {
  const source = [createTextNode({ text: 'Hello' })]

  test('keeps source and returns no mentions when patchJsonInput is omitted', () => {
    const [content, mentions] = resolvePatchContent({
      initialMetadata: emptyInitialMetadata(),
      source,
    })

    expect(content).toBe(source)
    expect(mentions).toBeNull()
  })

  test('keeps source and returns no mentions when patchJsonInput is empty', () => {
    const [content, mentions] = resolvePatchContent({
      initialMetadata: emptyInitialMetadata(),
      patchJsonInput: [],
      source,
    })

    expect(content).toBe(source)
    expect(mentions).toBeNull()
  })

  test('replaces content and returns an empty mentions list for text-only patches', () => {
    const [content, mentions] = resolvePatchContent({
      initialMetadata: emptyInitialMetadata(),
      patchJsonInput: [{ text: 'World', type: 'text' }],
      source,
    })

    expect(content).not.toBe(source)
    expect(content).toHaveLength(1)
    const [node] = content
    if (node === undefined || !isTextNode(node)) {
      throw new Error('Expected a text node')
    }
    expect(node.text).toBe('World')
    expect(mentions).toEqual([])
  })

  test('collects mentions created from the patch json input', () => {
    const [content, mentions] = resolvePatchContent({
      initialMetadata: emptyInitialMetadata(),
      patchJsonInput: [
        {
          entity: { data: { email: 'jane@example.com' }, id: 'user_1' },
          type: 'mention',
        },
        { text: 'hi', type: 'text' },
      ],
      source,
    })

    expect(content.map((node) => node.__type)).toEqual(['mention', 'text'])
    expect(mentions).toHaveLength(1)
    expect(mentions?.[0]).toBe(content.find(isMentionNode))
  })
})
