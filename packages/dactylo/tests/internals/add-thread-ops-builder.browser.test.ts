import { describe, expect, test } from 'vitest'

import { AddThreadOpsBuilder } from '../../src/internals/add-thread-ops-builder'
import { createParagraphBlock } from '../../src/internals/blocks'
import type { BlockWithInlineContent } from '../../src/internals/blocks'
import {
  collectCommentableSpansInRange,
  collectTextSpansInRange,
  getBlockWithInlineContent,
  putBlock,
} from '../../src/internals/document'
import { createEditorContext } from '../../src/internals/editor-context'
import type { EditorContext } from '../../src/internals/editor-context'
import {
  createLineBreakNode,
  createLinkNode,
  createMentionNode,
  createTextNode,
  isCommentableInlineNode,
  isLineBreakNode,
  isLinkNode,
  isMentionNode,
  isTextNode,
} from '../../src/internals/nodes'
import type { InlineNode } from '../../src/internals/nodes'
import { applyOp, validateOp } from '../../src/internals/operations-runtime'
import { makeInitialPosition } from '../../src/internals/position'
import { createCursor, createRange } from '../../src/internals/selection'
import {
  assertUndoRedo,
  focus,
  makePipeline,
  nthInlineBlock,
  selectRange,
  snapshot,
} from '../utils/pipeline'

const THREAD = { data: { pending: true }, id: 'thread-1' }
const STAMPED = { data: { pending: true }, id: 'thread-1', resolved: false }
const LINK_URL = { href: 'https://example.com', title: 'Example' } as const

const builder = new AddThreadOpsBuilder()

function contextWithContent(content: InlineNode[]): {
  block: BlockWithInlineContent
  context: EditorContext
} {
  const context = createEditorContext()
  const block = createParagraphBlock({
    content,
    posKey: makeInitialPosition(),
  })

  return {
    block,
    context: {
      ...context,
      state: putBlock(context.state, block),
    },
  }
}

function applyOps(
  context: EditorContext,
  ops: readonly Parameters<typeof applyOp>[1][],
): EditorContext {
  let next = context
  for (const op of ops) {
    validateOp(next, op)
    next = applyOp(next, op)
  }
  return next
}

function mention(name: string) {
  return createMentionNode({
    entity: { data: { name }, id: name },
  })
}

function link(text: string) {
  return createLinkNode({
    text,
    url: LINK_URL,
  })
}

describe('collectCommentableSpansInRange', () => {
  test('includes mentions that collectTextSpansInRange skips', () => {
    const hello = createTextNode({ text: 'hello' })
    const jane = mention('jane')
    const world = createTextNode({ text: 'world' })
    const { block, context } = contextWithContent([hello, jane, world])

    const range = createRange(
      { blockId: block.id, nodeId: hello.id, offset: 0 },
      { blockId: block.id, nodeId: world.id, offset: world.text.length },
    )

    expect(collectTextSpansInRange(context.state, range)).toEqual([
      { blockId: block.id, from: 0, nodeId: hello.id, to: hello.text.length },
      { blockId: block.id, from: 0, nodeId: world.id, to: world.text.length },
    ])
    expect(collectCommentableSpansInRange(context.state, range)).toEqual([
      { blockId: block.id, from: 0, nodeId: hello.id, to: hello.text.length },
      { blockId: block.id, from: 0, nodeId: jane.id, to: 0 },
      { blockId: block.id, from: 0, nodeId: world.id, to: world.text.length },
    ])
  })

  test('includes links and mentions, skips line breaks', () => {
    const hello = createTextNode({ text: 'hello' })
    const jane = mention('jane')
    const br = createLineBreakNode()
    const docs = link('docs')
    const world = createTextNode({ text: 'world' })
    const { block, context } = contextWithContent([
      hello,
      jane,
      br,
      docs,
      world,
    ])

    const range = createRange(
      { blockId: block.id, nodeId: hello.id, offset: 0 },
      { blockId: block.id, nodeId: world.id, offset: world.text.length },
    )

    expect(collectTextSpansInRange(context.state, range)).toEqual([
      { blockId: block.id, from: 0, nodeId: hello.id, to: hello.text.length },
      { blockId: block.id, from: 0, nodeId: docs.id, to: docs.text.length },
      { blockId: block.id, from: 0, nodeId: world.id, to: world.text.length },
    ])
    expect(collectCommentableSpansInRange(context.state, range)).toEqual([
      { blockId: block.id, from: 0, nodeId: hello.id, to: hello.text.length },
      { blockId: block.id, from: 0, nodeId: jane.id, to: 0 },
      { blockId: block.id, from: 0, nodeId: docs.id, to: docs.text.length },
      { blockId: block.id, from: 0, nodeId: world.id, to: world.text.length },
    ])
  })
})

