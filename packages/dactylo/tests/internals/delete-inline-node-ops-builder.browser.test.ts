import { describe, expect, test } from 'vitest'

import type { BlockId } from '../../src/internals/blocks'
import type { InlineNodeJsonInput } from '../../src/internals/document-json-input'
import {
  generateNodeId,
  isCanonicalEmptyInlineContent,
  isLineBreakNode,
  isMentionNode,
  isTextNode,
} from '../../src/internals/inline-nodes'
import type { InlineNode } from '../../src/internals/inline-nodes'
import { isMarkEnabled } from '../../src/internals/marks'
import { cursorAtBlockEnd } from '../../src/internals/selection'
import {
  assertUndoRedo,
  firstInlineBlock,
  focus,
  makePipeline,
  nthInlineBlock,
  requireCursor,
  snapshot,
} from '../utils/pipeline'

const jane = { data: { name: 'jane' }, id: 'jane' }
const john = { data: { name: 'john' }, id: 'john' }

function seedParagraph(
  pipeline: ReturnType<typeof makePipeline>,
  content: InlineNodeJsonInput[],
) {
  const block = firstInlineBlock(pipeline.context)
  const patched = pipeline.patchBlock(
    { blockId: block.id, spec: { content, type: 'paragraph' } },
    'user',
  )
  if (!patched) {
    throw new Error('Expected the first paragraph to be patched')
  }

  const next = firstInlineBlock(pipeline.context)
  pipeline.updateSelection(cursorAtBlockEnd(next.id, next), 'user')
  return next
}

function requireText(node: InlineNode | undefined, message: string) {
  if (!node || !isTextNode(node)) {
    throw new Error(message)
  }
  return node
}

