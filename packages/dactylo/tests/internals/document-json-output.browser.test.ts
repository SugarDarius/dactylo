import { describe, expect, test } from 'vitest'

import type { BlockId } from '../../src/internals/blocks'
import {
  createBulletListItemBlock,
  createCheckboxListItemBlock,
  createDividerBlock,
  createHeadingBlock,
  createNumberedListItemBlock,
  createParagraphBlock,
  createQuoteBlock,
} from '../../src/internals/blocks'
import { createDocumentState, putBlocks } from '../../src/internals/document'
import { validateDocumentJsonInput } from '../../src/internals/document-json-input'
import {
  createDocumentJsonExportCache,
  serializeBlockToJson,
  serializeDocumentToJson,
  serializeInlineNodeToJson,
} from '../../src/internals/document-json-output'
import { createInlineDiscussion } from '../../src/internals/inline-discussions'
import {
  createLineBreakNode,
  createLinkNode,
  createMentionNode,
  createTextNode,
} from '../../src/internals/inline-nodes'
import { createBaseMarks } from '../../src/internals/marks'
import { after, makeInitialPosition } from '../../src/internals/position'

const CREATED_AT = '2026-11-23T00:00:00.000Z'
const UPDATED_AT = '2026-11-23T12:00:00.000Z'

const createdAt = new Date(CREATED_AT)
const updatedAt = new Date(UPDATED_AT)

function cache() {
  return createDocumentJsonExportCache()
}

function marks(overrides: Partial<ReturnType<typeof createBaseMarks>> = {}) {
  return {
    ...createBaseMarks(),
    ...overrides,
  }
}

function textNode(text = 'Hello') {
  return createTextNode({
    createdAt,
    marks: marks({ bold: true }),
    metadata: { bag: 'node' },
    text,
    updatedAt: null,
  })
}

function expectNoOwnedBlockFields(json: object) {
  expect(json).not.toHaveProperty('id')
  expect(json).not.toHaveProperty('parentId')
  expect(json).not.toHaveProperty('posKey')
  expect(json).not.toHaveProperty('__type')
}

function expectNoOwnedNodeFields(json: object) {
  expect(json).not.toHaveProperty('id')
  expect(json).not.toHaveProperty('__type')
}