describe('AddThreadOpsBuilder', () => {
  test('a caret is a no-op', () => {
    const hello = createTextNode({ text: 'hello' })
    const { block, context } = contextWithContent([hello])

    const intent = builder.build(
      {
        ...context,
        selection: createCursor({
          blockId: block.id,
          nodeId: hello.id,
          offset: 2,
        }),
      },
      { thread: THREAD },
    )

    expect(intent).toBeNull()
  })

  test('explicit mention target stamps the whole mention', () => {
    const jane = mention('jane')
    const { block, context } = contextWithContent([jane])

    const intent = builder.build(context, {
      blockId: block.id,
      from: 0,
      nodeId: jane.id,
      thread: THREAD,
      to: 0,
    })
    if (!intent) {
      throw new Error('Expected ops for an explicit mention target')
    }

    expect(intent.label).toBe('on-node')
    expect(intent.skipHistory).toBeUndefined()

    const applied = applyOps(context, intent.ops)
    const { content } = getBlockWithInlineContent(applied.state, block.id)
    const [node] = content
    if (!node || !isMentionNode(node)) {
      throw new Error('Expected the mention to remain')
    }

    expect(node.id).toBe(jane.id)
    expect(node.threads).toEqual([STAMPED])
  })

  test('explicit whole link target stamps the link and keeps the url', () => {
    const docs = link('docs')
    const { block, context } = contextWithContent([docs])

    const intent = builder.build(context, {
      blockId: block.id,
      from: 0,
      nodeId: docs.id,
      thread: THREAD,
      to: docs.text.length,
    })
    if (!intent) {
      throw new Error('Expected ops for an explicit link target')
    }

    const applied = applyOps(context, intent.ops)
    const { content } = getBlockWithInlineContent(applied.state, block.id)
    const [node] = content
    if (!node || !isLinkNode(node)) {
      throw new Error('Expected the link to remain')
    }

    expect(node.id).toBe(docs.id)
    expect(node.url).toEqual(docs.url)
    expect(node.threads).toEqual([STAMPED])
  })

  test('a partial link slice splits and stamps only the middle', () => {
    const docs = link('Hello World')
    const { block, context } = contextWithContent([docs])

    const intent = builder.build(context, {
      blockId: block.id,
      from: 3,
      nodeId: docs.id,
      thread: THREAD,
      to: 8,
    })
    if (!intent) {
      throw new Error('Expected ops for a partial link slice')
    }

    const applied = applyOps(context, intent.ops)
    const { content } = getBlockWithInlineContent(applied.state, block.id)
    expect(content).toHaveLength(3)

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

    expect(prefix.text).toBe('Hel')
    expect(middle.text).toBe('lo Wo')
    expect(suffix.text).toBe('rld')
    expect(prefix.url).toEqual(docs.url)
    expect(middle.url).toEqual(docs.url)
    expect(suffix.url).toEqual(docs.url)
    expect(prefix.threads).toEqual([])
    expect(middle.threads).toEqual([STAMPED])
    expect(suffix.threads).toEqual([])
  })

  test('a leading slice splits and stamps only the head', () => {
    const hello = createTextNode({ text: 'hello world' })
    const { block, context } = contextWithContent([hello])

    const intent = builder.build(context, {
      blockId: block.id,
      from: 0,
      nodeId: hello.id,
      thread: THREAD,
      to: 5,
    })
    if (!intent) {
      throw new Error('Expected ops for a leading slice')
    }

    const applied = applyOps(context, intent.ops)
    const { content } = getBlockWithInlineContent(applied.state, block.id)
    expect(content).toHaveLength(2)

    const [head, tail] = content
    if (!head || !tail || !isTextNode(head) || !isTextNode(tail)) {
      throw new Error('Expected a two-way text split')
    }

    expect(head.id).toBe(hello.id)
    expect(head.text).toBe('hello')
    expect(tail.text).toBe(' world')
    expect(head.threads).toEqual([STAMPED])
    expect(tail.threads).toEqual([])
  })

  test('a range over text, a mention, and more text stamps the mention too', () => {
    const hello = createTextNode({ text: 'hello' })
    const jane = mention('jane')
    const world = createTextNode({ text: 'world' })
    const { block, context } = contextWithContent([hello, jane, world])

    const intent = builder.build(context, {
      at: createRange(
        { blockId: block.id, nodeId: hello.id, offset: 0 },
        { blockId: block.id, nodeId: world.id, offset: world.text.length },
      ),
      thread: THREAD,
    })
    if (!intent) {
      throw new Error('Expected ops for a commentable range')
    }

    expect(intent.label).toBe('on-selection')

    const applied = applyOps(context, intent.ops)
    const { content } = getBlockWithInlineContent(applied.state, block.id)
    expect(content).toHaveLength(3)

    for (const node of content) {
      if (!isCommentableInlineNode(node)) {
        throw new Error('Expected commentable nodes')
      }
      expect(node.threads).toEqual([STAMPED])
    }

    const [, mentionAfter] = content
    if (!mentionAfter || !isMentionNode(mentionAfter)) {
      throw new Error('Expected the mention in the middle')
    }
    expect(mentionAfter.id).toBe(jane.id)
  })

  test('a range over text, a mention, a link, and more text stamps every commentable node', () => {
    const hello = createTextNode({ text: 'hello' })
    const jane = mention('jane')
    const br = createLineBreakNode()
    const docs = link('docs')
    const world = createTextNode({ text: 'world' })
    const { block, context } = contextWithContent([
      hello,
      jane,
      br,
      docs,
      world,
    ])

    const intent = builder.build(context, {
      at: createRange(
        { blockId: block.id, nodeId: hello.id, offset: 0 },
        { blockId: block.id, nodeId: world.id, offset: world.text.length },
      ),
      thread: THREAD,
    })
    if (!intent) {
      throw new Error('Expected ops for a mixed commentable range')
    }

    const applied = applyOps(context, intent.ops)
    const { content } = getBlockWithInlineContent(applied.state, block.id)
    expect(content).toHaveLength(5)

    const [helloAfter, mentionAfter, breakAfter, linkAfter, worldAfter] =
      content
    if (
      !helloAfter ||
      !mentionAfter ||
      !breakAfter ||
      !linkAfter ||
      !worldAfter ||
      !isTextNode(helloAfter) ||
      !isMentionNode(mentionAfter) ||
      !isLineBreakNode(breakAfter) ||
      !isLinkNode(linkAfter) ||
      !isTextNode(worldAfter)
    ) {
      throw new Error('Expected text / mention / break / link / text')
    }

    expect(helloAfter.threads).toEqual([STAMPED])
    expect(mentionAfter.id).toBe(jane.id)
    expect(mentionAfter.threads).toEqual([STAMPED])
    expect(linkAfter.id).toBe(docs.id)
    expect(linkAfter.url).toEqual(docs.url)
    expect(linkAfter.threads).toEqual([STAMPED])
    expect(worldAfter.threads).toEqual([STAMPED])
  })

  test('a partial text slice splits and stamps only the middle', () => {
    const hello = createTextNode({ text: 'Hello World' })
    const { block, context } = contextWithContent([hello])

    const intent = builder.build(context, {
      blockId: block.id,
      from: 3,
      nodeId: hello.id,
      thread: THREAD,
      to: 8,
    })
    if (!intent) {
      throw new Error('Expected ops for a partial slice')
    }

    const applied = applyOps(context, intent.ops)
    const { content } = getBlockWithInlineContent(applied.state, block.id)
    expect(content).toHaveLength(3)

    const [prefix, middle, suffix] = content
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
    expect(prefix.threads).toEqual([])
    expect(middle.threads).toEqual([STAMPED])
    expect(suffix.threads).toEqual([])

    const { selection } = applied
    if (selection?.__type !== 'range') {
      throw new Error('Expected the stamped run to stay selected')
    }
    expect(selection.anchor.nodeId).toBe(middle.id)
    expect(selection.anchor.offset).toBe(0)
    expect(selection.focus.nodeId).toBe(middle.id)
    expect(selection.focus.offset).toBe(middle.text.length)
  })

  test('pushToHistory false skips history', () => {
    const hello = createTextNode({ text: 'hello' })
    const { block, context } = contextWithContent([hello])

    const intent = builder.build(context, {
      blockId: block.id,
      from: 0,
      nodeId: hello.id,
      pushToHistory: false,
      thread: THREAD,
      to: hello.text.length,
    })
    if (!intent) {
      throw new Error('Expected ops')
    }

    expect(intent.skipHistory).toBe(true)
  })
})

