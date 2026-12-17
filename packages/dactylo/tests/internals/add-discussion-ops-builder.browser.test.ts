import { describe, expect, test } from 'vitest'

import { AddDiscussionOpsBuilder } from '../../src/internals/add-discussion-ops-builder'
import { createParagraphBlock } from '../../src/internals/blocks'
import type { BlockWithInlineContent } from '../../src/internals/blocks'
import {
  collectDiscussableSpansInRange,
  collectTextSpansInRange,
  getBlockWithInlineContent,
  putBlock,
} from '../../src/internals/document'
import { createEditorContext } from '../../src/internals/editor-context'
import type { EditorContext } from '../../src/internals/editor-context'
import { DactyloError } from '../../src/internals/errors'
import { createInlineDiscussion } from '../../src/internals/inline-discussions'
import {
  createLineBreakNode,
  createLinkNode,
  createMentionNode,
  createTextNode,
  isDiscussableInlineNode,
  isLineBreakNode,
  isLinkNode,
  isMentionNode,
  isTextNode,
} from '../../src/internals/inline-nodes'
import type { InlineNode } from '../../src/internals/inline-nodes'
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

const DISCUSSION = { data: { pending: true }, id: 'discussions-1' }
const STAMPED = {
  createdAt: expect.any(Date),
  data: { pending: true },
  id: 'discussions-1',
  resolved: false,
  updatedAt: null,
}
const LINK_URL = { href: 'https://example.com', title: 'Example' } as const

const builder = new AddDiscussionOpsBuilder()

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

describe('collectDiscussableSpansInRange', () => {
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
    expect(collectDiscussableSpansInRange(context.state, range)).toEqual([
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
    expect(collectDiscussableSpansInRange(context.state, range)).toEqual([
      { blockId: block.id, from: 0, nodeId: hello.id, to: hello.text.length },
      { blockId: block.id, from: 0, nodeId: jane.id, to: 0 },
      { blockId: block.id, from: 0, nodeId: docs.id, to: docs.text.length },
      { blockId: block.id, from: 0, nodeId: world.id, to: world.text.length },
    ])
  })
})

