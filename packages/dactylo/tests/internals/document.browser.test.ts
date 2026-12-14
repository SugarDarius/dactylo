import { describe, expect, test } from 'vitest'

import {
  createDividerBlock,
  createHeadingBlock,
  createParagraphBlock,
  createParagraphBlockAfter,
  isParagraphBlock,
} from '../../src/internals/blocks'
import type { Block, BlockId, ParagraphBlock } from '../../src/internals/blocks'
import {
  createDocumentState,
  findInlineNodeInBlock,
  isDocumentEmpty,
  putBlock,
  putBlocks,
} from '../../src/internals/document'
import type { DocumentState } from '../../src/internals/document'
import {
  createLineBreakNode,
  createLinkNode,
  createMentionNode,
  createTextNode,
  generateNodeId,
  isTextNode,
} from '../../src/internals/inline-nodes'
import { createBaseMarks } from '../../src/internals/marks'
import { after, makeInitialPosition } from '../../src/internals/position'

function firstParagraph(state: DocumentState): ParagraphBlock {
  const [id] = state.blockOrderById
  if (!id) {
    throw new Error('Expected a block')
  }

  const block = state.blocks.get(id)
  if (!block || !isParagraphBlock(block)) {
    throw new Error('Expected a paragraph')
  }

  return block
}

function withText(block: ParagraphBlock, text: string): ParagraphBlock {
  return { ...block, content: [createTextNode({ text })] }
}

function paragraphAfter(block: Block, text: string): ParagraphBlock {
  return createParagraphBlockAfter(block, [createTextNode({ text })])
}

function documentWithEmptyParagraph(): DocumentState {
  return putBlock(
    createDocumentState(),
    createParagraphBlock({
      content: [createTextNode({ text: '' })],
      posKey: makeInitialPosition(),
    }),
  )
}

describe('putBlock', () => {
  test('keeps blockOrderById when posKey is unchanged', () => {
    const state = documentWithEmptyParagraph()
    const next = putBlock(state, withText(firstParagraph(state), 'Hello'))

    expect(next.blockOrderById).toBe(state.blockOrderById)
    expect(next.blocks).not.toBe(state.blocks)
    const [firstNode] = firstParagraph(state).content
    expect(
      firstNode && isTextNode(firstNode) ? firstNode.text : undefined,
    ).toBe('')
  })

  test('inserts a block and keeps existing ones', () => {
    const state = documentWithEmptyParagraph()
    const first = firstParagraph(state)
    const second = paragraphAfter(first, 'B')
    const next = putBlock(state, second)

    expect(next.blocks.size).toBe(2)
    expect(next.blockOrderById).toEqual([first.id, second.id])
    expect(state.blocks.size).toBe(1)
  })

  test('reorders when posKey changes', () => {
    let state = documentWithEmptyParagraph()
    state = putBlock(state, withText(firstParagraph(state), 'A'))
    const second = paragraphAfter(firstParagraph(state), 'B')
    state = putBlock(state, second)

    const moved = {
      ...firstParagraph(state),
      posKey: after(second.posKey),
    }
    const next = putBlock(state, moved)

    expect(next.blockOrderById).toEqual([second.id, moved.id])
  })
})

describe('putBlocks', () => {
  test('merges into the existing map instead of replacing it', () => {
    let state = documentWithEmptyParagraph()
    const first = firstParagraph(state)
    state = putBlock(state, withText(first, 'A'))
    const second = paragraphAfter(firstParagraph(state), 'B')
    state = putBlock(state, second)
    const third = paragraphAfter(second, 'C')
    state = putBlock(state, third)

    const extra = paragraphAfter(third, 'D')
    const next = putBlocks(state, [
      withText(firstParagraph(state), 'A!'),
      extra,
    ])

    expect(next.blocks.size).toBe(4)
    expect(next.blockOrderById).toEqual([
      first.id,
      second.id,
      third.id,
      extra.id,
    ])
    const [patchedNode] = firstParagraph(next).content
    expect(
      patchedNode && isTextNode(patchedNode) ? patchedNode.text : undefined,
    ).toBe('A!')
  })

  test('keeps blockOrderById when every posKey is unchanged', () => {
    const state = documentWithEmptyParagraph()
    const next = putBlocks(state, [withText(firstParagraph(state), 'Hello')])

    expect(next.blockOrderById).toBe(state.blockOrderById)
    expect(next.blocks.size).toBe(1)
  })
})

describe('createDocumentState', () => {
  test('starts with no blocks', () => {
    const state = createDocumentState()

    expect(state.blockOrderById).toEqual([])
    expect(state.blocks.size).toBe(0)
  })
})