describe('serializeInlineNodeToJson', () => {
  test('maps a text node, drops id, and copies marks', () => {
    const node = textNode('Hello')
    const json = serializeInlineNodeToJson(node)

    expectNoOwnedNodeFields(json)
    expect(json).toEqual({
      createdAt: CREATED_AT,
      marks: marks({ bold: true }),
      metadata: { bag: 'node' },
      text: 'Hello',
      discussions: [],
      type: 'text',
      updatedAt: null,
    })

    expect(node.marks.bold).toBe(true)
    node.metadata.bag = 'mutated'
    expect(json.metadata).toEqual({ bag: 'node' })
  })

  test('maps a text node with subscript and superscript marks', () => {
    const subNode = createTextNode({
      createdAt,
      marks: marks({ subscript: true }),
      metadata: { bag: 'node' },
      text: '2',
      updatedAt: null,
    })
    const subJson = serializeInlineNodeToJson(subNode)
    expect(subJson).toEqual({
      createdAt: CREATED_AT,
      marks: marks({ subscript: true }),
      metadata: { bag: 'node' },
      text: '2',
      discussions: [],
      type: 'text',
      updatedAt: null,
    })

    const supNode = createTextNode({
      createdAt,
      marks: marks({ superscript: true }),
      metadata: { bag: 'node' },
      text: 'n',
      updatedAt: null,
    })
    const supJson = serializeInlineNodeToJson(supNode)
    expect(supJson).toEqual({
      createdAt: CREATED_AT,
      marks: marks({ superscript: true }),
      metadata: { bag: 'node' },
      text: 'n',
      discussions: [],
      type: 'text',
      updatedAt: null,
    })
  })

  test('maps a link node and copies url', () => {
    const node = createLinkNode({
      createdAt,
      marks: marks({ italic: true }),
      metadata: { bag: 'link' },
      text: 'click',
      updatedAt,
      url: { href: 'https://example.com', title: 'Example' },
    })
    const json = serializeInlineNodeToJson(node)

    expectNoOwnedNodeFields(json)
    expect(json).toEqual({
      createdAt: CREATED_AT,
      marks: marks({ italic: true }),
      metadata: { bag: 'link' },
      text: 'click',
      discussions: [],
      type: 'link',
      updatedAt: UPDATED_AT,
      url: { href: node.url.href, title: 'Example' },
    })

    if (json.type !== 'link') {
      return
    }

    const { href } = node.url

    // oxlint-disable-next-line typescript/ban-ts-comment
    // @ts-expect-error
    json.url.href = 'https://mutated.example'
    expect(node.url.href).toBe(href)
  })

  test('maps a mention node and keeps entity.id', () => {
    const node = createMentionNode({
      createdAt,
      entity: { data: { email: 'jane@example.com' }, id: 'user_1' },
      metadata: { bag: 'mention' },
      updatedAt: null,
    })
    const json = serializeInlineNodeToJson(node)

    expectNoOwnedNodeFields(json)
    expect(json).toEqual({
      createdAt: CREATED_AT,
      entity: { data: { email: 'jane@example.com' }, id: 'user_1' },
      metadata: { bag: 'mention' },
      discussions: [],
      type: 'mention',
      uid: node.uid,
      updatedAt: null,
    })
  })

  test('maps discussion dates to ISO strings on discussable nodes', () => {
    const discussion = createInlineDiscussion({
      createdAt,
      data: { pending: true },
      id: 'discussion-1',
      updatedAt,
    })
    const textJson = serializeInlineNodeToJson(
      createTextNode({
        createdAt,
        discussions: [discussion],
        metadata: { bag: 'node' },
        text: 'Hello',
        updatedAt: null,
      }),
    )
    const mentionJson = serializeInlineNodeToJson(
      createMentionNode({
        createdAt,
        discussions: [discussion],
        entity: { data: { email: 'jane@example.com' }, id: 'user_1' },
        metadata: { bag: 'mention' },
        updatedAt: null,
      }),
    )

    if (textJson.type !== 'text' || mentionJson.type !== 'mention') {
      throw new Error('Expected text and mention JSON output')
    }

    expect(textJson).toEqual({
      createdAt: CREATED_AT,
      discussions: [
        {
          createdAt: CREATED_AT,
          data: { pending: true },
          id: 'discussion-1',
          resolved: false,
          updatedAt: UPDATED_AT,
        },
      ],
      marks: marks(),
      metadata: { bag: 'node' },
      text: 'Hello',
      type: 'text',
      updatedAt: null,
    })
    expect(mentionJson.discussions).toEqual([
      {
        createdAt: CREATED_AT,
        data: { pending: true },
        id: 'discussion-1',
        resolved: false,
        updatedAt: UPDATED_AT,
      },
    ])
    expect(typeof textJson.discussions[0]?.createdAt).toBe('string')
    expect(textJson.discussions[0]?.createdAt).not.toBeInstanceOf(Date)
  })

  test('maps a line break node', () => {
    const node = createLineBreakNode({
      createdAt,
      metadata: { bag: 'br' },
      updatedAt: null,
    })
    const json = serializeInlineNodeToJson(node)

    expectNoOwnedNodeFields(json)
    expect(json).toEqual({
      createdAt: CREATED_AT,
      metadata: { bag: 'br' },
      type: 'line_break',
      updatedAt: null,
    })
  })

  test('reuses cached JSON for the same node identity', () => {
    const node = textNode()
    const exportCache = cache()
    const first = serializeInlineNodeToJson(node, exportCache)
    const second = serializeInlineNodeToJson(node, exportCache)

    expect(second).toBe(first)
  })

  test('does not reuse JSON identity when cache is omitted', () => {
    const node = textNode()
    const first = serializeInlineNodeToJson(node)
    const second = serializeInlineNodeToJson(node)

    expect(second).toEqual(first)
    expect(second).not.toBe(first)
  })
})