describe('AddDiscussionOpsBuilder', () => {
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
      { discussion: DISCUSSION },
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
      discussion: DISCUSSION,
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
    expect(node.discussions).toEqual([STAMPED])
  })

  test('explicit whole link target stamps the link and keeps the url', () => {
    const docs = link('docs')
    const { block, context } = contextWithContent([docs])

    const intent = builder.build(context, {
      blockId: block.id,
      from: 0,
      nodeId: docs.id,
      discussion: DISCUSSION,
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
    expect(node.discussions).toEqual([STAMPED])
  })

  test('a partial link slice splits and stamps only the middle', () => {
    const docs = link('Hello World')
    const { block, context } = contextWithContent([docs])

    const intent = builder.build(context, {
      blockId: block.id,
      from: 3,
      nodeId: docs.id,
      discussion: DISCUSSION,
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
    expect(prefix.discussions).toEqual([])
    expect(middle.discussions).toEqual([STAMPED])
    expect(suffix.discussions).toEqual([])
  })

  test('a leading slice splits and stamps only the head', () => {
    const hello = createTextNode({ text: 'hello world' })
    const { block, context } = contextWithContent([hello])

    const intent = builder.build(context, {
      blockId: block.id,
      from: 0,
      nodeId: hello.id,
      discussion: DISCUSSION,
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
    expect(head.discussions).toEqual([STAMPED])
    expect(tail.discussions).toEqual([])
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
      discussion: DISCUSSION,
    })
    if (!intent) {
      throw new Error('Expected ops for a discussable range')
    }

    expect(intent.label).toBe('on-selection')

    const applied = applyOps(context, intent.ops)
    const { content } = getBlockWithInlineContent(applied.state, block.id)
    expect(content).toHaveLength(3)

    for (const node of content) {
      if (!isDiscussableInlineNode(node)) {
        throw new Error('Expected discussable nodes')
      }
      expect(node.discussions).toEqual([STAMPED])
    }

    const [, mentionAfter] = content
    if (!mentionAfter || !isMentionNode(mentionAfter)) {
      throw new Error('Expected the mention in the middle')
    }
    expect(mentionAfter.id).toBe(jane.id)
  })

  test('a range over text, a mention, a link, and more text stamps every discussable node', () => {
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
      discussion: DISCUSSION,
    })
    if (!intent) {
      throw new Error('Expected ops for a mixed discussable range')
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

    expect(helloAfter.discussions).toEqual([STAMPED])
    expect(mentionAfter.id).toBe(jane.id)
    expect(mentionAfter.discussions).toEqual([STAMPED])
    expect(linkAfter.id).toBe(docs.id)
    expect(linkAfter.url).toEqual(docs.url)
    expect(linkAfter.discussions).toEqual([STAMPED])
    expect(worldAfter.discussions).toEqual([STAMPED])
  })

  test('a partial text slice splits and stamps only the middle', () => {
    const hello = createTextNode({ text: 'Hello World' })
    const { block, context } = contextWithContent([hello])

    const intent = builder.build(context, {
      blockId: block.id,
      from: 3,
      nodeId: hello.id,
      discussion: DISCUSSION,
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
    expect(prefix.discussions).toEqual([])
    expect(middle.discussions).toEqual([STAMPED])
    expect(suffix.discussions).toEqual([])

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
      discussion: DISCUSSION,
      to: hello.text.length,
    })
    if (!intent) {
      throw new Error('Expected ops')
    }

    expect(intent.skipHistory).toBe(true)
  })

  test('throws when the discussion id already exists in the document', () => {
    const hello = createTextNode({
      discussions: [createInlineDiscussion(DISCUSSION)],
      text: 'hello',
    })
    const world = createTextNode({ text: 'world' })
    const { block, context } = contextWithContent([hello, world])
    const before = snapshot(context)

    try {
      builder.build(context, {
        blockId: block.id,
        from: 0,
        nodeId: world.id,
        discussion: DISCUSSION,
        to: world.text.length,
      })
    } catch (error) {
      expect(error).toBeInstanceOf(DactyloError)
      expect(error instanceof DactyloError ? error.code : undefined).toBe(
        'DISCUSSIONS_INVARIANT_VIOLATION',
      )
      expect(snapshot(context)).toEqual(before)
      return
    }

    expect.unreachable('Expected build to throw')
  })
})

describe('TransactionPipeline addDiscussion', () => {
  test('a caret is a no-op', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)
    const before = snapshot(pipeline.context)

    expect(pipeline.addDiscussion({ discussion: DISCUSSION }, 'user')).toEqual(
      [],
    )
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

    const ids = pipeline.addDiscussion(
      {
        blockId,
        from: 0,
        nodeId: jane.id,
        discussion: DISCUSSION,
        to: 0,
      },
      'user',
    )

    const [after] = nthInlineBlock(pipeline.context, 1).content
    if (!after || !isMentionNode(after)) {
      throw new Error('Expected the mention to remain')
    }

    expect(ids).toEqual([jane.id])
    expect(after.discussions).toEqual([STAMPED])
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
    pipeline.addDiscussion(
      {
        blockId,
        from: 0,
        nodeId: jane.id,
        discussion: DISCUSSION,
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

    const ids = pipeline.addDiscussion(
      {
        blockId,
        from: 3,
        nodeId: docs.id,
        discussion: DISCUSSION,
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
    expect(prefix.discussions).toEqual([])
    expect(middle.discussions).toEqual([STAMPED])
    expect(suffix.discussions).toEqual([])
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

    const ids = pipeline.addDiscussion({ discussion: DISCUSSION }, 'user')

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
    expect(helloAfter.discussions).toEqual([STAMPED])
    expect(mentionAfter.discussions).toEqual([STAMPED])
    expect(linkAfter.discussions).toEqual([STAMPED])
    expect(worldAfter.discussions).toEqual([STAMPED])

    assertUndoRedo(pipeline, before)
  })

  test('throws when the discussion id already exists in the document', () => {
    const pipeline = makePipeline({ markdown: false })
    focus(pipeline)

    const blockId = pipeline.insertBlock(
      {
        spec: {
          content: [
            { text: 'hello', type: 'text' },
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

    const [hello, world] = nthInlineBlock(pipeline.context, 1).content
    if (!hello || !world || !isTextNode(hello) || !isTextNode(world)) {
      throw new Error('Expected hello / world text nodes')
    }

    pipeline.addDiscussion(
      {
        blockId,
        from: 0,
        nodeId: hello.id,
        discussion: DISCUSSION,
        to: hello.text.length,
      },
      'user',
    )

    const before = snapshot(pipeline.context)

    try {
      pipeline.addDiscussion(
        {
          blockId,
          from: 0,
          nodeId: world.id,
          discussion: DISCUSSION,
          to: world.text.length,
        },
        'user',
      )
    } catch (error) {
      expect(error).toBeInstanceOf(DactyloError)
      expect(error instanceof DactyloError ? error.code : undefined).toBe(
        'DISCUSSIONS_INVARIANT_VIOLATION',
      )
      expect(snapshot(pipeline.context)).toEqual(before)
      return
    }

    expect.unreachable('Expected addDiscussion to throw')
  })
})
