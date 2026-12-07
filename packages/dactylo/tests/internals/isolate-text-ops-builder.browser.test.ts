import { describe, expect, test } from 'vitest'

import { isLinkNode, isTextNode } from '../../src/internals/inline-nodes'
import { isMarkEnabled } from '../../src/internals/marks'
import { createRange } from '../../src/internals/selection'
import {
  assertUndoRedo,
  endOfBlock,
  firstInlineBlock,
  focus,
  makePipeline,
  nthInlineBlock,
  requireCursor,
  selectOffsetsInCurrentNode,
  selectRange,
  snapshot,
  startOfBlock,
  typeLines,
  typeText,
} from '../utils/pipeline'

describe('TransactionPipeline isolate', () => {
  test('a caret with metadata is a no-op', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    typeText(pipeline, 'Hello')
    const before = snapshot(pipeline.context)

    const ids = pipeline.isolateText(
      { metadata: { value: { fontSize: 24 } } },
      'user',
    )

    expect(ids).toEqual([])
    expect(snapshot(pipeline.context)).toEqual(before)
  })

  test('isolating a mid-node range splits into three text nodes', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    typeText(pipeline, 'Hello World')
    selectOffsetsInCurrentNode(pipeline, 3, 8)

    const ids = pipeline.isolateText({}, 'user')

    const block = firstInlineBlock(pipeline.context)
    expect(block.content).toHaveLength(3)
    const [prefix, middle, suffix] = block.content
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

    expect(prefix.text).toBe('Hel')
    expect(middle.text).toBe('lo Wo')
    expect(suffix.text).toBe('rld')
    expect(ids).toEqual([middle.id])
    expect(prefix.marks).toEqual(middle.marks)
    expect(middle.marks).toEqual(suffix.marks)
    expect(prefix.metadata).toEqual(middle.metadata)
    expect(middle.metadata).toEqual(suffix.metadata)

    const { selection } = pipeline.context
    expect(selection?.__type).toBe('range')
    if (selection?.__type !== 'range') {
      throw new Error('Expected the isolated run to stay selected')
    }
    expect(selection.anchor.nodeId).toBe(middle.id)
    expect(selection.anchor.offset).toBe(0)
    expect(selection.focus.nodeId).toBe(middle.id)
    expect(selection.focus.offset).toBe(middle.text.length)
  })

  test('metadata lands only on the isolated middle', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    typeText(pipeline, 'Hello World')
    selectOffsetsInCurrentNode(pipeline, 3, 8)

    pipeline.isolateText({ metadata: { value: { fontSize: 24 } } }, 'user')

    const [prefix, middle, suffix] = firstInlineBlock(pipeline.context).content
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

    expect(middle.metadata).toEqual({ fontSize: 24 })
    expect(prefix.metadata).toEqual({})
    expect(suffix.metadata).toEqual({})
  })

  test('isolating a whole node with metadata keeps the id and merges the bag', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    typeText(pipeline, 'Hello World')
    const originalId = requireCursor(pipeline.context).nodeId
    selectOffsetsInCurrentNode(pipeline, 0, 11)

    const ids = pipeline.isolateText(
      { metadata: { value: { fontSize: 24 } } },
      'user',
    )

    const block = firstInlineBlock(pipeline.context)
    expect(block.content).toHaveLength(1)
    const [node] = block.content
    if (!node || !isTextNode(node)) {
      throw new Error('Expected the original text node')
    }
    expect(node.id).toBe(originalId)
    expect(ids).toEqual([originalId])
    expect(node.text).toBe('Hello World')
    expect(node.metadata).toEqual({ fontSize: 24 })
  })

  test('isolating a whole node without metadata is a no-op', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    typeText(pipeline, 'Hello World')
    selectOffsetsInCurrentNode(pipeline, 0, 11)
    const before = snapshot(pipeline.context)

    const ids = pipeline.isolateText({}, 'user')

    expect(ids).toEqual([])
    expect(snapshot(pipeline.context)).toEqual(before)
  })

  test('a range over text, a link, and more text skips the link', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)

    const blockId = pipeline.insertBlock(
      {
        spec: {
          content: [
            { text: 'hello', type: 'text' },
            {
              text: 'link',
              type: 'link',
              url: { href: 'https://example.com', title: '' },
            },
            { text: 'world', type: 'text' },
          ],
          type: 'paragraph',
        },
      },
      'user',
    )
    if (!blockId) {
      throw new Error('Expected an inserted paragraph')
    }

    const block = nthInlineBlock(pipeline.context, 1)
    const [hello, link, world] = block.content
    if (!hello || !link || !world) {
      throw new Error('Expected hello / link / world')
    }

    selectRange(
      pipeline,
      { blockId, nodeId: hello.id, offset: 0 },
      { blockId, nodeId: world.id, offset: world.__type === 'text' ? 5 : 0 },
    )

    const ids = pipeline.isolateText(
      { metadata: { value: { fontSize: 24 } } },
      'user',
    )

    const after = nthInlineBlock(pipeline.context, 1)
    expect(after.content).toHaveLength(3)
    const [helloAfter, linkAfter, worldAfter] = after.content
    if (
      !helloAfter ||
      !linkAfter ||
      !worldAfter ||
      !isTextNode(helloAfter) ||
      !isLinkNode(linkAfter) ||
      !isTextNode(worldAfter)
    ) {
      throw new Error('Expected text / link / text')
    }

    expect(ids).toEqual([helloAfter.id, worldAfter.id])
    expect(helloAfter.metadata).toEqual({ fontSize: 24 })
    expect(worldAfter.metadata).toEqual({ fontSize: 24 })
    expect(linkAfter.text).toBe('link')
    expect(linkAfter.url.href).toBe('https://example.com/')
  })

  test('isolating across two blocks is one undo step', () => {
    const pipeline = makePipeline({ markdown: false })
    typeLines(pipeline, ['Hi', 'Yo'])
    selectRange(
      pipeline,
      startOfBlock(nthInlineBlock(pipeline.context, 0)),
      endOfBlock(nthInlineBlock(pipeline.context, 1)),
    )
    const before = snapshot(pipeline.context)

    const ids = pipeline.isolateText(
      { metadata: { value: { fontSize: 24 } } },
      'user',
    )

    expect(ids).toHaveLength(2)
    for (const index of [0, 1]) {
      const [node] = nthInlineBlock(pipeline.context, index).content
      if (!node || !isTextNode(node)) {
        throw new Error('Expected a text node in each block')
      }
      expect(node.metadata).toEqual({ fontSize: 24 })
    }
    expect(pipeline.canUndo()).toBe(true)
    assertUndoRedo(pipeline, before)
  })

  test('undo/redo of a partial split round-trip', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    typeText(pipeline, 'Hello World')
    selectOffsetsInCurrentNode(pipeline, 3, 8)
    const before = snapshot(pipeline.context)

    pipeline.isolateText({ metadata: { value: { fontSize: 24 } } }, 'user')

    expect(firstInlineBlock(pipeline.context).content).toHaveLength(3)
    assertUndoRedo(pipeline, before)
  })

  test('toggling bold after isolate marks only the middle', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    typeText(pipeline, 'Hello World')
    selectOffsetsInCurrentNode(pipeline, 3, 8)

    pipeline.isolateText({}, 'user')
    pipeline.toggleMark('bold', 'user')

    const [prefix, middle, suffix] = firstInlineBlock(pipeline.context).content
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

    expect(isMarkEnabled(prefix.marks, 'bold')).toBe(false)
    expect(isMarkEnabled(middle.marks, 'bold')).toBe(true)
    expect(isMarkEnabled(suffix.marks, 'bold')).toBe(false)
  })

  test('explicit blockId and nodeId isolate a range without using the caret', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    typeText(pipeline, 'Hello World')
    const { blockId, nodeId } = requireCursor(pipeline.context)

    const ids = pipeline.isolateText(
      { blockId, from: 3, nodeId, to: 8 },
      'user',
    )

    const [prefix, middle, suffix] = firstInlineBlock(pipeline.context).content
    if (!prefix || !middle || !suffix || !isTextNode(middle)) {
      throw new Error('Expected a three-way text split')
    }
    expect(ids).toEqual([middle.id])
    expect(middle.text).toBe('lo Wo')

    const { selection } = pipeline.context
    expect(selection?.__type).toBe('range')
    if (selection?.__type !== 'range') {
      throw new Error('Expected the isolated run to stay selected')
    }
    expect(selection.anchor.nodeId).toBe(middle.id)
    expect(selection.anchor.offset).toBe(0)
    expect(selection.focus.nodeId).toBe(middle.id)
    expect(selection.focus.offset).toBe(middle.text.length)
  })

  test('isolating via at after blur selects the isolated middle', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    typeText(pipeline, 'Hello World')
    const cursor = requireCursor(pipeline.context)
    const at = createRange(
      { blockId: cursor.blockId, nodeId: cursor.nodeId, offset: 3 },
      { blockId: cursor.blockId, nodeId: cursor.nodeId, offset: 8 },
    )
    pipeline.clearSelection('user')

    pipeline.isolateText({ at }, 'user')

    const [prefix, middle, suffix] = firstInlineBlock(pipeline.context).content
    if (!prefix || !middle || !suffix || !isTextNode(middle)) {
      throw new Error('Expected a three-way text split')
    }

    const { selection } = pipeline.context
    expect(selection?.__type).toBe('range')
    if (selection?.__type !== 'range') {
      throw new Error('Expected the isolated run to stay selected')
    }
    expect(selection.anchor.nodeId).toBe(middle.id)
    expect(selection.anchor.offset).toBe(0)
    expect(selection.focus.nodeId).toBe(middle.id)
    expect(selection.focus.offset).toBe(middle.text.length)
  })

  test('isolating a prefix keeps the original id and selects that node', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    typeText(pipeline, 'Hello World')
    const originalId = requireCursor(pipeline.context).nodeId
    selectOffsetsInCurrentNode(pipeline, 0, 5)

    pipeline.isolateText({}, 'user')

    const [middle, suffix] = firstInlineBlock(pipeline.context).content
    if (!middle || !suffix || !isTextNode(middle) || !isTextNode(suffix)) {
      throw new Error('Expected a prefix split')
    }
    expect(middle.id).toBe(originalId)
    expect(middle.text).toBe('Hello')
    expect(suffix.text).toBe(' World')

    const { selection } = pipeline.context
    expect(selection?.__type).toBe('range')
    if (selection?.__type !== 'range') {
      throw new Error('Expected the isolated prefix to stay selected')
    }
    expect(selection.anchor.nodeId).toBe(middle.id)
    expect(selection.anchor.offset).toBe(0)
    expect(selection.focus.nodeId).toBe(middle.id)
    expect(selection.focus.offset).toBe(middle.text.length)
  })

  test('isolating a suffix selects the new middle, not the prefix', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    typeText(pipeline, 'Hello World')
    const originalId = requireCursor(pipeline.context).nodeId
    selectOffsetsInCurrentNode(pipeline, 6, 11)

    pipeline.isolateText({}, 'user')

    const [prefix, middle] = firstInlineBlock(pipeline.context).content
    if (!prefix || !middle || !isTextNode(prefix) || !isTextNode(middle)) {
      throw new Error('Expected a suffix split')
    }
    expect(prefix.id).toBe(originalId)
    expect(prefix.text).toBe('Hello ')
    expect(middle.text).toBe('World')

    const { selection } = pipeline.context
    expect(selection?.__type).toBe('range')
    if (selection?.__type !== 'range') {
      throw new Error('Expected the isolated suffix to stay selected')
    }
    expect(selection.anchor.nodeId).toBe(middle.id)
    expect(selection.anchor.offset).toBe(0)
    expect(selection.focus.nodeId).toBe(middle.id)
    expect(selection.focus.offset).toBe(middle.text.length)
  })
})