describe('serializeBlockToJson', () => {
  const posKey = makeInitialPosition()
  const parentId = 'bl_parent' as BlockId

  test('maps a paragraph and drops id, posKey, and parentId', () => {
    const block = createParagraphBlock({
      content: [textNode()],
      createdAt,
      metadata: { bag: 'block' },
      parentId,
      posKey,
      updatedAt: null,
    })
    const json = serializeBlockToJson(block)

    expect(block.parentId).toBe(parentId)
    expectNoOwnedBlockFields(json)
    expect(json).toEqual({
      content: [
        {
          createdAt: CREATED_AT,
          marks: marks({ bold: true }),
          metadata: { bag: 'node' },
          text: 'Hello',
          discussions: [],
          type: 'text',
          updatedAt: null,
        },
      ],
      createdAt: CREATED_AT,
      metadata: { bag: 'block' },
      type: 'paragraph',
      updatedAt: null,
    })
  })

  test('maps heading, quote, and list item blocks', () => {
    const heading = serializeBlockToJson(
      createHeadingBlock({
        content: [textNode('Title')],
        createdAt,
        level: 3,
        metadata: {},
        posKey,
        updatedAt: null,
      }),
    )
    const quote = serializeBlockToJson(
      createQuoteBlock({
        content: [textNode('quoted')],
        createdAt,
        metadata: {},
        posKey,
        updatedAt: null,
      }),
    )
    const bullet = serializeBlockToJson(
      createBulletListItemBlock({
        content: [textNode('item')],
        createdAt,
        metadata: {},
        posKey,
        updatedAt: null,
      }),
    )
    const numbered = serializeBlockToJson(
      createNumberedListItemBlock({
        content: [textNode('one')],
        createdAt,
        markerNumbering: 'ii.',
        metadata: {},
        posKey,
        updatedAt: null,
        variant: 'roman',
      }),
    )
    const checkbox = serializeBlockToJson(
      createCheckboxListItemBlock({
        checked: true,
        content: [textNode('todo')],
        createdAt,
        metadata: {},
        posKey,
        updatedAt: null,
      }),
    )

    expectNoOwnedBlockFields(heading)
    expectNoOwnedBlockFields(quote)
    expectNoOwnedBlockFields(bullet)
    expectNoOwnedBlockFields(numbered)
    expectNoOwnedBlockFields(checkbox)

    expect(heading).toEqual(
      expect.objectContaining({ level: 3, type: 'heading' }),
    )
    expect(quote).toEqual(expect.objectContaining({ type: 'quote' }))
    expect(bullet).toEqual(
      expect.objectContaining({ type: 'bullet_list_item' }),
    )
    expect(numbered).toEqual(
      expect.objectContaining({
        markerNumbering: 'ii.',
        type: 'numbered_list_item',
        variant: 'roman',
      }),
    )
    expect(checkbox).toEqual(
      expect.objectContaining({ checked: true, type: 'checkbox_list_item' }),
    )
  })

  test('maps a divider without content', () => {
    const json = serializeBlockToJson(
      createDividerBlock({
        createdAt,
        metadata: { bag: 'divider' },
        posKey,
        updatedAt: null,
      }),
    )

    expectNoOwnedBlockFields(json)
    expect(json).toEqual({
      createdAt: CREATED_AT,
      metadata: { bag: 'divider' },
      type: 'divider',
      updatedAt: null,
    })
    expect(json).not.toHaveProperty('content')
  })

  test('reuses cached JSON for the same block identity', () => {
    const block = createParagraphBlock({
      content: [textNode()],
      posKey,
    })
    const exportCache = cache()
    const first = serializeBlockToJson(block, exportCache)
    const second = serializeBlockToJson(block, exportCache)

    expect(second).toBe(first)
  })

  test('does not reuse JSON identity when cache is omitted', () => {
    const block = createParagraphBlock({
      content: [textNode()],
      posKey,
    })
    const first = serializeBlockToJson(block)
    const second = serializeBlockToJson(block)

    expect(second).toEqual(first)
    expect(second).not.toBe(first)
  })
})