describe('TransactionPipeline addThread', () => {
  test('a caret is a no-op', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const before = snapshot(pipeline.context)

    expect(pipeline.addThread({ thread: THREAD }, 'user')).toEqual([])
    expect(snapshot(pipeline.context)).toEqual(before)
  })

  test('returns the mention id for an explicit mention target', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)

    const blockId = pipeline.insertBlock(
      {
        spec: {
          content: [
            {
              entity: { data: { name: 'jane' }, id: 'jane' },
              type: 'mention',
            },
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
    const [jane] = block.content
    if (!jane || !isMentionNode(jane)) {
      throw new Error('Expected a mention')
    }

    const ids = pipeline.addThread(
      {
        blockId,
        from: 0,
        nodeId: jane.id,
        thread: THREAD,
        to: 0,
      },
      'user',
    )

    const [after] = nthInlineBlock(pipeline.context, 1).content
    if (!after || !isMentionNode(after)) {
      throw new Error('Expected the mention to remain')
    }

    expect(ids).toEqual([jane.id])
    expect(after.threads).toEqual([STAMPED])
  })

  test('keeps the selection for an explicit mention target', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)

    const blockId = pipeline.insertBlock(
      {
        spec: {
          content: [
            {
              entity: { data: { name: 'jane' }, id: 'jane' },
              type: 'mention',
            },
          ],
          type: 'paragraph',
        },
      },
      'user',
    )
    if (!blockId) {
      throw new Error('Expected an inserted paragraph')
    }

    const [jane] = nthInlineBlock(pipeline.context, 1).content
    if (!jane || !isMentionNode(jane)) {
      throw new Error('Expected a mention')
    }

    const before = pipeline.context.selection
    pipeline.addThread(
      {
        blockId,
        from: 0,
        nodeId: jane.id,
        thread: THREAD,
        to: 0,
      },
      'user',
    )

    expect(pipeline.context.selection).toEqual(before)
  })

  test('returns the link middle id for a partial link slice', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)

    const blockId = pipeline.insertBlock(
      {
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
      },
      'user',
    )
    if (!blockId) {
      throw new Error('Expected an inserted paragraph')
    }

    const [docs] = nthInlineBlock(pipeline.context, 1).content
    if (!docs || !isLinkNode(docs)) {
      throw new Error('Expected a link')
    }

    const ids = pipeline.addThread(
      {
        blockId,
        from: 3,
        nodeId: docs.id,
        thread: THREAD,
        to: 8,
      },
      'user',
    )

    const { content } = nthInlineBlock(pipeline.context, 1)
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
    expect(prefix.text).toBe('Hel')
    expect(middle.text).toBe('lo Wo')
    expect(suffix.text).toBe('rld')
    expect(prefix.url).toEqual(docs.url)
    expect(middle.url).toEqual(docs.url)
    expect(suffix.url).toEqual(docs.url)
    expect(prefix.threads).toEqual([])
    expect(middle.threads).toEqual([STAMPED])
    expect(suffix.threads).toEqual([])
  })

  test('a range over text, a mention, and a link returns every stamped id', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)

    const blockId = pipeline.insertBlock(
      {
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
      },
      'user',
    )
    if (!blockId) {
      throw new Error('Expected an inserted paragraph')
    }

    const block = nthInlineBlock(pipeline.context, 1)
    const [hello, jane, docs, world] = block.content
    if (!hello || !jane || !docs || !world) {
      throw new Error('Expected hello / mention / link / world')
    }

    selectRange(
      pipeline,
      { blockId, nodeId: hello.id, offset: 0 },
      {
        blockId,
        nodeId: world.id,
        offset: world.__type === 'text' ? world.text.length : 0,
      },
    )
    const before = snapshot(pipeline.context)

    const ids = pipeline.addThread({ thread: THREAD }, 'user')

    const after = nthInlineBlock(pipeline.context, 1)
    const [helloAfter, mentionAfter, linkAfter, worldAfter] = after.content
    if (
      !helloAfter ||
      !mentionAfter ||
      !linkAfter ||
      !worldAfter ||
      !isTextNode(helloAfter) ||
      !isMentionNode(mentionAfter) ||
      !isLinkNode(linkAfter) ||
      !isTextNode(worldAfter)
    ) {
      throw new Error('Expected text / mention / link / text')
    }

    expect(ids).toEqual([
      helloAfter.id,
      mentionAfter.id,
      linkAfter.id,
      worldAfter.id,
    ])
    expect(mentionAfter.id).toBe(jane.id)
    expect(linkAfter.id).toBe(docs.id)
    expect(helloAfter.threads).toEqual([STAMPED])
    expect(mentionAfter.threads).toEqual([STAMPED])
    expect(linkAfter.threads).toEqual([STAMPED])
    expect(worldAfter.threads).toEqual([STAMPED])

    assertUndoRedo(pipeline, before)
  })
})