describe('TransactionPipeline deleteInlineNode', () => {
  test('returns false when the block or node is missing', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const block = firstInlineBlock(pipeline.context)
    const [node] = block.content
    if (!node) {
      throw new Error('Expected the empty text node')
    }
    const before = snapshot(pipeline.context)

    expect(
      pipeline.deleteInlineNode(
        { blockId: 'bl_missing' as BlockId, nodeId: node.id },
        'user',
      ),
    ).toBe(false)
    expect(
      pipeline.deleteInlineNode(
        { blockId: block.id, nodeId: generateNodeId() },
        'user',
      ),
    ).toBe(false)
    expect(snapshot(pipeline.context)).toEqual(before)
  })

  test('returns false for a divider', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const dividerId = pipeline.insertBlock(
      { spec: { type: 'divider' } },
      'user',
    )
    if (!dividerId) {
      throw new Error('Expected an inserted divider')
    }
    const [node] = firstInlineBlock(pipeline.context).content
    if (!node) {
      throw new Error('Expected a text node')
    }
    const before = snapshot(pipeline.context)

    expect(
      pipeline.deleteInlineNode(
        { blockId: dividerId, nodeId: node.id },
        'user',
      ),
    ).toBe(false)
    expect(snapshot(pipeline.context)).toEqual(before)
  })

  test('replaces the last node of the first block with canonical empty text', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const block = seedParagraph(pipeline, [{ text: 'Hello', type: 'text' }])
    const [hello] = block.content
    const helloNode = requireText(hello, 'Expected Hello')
    const before = snapshot(pipeline.context)

    expect(
      pipeline.deleteInlineNode(
        { blockId: block.id, nodeId: helloNode.id },
        'user',
      ),
    ).toBe(true)

    const after = firstInlineBlock(pipeline.context)
    expect(after.id).toBe(block.id)
    expect(isCanonicalEmptyInlineContent(after.content)).toBe(true)
    const [placeholder] = after.content
    const empty = requireText(placeholder, 'Expected a canonical empty text')
    expect(empty.id).not.toBe(helloNode.id)
    expect(requireCursor(pipeline.context)).toEqual({
      blockId: block.id,
      nodeId: empty.id,
      offset: 0,
    })
    assertUndoRedo(pipeline, before)
  })

  test('does not delete a later heading when its last node is removed', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const headingId = pipeline.insertBlock(
      {
        spec: {
          content: [{ text: 'Title', type: 'text' }],
          level: 2,
          type: 'heading',
        },
      },
      'user',
    )
    if (!headingId) {
      throw new Error('Expected an inserted heading')
    }
    const heading = nthInlineBlock(pipeline.context, 1)
    const [title] = heading.content
    const titleNode = requireText(title, 'Expected Title')

    expect(
      pipeline.deleteInlineNode(
        { blockId: heading.id, nodeId: titleNode.id },
        'user',
      ),
    ).toBe(true)

    expect(pipeline.context.state.blockOrderById).toHaveLength(2)
    const after = nthInlineBlock(pipeline.context, 1)
    expect(after.id).toBe(headingId)
    expect(after.__type).toBe('heading')
    expect(isCanonicalEmptyInlineContent(after.content)).toBe(true)
  })

  test('collapses a leftover line break to canonical empty text', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const block = seedParagraph(pipeline, [
      { type: 'line_break' },
      { text: 'Hello', type: 'text' },
    ])
    const [, helloNode] = block.content
    const hello = requireText(helloNode, 'Expected Hello')

    expect(
      pipeline.deleteInlineNode(
        { blockId: block.id, nodeId: hello.id },
        'user',
      ),
    ).toBe(true)

    expect(
      isCanonicalEmptyInlineContent(firstInlineBlock(pipeline.context).content),
    ).toBe(true)
  })

  test('collapses leftover line-break wreckage to canonical empty text', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const block = seedParagraph(pipeline, [
      { text: 'Hello', type: 'text' },
      { type: 'line_break' },
      { text: '', type: 'text' },
    ])
    const [helloNode] = block.content
    const hello = requireText(helloNode, 'Expected Hello')

    expect(
      pipeline.deleteInlineNode(
        { blockId: block.id, nodeId: hello.id },
        'user',
      ),
    ).toBe(true)

    expect(
      isCanonicalEmptyInlineContent(firstInlineBlock(pipeline.context).content),
    ).toBe(true)
  })

  test('collapses a leftover empty link to canonical empty text', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const block = seedParagraph(pipeline, [
      {
        text: '',
        type: 'link',
        url: { href: 'https://example.com', title: '' },
      },
      { text: 'x', type: 'text' },
    ])
    const [, extraNode] = block.content
    const extra = requireText(extraNode, 'Expected trailing text')

    expect(
      pipeline.deleteInlineNode(
        { blockId: block.id, nodeId: extra.id },
        'user',
      ),
    ).toBe(true)

    expect(
      isCanonicalEmptyInlineContent(firstInlineBlock(pipeline.context).content),
    ).toBe(true)
  })

  test('resets marks on a leftover empty text node and keeps its id', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const block = seedParagraph(pipeline, [
      { marks: { bold: true }, text: '', type: 'text' },
      { text: 'x', type: 'text' },
    ])
    const [markedNode, extraNode] = block.content
    const marked = requireText(markedNode, 'Expected a marked empty text')
    const extra = requireText(extraNode, 'Expected trailing text')
    expect(isMarkEnabled(marked.marks, 'bold')).toBe(true)

    expect(
      pipeline.deleteInlineNode(
        { blockId: block.id, nodeId: extra.id },
        'user',
      ),
    ).toBe(true)

    const after = firstInlineBlock(pipeline.context)
    expect(isCanonicalEmptyInlineContent(after.content)).toBe(true)
    const [placeholder] = after.content
    const empty = requireText(placeholder, 'Expected the reset empty text')
    expect(empty.id).toBe(marked.id)
    expect(isMarkEnabled(empty.marks, 'bold')).toBe(false)
  })

  test('keeps a leftover mention and inserts an empty text runway after it', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const block = seedParagraph(pipeline, [
      { entity: jane, type: 'mention' },
      { text: 'Hello', type: 'text' },
    ])
    const [mention, helloNode] = block.content
    const hello = requireText(helloNode, 'Expected Hello')
    if (!mention || !isMentionNode(mention)) {
      throw new Error('Expected a mention')
    }

    expect(
      pipeline.deleteInlineNode(
        { blockId: block.id, nodeId: hello.id },
        'user',
      ),
    ).toBe(true)

    const after = firstInlineBlock(pipeline.context)
    expect(after.content).toHaveLength(2)
    const [kept, runway] = after.content
    if (!kept || !isMentionNode(kept)) {
      throw new Error('Expected the mention to remain')
    }
    const empty = requireText(runway, 'Expected a caret runway')
    expect(kept.id).toBe(mention.id)
    expect(empty.text).toBe('')
    expect(requireCursor(pipeline.context)).toEqual({
      blockId: block.id,
      nodeId: empty.id,
      offset: 0,
    })
  })

  test('keeps a mention and line break, and restores a runway after the break', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const block = seedParagraph(pipeline, [
      { entity: jane, type: 'mention' },
      { type: 'line_break' },
      { text: 'Hello', type: 'text' },
    ])
    const [_mention, _break, helloNode] = block.content
    const hello = requireText(helloNode, 'Expected Hello')

    expect(
      pipeline.deleteInlineNode(
        { blockId: block.id, nodeId: hello.id },
        'user',
      ),
    ).toBe(true)

    const after = firstInlineBlock(pipeline.context)
    expect(after.content).toHaveLength(3)
    const [mention, lineBreak, runway] = after.content
    if (!mention || !isMentionNode(mention)) {
      throw new Error('Expected the mention to remain')
    }
    if (!lineBreak || !isLineBreakNode(lineBreak)) {
      throw new Error('Expected the line break to remain')
    }
    const empty = requireText(runway, 'Expected a caret runway')
    expect(empty.text).toBe('')
    expect(requireCursor(pipeline.context).nodeId).toBe(empty.id)
  })

  test('restores an empty text runway after a line break when text remains', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const block = seedParagraph(pipeline, [
      { text: 'Hello', type: 'text' },
      { type: 'line_break' },
      { text: 'World', type: 'text' },
    ])
    const [_hello, _break, worldNode] = block.content
    const world = requireText(worldNode, 'Expected World')

    expect(
      pipeline.deleteInlineNode(
        { blockId: block.id, nodeId: world.id },
        'user',
      ),
    ).toBe(true)

    const after = firstInlineBlock(pipeline.context)
    expect(after.content).toHaveLength(3)
    const [hello, lineBreak, runway] = after.content
    const helloNode = requireText(hello, 'Expected Hello to remain')
    if (!lineBreak || !isLineBreakNode(lineBreak)) {
      throw new Error('Expected the line break to remain')
    }
    const empty = requireText(runway, 'Expected a caret runway')
    expect(helloNode.text).toBe('Hello')
    expect(empty.text).toBe('')
    expect(requireCursor(pipeline.context)).toEqual({
      blockId: block.id,
      nodeId: empty.id,
      offset: 0,
    })
  })

  test('does not insert a runway when the next sibling is already editable text', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const block = seedParagraph(pipeline, [
      { text: 'Hello', type: 'text' },
      { type: 'line_break' },
      { text: 'gone', type: 'text' },
      { text: 'World', type: 'text' },
    ])
    const [_hello, _break, goneNode, worldNode] = block.content
    const gone = requireText(goneNode, 'Expected gone')
    const world = requireText(worldNode, 'Expected World')

    expect(
      pipeline.deleteInlineNode({ blockId: block.id, nodeId: gone.id }, 'user'),
    ).toBe(true)

    const after = firstInlineBlock(pipeline.context)
    expect(after.content).toHaveLength(3)
    const [hello, lineBreak, next] = after.content
    requireText(hello, 'Expected Hello')
    if (!lineBreak || !isLineBreakNode(lineBreak)) {
      throw new Error('Expected the line break to remain')
    }
    const worldAfter = requireText(next, 'Expected World to remain')
    expect(worldAfter.id).toBe(world.id)
    expect(worldAfter.text).toBe('World')
    expect(requireCursor(pipeline.context)).toEqual({
      blockId: block.id,
      nodeId: world.id,
      offset: 0,
    })
  })

  test('inserts a runway between two mentions', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const block = seedParagraph(pipeline, [
      { entity: jane, type: 'mention' },
      { text: 'and', type: 'text' },
      { entity: john, type: 'mention' },
    ])
    const [janeNode, andNode, johnNode] = block.content
    const and = requireText(andNode, 'Expected and')
    if (
      !janeNode ||
      !isMentionNode(janeNode) ||
      !johnNode ||
      !isMentionNode(johnNode)
    ) {
      throw new Error('Expected two mentions')
    }

    expect(
      pipeline.deleteInlineNode({ blockId: block.id, nodeId: and.id }, 'user'),
    ).toBe(true)

    const after = firstInlineBlock(pipeline.context)
    expect(after.content).toHaveLength(4)
    const [left, between, right, trailing] = after.content
    if (!left || !isMentionNode(left) || !right || !isMentionNode(right)) {
      throw new Error('Expected both mentions to remain')
    }
    const empty = requireText(
      between,
      'Expected a caret runway between mentions',
    )
    const afterLast = requireText(
      trailing,
      'Expected a caret runway after the last mention',
    )
    expect(left.id).toBe(janeNode.id)
    expect(right.id).toBe(johnNode.id)
    expect(empty.text).toBe('')
    expect(afterLast.text).toBe('')
    expect(requireCursor(pipeline.context).nodeId).toBe(empty.id)
  })

  test('keeps whitespace-only text as content', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const block = seedParagraph(pipeline, [
      { text: ' ', type: 'text' },
      { text: 'x', type: 'text' },
    ])
    const [spaceNode, extraNode] = block.content
    const space = requireText(spaceNode, 'Expected a space')
    const extra = requireText(extraNode, 'Expected trailing text')

    expect(
      pipeline.deleteInlineNode(
        { blockId: block.id, nodeId: extra.id },
        'user',
      ),
    ).toBe(true)

    const after = firstInlineBlock(pipeline.context)
    expect(after.content).toHaveLength(1)
    const [kept] = after.content
    const spaceAfter = requireText(kept, 'Expected the space to remain')
    expect(spaceAfter.id).toBe(space.id)
    expect(spaceAfter.text).toBe(' ')
    expect(isCanonicalEmptyInlineContent(after.content)).toBe(false)
  })

  test('joins adjacent text after deleting a mention between them', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const block = seedParagraph(pipeline, [
      { text: 'Hello', type: 'text' },
      { entity: jane, type: 'mention' },
      { text: 'World', type: 'text' },
    ])
    const [helloNode, mention] = block.content
    const hello = requireText(helloNode, 'Expected Hello')
    if (!mention || !isMentionNode(mention)) {
      throw new Error('Expected a mention')
    }
    const before = snapshot(pipeline.context)

    expect(
      pipeline.deleteInlineNode(
        { blockId: block.id, nodeId: mention.id },
        'user',
      ),
    ).toBe(true)

    const after = firstInlineBlock(pipeline.context)
    expect(after.content).toHaveLength(1)
    const [joined] = after.content
    const joinedText = requireText(joined, 'Expected joined text')
    expect(joinedText.id).toBe(hello.id)
    expect(joinedText.text).toBe('HelloWorld')
    expect(requireCursor(pipeline.context)).toEqual({
      blockId: block.id,
      nodeId: hello.id,
      offset: 5,
    })
    assertUndoRedo(pipeline, before)
  })

  test('does not join adjacent text when marks differ', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const block = seedParagraph(pipeline, [
      { text: 'Hello', type: 'text' },
      { entity: jane, type: 'mention' },
      { marks: { bold: true }, text: 'World', type: 'text' },
    ])
    const [, mention] = block.content
    if (!mention || !isMentionNode(mention)) {
      throw new Error('Expected a mention')
    }

    expect(
      pipeline.deleteInlineNode(
        { blockId: block.id, nodeId: mention.id },
        'user',
      ),
    ).toBe(true)

    const after = firstInlineBlock(pipeline.context)
    expect(after.content).toHaveLength(2)
    const [helloNode, worldNode] = after.content
    const hello = requireText(helloNode, 'Expected Hello')
    const world = requireText(worldNode, 'Expected World')
    expect(hello.text).toBe('Hello')
    expect(world.text).toBe('World')
    expect(isMarkEnabled(world.marks, 'bold')).toBe(true)
  })

  test('keeps an empty text runway beside a remaining mention', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const block = seedParagraph(pipeline, [
      { text: '', type: 'text' },
      { entity: jane, type: 'mention' },
    ])
    const [emptyNode, mention] = block.content
    const empty = requireText(emptyNode, 'Expected empty text')
    if (!mention || !isMentionNode(mention)) {
      throw new Error('Expected a mention')
    }

    expect(
      pipeline.deleteInlineNode(
        { blockId: block.id, nodeId: empty.id },
        'user',
      ),
    ).toBe(true)

    const after = firstInlineBlock(pipeline.context)
    expect(after.content).toHaveLength(2)
    const [kept, runway] = after.content
    if (!kept || !isMentionNode(kept)) {
      throw new Error('Expected the mention to remain')
    }
    requireText(runway, 'Expected a caret runway after the mention')
    expect(kept.id).toBe(mention.id)
  })
})