describe('serializeDocumentToJson', () => {
  test('walks blockOrderById and skips missing ids', () => {
    const firstPos = makeInitialPosition()
    const secondPos = after(firstPos)
    const first = createParagraphBlock({
      content: [textNode('A')],
      createdAt,
      posKey: firstPos,
      updatedAt: null,
    })
    const second = createParagraphBlock({
      content: [textNode('B')],
      createdAt,
      posKey: secondPos,
      updatedAt: null,
    })
    const state = putBlocks(createDocumentState(), [first, second])
    const json = serializeDocumentToJson({
      ...state,
      blockOrderById: [...state.blockOrderById, 'bl_missing' as BlockId],
    })

    expect(json.blocks.map((block) => block.type)).toEqual([
      'paragraph',
      'paragraph',
    ])
    const [a, b] = json.blocks
    if (a === undefined || b === undefined || a.type !== 'paragraph') {
      throw new Error('Expected two paragraph blocks')
    }
    if (a.content[0] === undefined || a.content[0].type !== 'text') {
      throw new Error('Expected a text node')
    }
    expect(a.content[0].text).toBe('A')
    expect(json.blocks).toHaveLength(2)
  })

  test('returns the same object for the same DocumentState', () => {
    const block = createParagraphBlock({
      content: [textNode()],
      posKey: makeInitialPosition(),
    })
    const state = putBlocks(createDocumentState(), [block])
    const exportCache = cache()
    const first = serializeDocumentToJson(state, exportCache)
    const second = serializeDocumentToJson(state, exportCache)

    expect(second).toBe(first)
  })

  test('does not reuse JSON identity when cache is omitted', () => {
    const block = createParagraphBlock({
      content: [textNode()],
      posKey: makeInitialPosition(),
    })
    const state = putBlocks(createDocumentState(), [block])
    const first = serializeDocumentToJson(state)
    const second = serializeDocumentToJson(state)

    expect(second).toEqual(first)
    expect(second).not.toBe(first)
  })

  test('reuses unchanged block JSON after a sibling mutation', () => {
    const firstPos = makeInitialPosition()
    const secondPos = after(firstPos)
    const first = createParagraphBlock({
      content: [textNode('A')],
      createdAt,
      posKey: firstPos,
      updatedAt: null,
    })
    const second = createParagraphBlock({
      content: [textNode('B')],
      createdAt,
      posKey: secondPos,
      updatedAt: null,
    })
    const exportCache = cache()
    const before = serializeDocumentToJson(
      putBlocks(createDocumentState(), [first, second]),
      exportCache,
    )

    const mutatedFirst = {
      ...first,
      content: [textNode('A!')],
      updatedAt,
    }
    const afterState = putBlocks(createDocumentState(), [mutatedFirst, second])
    const afterJson = serializeDocumentToJson(afterState, exportCache)

    expect(afterJson).not.toBe(before)
    expect(afterJson.blocks[0]).not.toBe(before.blocks[0])
    expect(afterJson.blocks[1]).toBe(before.blocks[1])
  })

  test('produces JSON that validates as DocumentJsonInput', () => {
    const posKey = makeInitialPosition()
    const state = putBlocks(createDocumentState(), [
      createHeadingBlock({
        content: [textNode('Title')],
        createdAt,
        level: 1,
        posKey,
        updatedAt: null,
      }),
      createParagraphBlock({
        content: [
          createTextNode({
            createdAt,
            discussions: [
              createInlineDiscussion({
                createdAt,
                data: { pending: true },
                id: 'discussion-1',
                updatedAt,
              }),
            ],
            marks: marks({ bold: true }),
            metadata: { bag: 'node' },
            text: 'Hello',
            updatedAt: null,
          }),
          createLinkNode({
            createdAt,
            text: 'link',
            updatedAt: null,
            url: { href: 'https://example.com', title: 'Example' },
          }),
          createMentionNode({
            createdAt,
            entity: { data: { email: 'jane@example.com' }, id: 'user_1' },
            updatedAt: null,
          }),
          createLineBreakNode({ createdAt, updatedAt: null }),
          textNode('world'),
        ],
        createdAt,
        posKey: after(posKey),
        updatedAt: null,
      }),
      createDividerBlock({
        createdAt,
        posKey: after(after(posKey)),
        updatedAt: null,
      }),
    ])
    const json = serializeDocumentToJson(state)

    expect(() => {
      validateDocumentJsonInput(json)
    }).not.toThrow()
  })
})