describe('isDocumentEmpty', () => {
  test('is true for a single empty paragraph', () => {
    expect(isDocumentEmpty(documentWithEmptyParagraph())).toBe(true)
  })

  test('is true for a single empty heading', () => {
    const state = putBlock(
      createDocumentState(),
      createHeadingBlock({
        content: [createTextNode({ text: '' })],
        level: 1,
        posKey: makeInitialPosition(),
      }),
    )

    expect(isDocumentEmpty(state)).toBe(true)
  })

  test('is false for a single divider', () => {
    const state = putBlock(
      createDocumentState(),
      createDividerBlock({ posKey: makeInitialPosition() }),
    )

    expect(isDocumentEmpty(state)).toBe(false)
  })

  test('is false when the only paragraph has text', () => {
    const empty = documentWithEmptyParagraph()
    const state = putBlock(empty, withText(firstParagraph(empty), 'Hello'))

    expect(isDocumentEmpty(state)).toBe(false)
  })

  test('is false when the only paragraph has spaces', () => {
    const state = putBlock(
      createDocumentState(),
      createParagraphBlock({
        content: [createTextNode({ text: ' ' })],
        posKey: makeInitialPosition(),
      }),
    )

    expect(isDocumentEmpty(state)).toBe(false)
  })

  test('is false when the only paragraph has a line break', () => {
    const state = putBlock(
      createDocumentState(),
      createParagraphBlock({
        content: [createLineBreakNode()],
        posKey: makeInitialPosition(),
      }),
    )

    expect(isDocumentEmpty(state)).toBe(false)
  })

  test('is false when the only paragraph has a mention', () => {
    const state = putBlock(
      createDocumentState(),
      createParagraphBlock({
        content: [
          createMentionNode({
            entity: { data: { email: 'jane@example.com' }, id: 'user_1' },
          }),
        ],
        posKey: makeInitialPosition(),
      }),
    )

    expect(isDocumentEmpty(state)).toBe(false)
  })

  test('is false when the only paragraph is an empty link', () => {
    const state = putBlock(
      createDocumentState(),
      createParagraphBlock({
        content: [
          createLinkNode({
            text: '',
            url: { href: 'https://example.com', title: '' },
          }),
        ],
        posKey: makeInitialPosition(),
      }),
    )

    expect(isDocumentEmpty(state)).toBe(false)
  })

  test('is false when the only empty text node is marked', () => {
    const state = putBlock(
      createDocumentState(),
      createParagraphBlock({
        content: [
          createTextNode({
            marks: { ...createBaseMarks(), bold: true },
            text: '',
          }),
        ],
        posKey: makeInitialPosition(),
      }),
    )

    expect(isDocumentEmpty(state)).toBe(false)
  })

  test('is false when there are two empty paragraphs', () => {
    const first = documentWithEmptyParagraph()
    const state = putBlock(first, paragraphAfter(firstParagraph(first), ''))

    expect(isDocumentEmpty(state)).toBe(false)
  })

  test('is false when there are no blocks', () => {
    expect(isDocumentEmpty(createDocumentState())).toBe(false)
  })
})

describe('findInlineNodeInBlock', () => {
  test('returns the node when it belongs to the block', () => {
    const state = documentWithEmptyParagraph()
    const paragraph = firstParagraph(state)
    const [node] = paragraph.content
    if (!node) {
      throw new Error('Expected a text node')
    }

    expect(findInlineNodeInBlock(state, paragraph.id, node.id)).toBe(node)
  })

  test('returns null when the block or node cannot be found', () => {
    const state = documentWithEmptyParagraph()
    const paragraph = firstParagraph(state)
    const [node] = paragraph.content
    if (!node) {
      throw new Error('Expected a text node')
    }

    expect(
      findInlineNodeInBlock(state, 'bl_missing' as BlockId, node.id),
    ).toBeNull()
    expect(
      findInlineNodeInBlock(state, paragraph.id, generateNodeId()),
    ).toBeNull()

    const second = paragraphAfter(paragraph, 'B')
    const [secondNode] = second.content
    if (!secondNode) {
      throw new Error('Expected a text node')
    }
    const withSecond = putBlock(state, second)
    expect(
      findInlineNodeInBlock(withSecond, paragraph.id, secondNode.id),
    ).toBeNull()

    const divider = createDividerBlock({ posKey: after(paragraph.posKey) })
    const withDivider = putBlock(state, divider)
    expect(findInlineNodeInBlock(withDivider, divider.id, node.id)).toBeNull()
  })
})
