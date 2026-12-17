import { describe, expect, test } from 'vitest'

import type { BlockId } from '../../src/internals/blocks'
import type { InlineNodeJsonInput } from '../../src/internals/document-json-input'
import {
  generateNodeId,
  isLineBreakNode,
  isLinkNode,
  isMentionNode,
  isTextNode,
} from '../../src/internals/inline-nodes'
import type { InlineNode } from '../../src/internals/inline-nodes'
import { cursorAtBlockEnd } from '../../src/internals/selection'
import {
  assertUndoRedo,
  firstInlineBlock,
  focus,
  makePipeline,
  requireCursor,
  selectOffsetsInCurrentNode,
  setCursor,
  snapshot,
} from '../utils/pipeline'

const jane = { data: { name: 'jane' }, id: 'jane' }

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

describe('TransactionPipeline insertInlineNode', () => {
  test('returns null when the block or node is missing', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const block = firstInlineBlock(pipeline.context)
    const [node] = block.content
    if (!node) {
      throw new Error('Expected the empty text node')
    }
    const before = snapshot(pipeline.context)
    const spec = { text: 'Hi', type: 'text' as const }

    expect(
      pipeline.insertInlineNode(
        { blockId: 'bl_missing' as BlockId, nodeId: node.id, offset: 0, spec },
        'user',
      ),
    ).toBeNull()
    expect(
      pipeline.insertInlineNode(
        { blockId: block.id, nodeId: generateNodeId(), offset: 0, spec },
        'user',
      ),
    ).toBeNull()
    expect(snapshot(pipeline.context)).toEqual(before)
  })

  test('returns null for a divider', () => {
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
      pipeline.insertInlineNode(
        {
          blockId: dividerId,
          nodeId: node.id,
          offset: 0,
          spec: { text: 'Hi', type: 'text' },
        },
        'user',
      ),
    ).toBeNull()
    expect(snapshot(pipeline.context)).toEqual(before)
  })

  test('returns null without a selection', () => {
    const pipeline = makePipeline({ markdown: false })
    const before = snapshot(pipeline.context)

    expect(
      pipeline.insertInlineNode({ spec: { text: 'Hi', type: 'text' } }, 'user'),
    ).toBeNull()
    expect(snapshot(pipeline.context)).toEqual(before)
  })

  test('returns null for an out-of-range offset', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const block = seedParagraph(pipeline, [{ text: 'Hello', type: 'text' }])
    const [hello] = block.content
    const helloNode = requireText(hello, 'Expected Hello')
    const before = snapshot(pipeline.context)

    expect(
      pipeline.insertInlineNode(
        {
          blockId: block.id,
          nodeId: helloNode.id,
          offset: 9,
          spec: { text: 'X', type: 'text' },
        },
        'user',
      ),
    ).toBeNull()
    expect(snapshot(pipeline.context)).toEqual(before)
  })

  test('returns null for a non-editable target', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const block = seedParagraph(pipeline, [
      { entity: jane, type: 'mention' },
      { text: 'Hello', type: 'text' },
    ])
    const [mention] = block.content
    if (!mention || !isMentionNode(mention)) {
      throw new Error('Expected a mention')
    }
    const before = snapshot(pipeline.context)

    expect(
      pipeline.insertInlineNode(
        {
          blockId: block.id,
          nodeId: mention.id,
          offset: 0,
          spec: { text: 'X', type: 'text' },
        },
        'user',
      ),
    ).toBeNull()
    expect(snapshot(pipeline.context)).toEqual(before)
  })

  test('inserts a mention at the caret and adds an empty text runway', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const block = seedParagraph(pipeline, [{ text: 'Hello', type: 'text' }])
    const [hello] = block.content
    const helloNode = requireText(hello, 'Expected Hello')
    const before = snapshot(pipeline.context)

    const nodeId = pipeline.insertInlineNode(
      {
        spec: { entity: jane, type: 'mention' },
      },
      'user',
    )
    if (!nodeId) {
      throw new Error('Expected an inserted mention')
    }

    const after = firstInlineBlock(pipeline.context)
    expect(after.content).toHaveLength(3)
    const [kept, mention, runway] = after.content
    requireText(kept, 'Expected Hello to remain')
    if (!mention || !isMentionNode(mention)) {
      throw new Error('Expected the inserted mention')
    }
    const empty = requireText(runway, 'Expected a caret runway')
    expect(kept?.id).toBe(helloNode.id)
    expect(mention.id).toBe(nodeId)
    expect(empty.text).toBe('')
    expect(requireCursor(pipeline.context)).toEqual({
      blockId: block.id,
      nodeId: empty.id,
      offset: 0,
    })
    assertUndoRedo(pipeline, before)
  })

  test('inserts a line break at the caret and adds an empty text runway', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    seedParagraph(pipeline, [{ text: 'Hello', type: 'text' }])
    const before = snapshot(pipeline.context)

    const nodeId = pipeline.insertInlineNode(
      { spec: { type: 'line_break' } },
      'user',
    )
    if (!nodeId) {
      throw new Error('Expected an inserted line break')
    }

    const after = firstInlineBlock(pipeline.context)
    expect(after.content).toHaveLength(3)
    const [_hello, lineBreak, runway] = after.content
    if (!lineBreak || !isLineBreakNode(lineBreak)) {
      throw new Error('Expected the inserted line break')
    }
    const empty = requireText(runway, 'Expected a caret runway')
    expect(lineBreak.id).toBe(nodeId)
    expect(empty.text).toBe('')
    expect(requireCursor(pipeline.context)).toEqual({
      blockId: after.id,
      nodeId: empty.id,
      offset: 0,
    })
    assertUndoRedo(pipeline, before)
  })

  test('does not insert a runway when the next sibling is already editable text', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const block = seedParagraph(pipeline, [
      { text: 'Hello', type: 'text' },
      { text: 'World', type: 'text' },
    ])
    const [hello, world] = block.content
    const helloNode = requireText(hello, 'Expected Hello')
    const worldNode = requireText(world, 'Expected World')
    setCursor(pipeline, {
      blockId: block.id,
      nodeId: helloNode.id,
      offset: helloNode.text.length,
    })

    const nodeId = pipeline.insertInlineNode(
      { spec: { entity: jane, type: 'mention' } },
      'user',
    )
    if (!nodeId) {
      throw new Error('Expected an inserted mention')
    }

    const after = firstInlineBlock(pipeline.context)
    expect(after.content).toHaveLength(3)
    const [_kept, mention, next] = after.content
    if (!mention || !isMentionNode(mention)) {
      throw new Error('Expected the inserted mention')
    }
    requireText(next, 'Expected World to remain')
    expect(mention.id).toBe(nodeId)
    expect(next?.id).toBe(worldNode.id)
    expect(requireCursor(pipeline.context)).toEqual({
      blockId: block.id,
      nodeId: worldNode.id,
      offset: 0,
    })
  })

  test('inserts a mention into a sole empty placeholder and keeps the empty runway', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const block = firstInlineBlock(pipeline.context)
    const [placeholder] = block.content
    const empty = requireText(placeholder, 'Expected the empty placeholder')

    const nodeId = pipeline.insertInlineNode(
      { spec: { entity: jane, type: 'mention' } },
      'user',
    )
    if (!nodeId) {
      throw new Error('Expected an inserted mention')
    }

    const after = firstInlineBlock(pipeline.context)
    expect(after.content).toHaveLength(2)
    const [mention, runway] = after.content
    if (!mention || !isMentionNode(mention)) {
      throw new Error('Expected the inserted mention')
    }
    requireText(runway, 'Expected the placeholder runway')
    expect(mention.id).toBe(nodeId)
    expect(runway?.id).toBe(empty.id)
    expect(requireCursor(pipeline.context)).toEqual({
      blockId: block.id,
      nodeId: empty.id,
      offset: 0,
    })
  })

  test('replaces a sole empty placeholder when inserting text', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const block = firstInlineBlock(pipeline.context)
    const [placeholder] = block.content
    if (!placeholder) {
      throw new Error('Expected the empty placeholder')
    }

    const nodeId = pipeline.insertInlineNode(
      { spec: { text: 'Hello', type: 'text' } },
      'user',
    )
    if (!nodeId) {
      throw new Error('Expected an inserted text node')
    }

    const after = firstInlineBlock(pipeline.context)
    expect(after.content).toHaveLength(1)
    const [hello] = after.content
    const helloNode = requireText(hello, 'Expected Hello')
    expect(helloNode.id).toBe(nodeId)
    expect(helloNode.id).not.toBe(placeholder.id)
    expect(helloNode.text).toBe('Hello')
    expect(requireCursor(pipeline.context)).toEqual({
      blockId: block.id,
      nodeId: helloNode.id,
      offset: 5,
    })
  })

  test('splits the host when inserting text mid-node', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const block = seedParagraph(pipeline, [{ text: 'Hello', type: 'text' }])
    const [hello] = block.content
    const helloNode = requireText(hello, 'Expected Hello')
    setCursor(pipeline, {
      blockId: block.id,
      nodeId: helloNode.id,
      offset: 2,
    })

    const nodeId = pipeline.insertInlineNode(
      { spec: { text: 'X', type: 'text' } },
      'user',
    )
    if (!nodeId) {
      throw new Error('Expected an inserted text node')
    }

    const after = firstInlineBlock(pipeline.context)
    expect(after.content).toHaveLength(3)
    const [prefix, inserted, suffix] = after.content
    const prefixNode = requireText(prefix, 'Expected He')
    const insertedNode = requireText(inserted, 'Expected X')
    const suffixNode = requireText(suffix, 'Expected llo')
    expect(prefixNode.text).toBe('He')
    expect(insertedNode.id).toBe(nodeId)
    expect(insertedNode.text).toBe('X')
    expect(suffixNode.text).toBe('llo')
    expect(requireCursor(pipeline.context)).toEqual({
      blockId: block.id,
      nodeId: insertedNode.id,
      offset: 1,
    })
  })

  test('splits the host when inserting a link mid-node', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const block = seedParagraph(pipeline, [{ text: 'Hello', type: 'text' }])
    const [hello] = block.content
    const helloNode = requireText(hello, 'Expected Hello')
    setCursor(pipeline, {
      blockId: block.id,
      nodeId: helloNode.id,
      offset: 2,
    })

    const nodeId = pipeline.insertInlineNode(
      {
        spec: {
          text: 'docs',
          type: 'link',
          url: { href: 'https://example.com', title: '' },
        },
      },
      'user',
    )
    if (!nodeId) {
      throw new Error('Expected an inserted link')
    }

    const after = firstInlineBlock(pipeline.context)
    expect(after.content).toHaveLength(3)
    const [prefix, inserted, suffix] = after.content
    requireText(prefix, 'Expected He')
    if (!inserted || !isLinkNode(inserted)) {
      throw new Error('Expected the inserted link')
    }
    requireText(suffix, 'Expected llo')
    expect(inserted.id).toBe(nodeId)
    expect(inserted.text).toBe('docs')
    expect(inserted.url.href).toBe('https://example.com/')
    expect(requireCursor(pipeline.context)).toEqual({
      blockId: block.id,
      nodeId: inserted.id,
      offset: 4,
    })
  })

  test('deletes a same-node range then inserts a mention', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const block = seedParagraph(pipeline, [{ text: 'Hello', type: 'text' }])
    const [hello] = block.content
    const helloNode = requireText(hello, 'Expected Hello')
    setCursor(pipeline, {
      blockId: block.id,
      nodeId: helloNode.id,
      offset: helloNode.text.length,
    })
    selectOffsetsInCurrentNode(pipeline, 1, 4)

    const nodeId = pipeline.insertInlineNode(
      { spec: { entity: jane, type: 'mention' } },
      'user',
    )
    if (!nodeId) {
      throw new Error('Expected an inserted mention')
    }

    const after = firstInlineBlock(pipeline.context)
    expect(after.content).toHaveLength(3)
    const [prefix, mention, suffix] = after.content
    const prefixNode = requireText(prefix, 'Expected H')
    if (!mention || !isMentionNode(mention)) {
      throw new Error('Expected the inserted mention')
    }
    const suffixNode = requireText(suffix, 'Expected o')
    expect(prefixNode.text).toBe('H')
    expect(mention.id).toBe(nodeId)
    expect(suffixNode.text).toBe('o')
    expect(requireCursor(pipeline.context).nodeId).toBe(suffixNode.id)
  })
})
