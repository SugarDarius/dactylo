import { describe, expect, test } from 'vitest'

import { createParagraphBlock } from '../../src/internals/blocks'
import type { BlockWithInlineContent } from '../../src/internals/blocks'
import {
  getBlockWithInlineContent,
  putBlock,
} from '../../src/internals/document'
import { createEditorContext } from '../../src/internals/editor-context'
import type { EditorContext } from '../../src/internals/editor-context'
import { createInlineDiscussion } from '../../src/internals/inline-discussions'
import type { InlineDiscussion } from '../../src/internals/inline-discussions'
import {
  createLinkNode,
  createMentionNode,
  createTextNode,
  isDiscussableInlineNode,
  isTextNode,
} from '../../src/internals/inline-nodes'
import type { InlineNode } from '../../src/internals/inline-nodes'
import type { OperationsBuilderInitialMetadata } from '../../src/internals/operations-builder'
import { OperationsEngine } from '../../src/internals/operations-engine'
import { applyOp, validateOp } from '../../src/internals/operations-runtime'
import { makeInitialPosition } from '../../src/internals/position'
import { createCursor } from '../../src/internals/selection'
import { makePipeline, nthInlineBlock, snapshot } from '../utils/pipeline'

const CREATED_AT = new Date('2026-11-23T00:00:00.000Z')
const LINK_URL = { href: 'https://example.com', title: 'Example' } as const

function discussion(
  id: string,
  opts: { resolved?: boolean; data?: InlineDiscussion['data'] } = {},
): InlineDiscussion {
  return createInlineDiscussion({
    createdAt: CREATED_AT,
    data: opts.data,
    id,
    resolved: opts.resolved,
  })
}

function contextWithContent(
  content: InlineNode[],
  selection?: EditorContext['selection'],
): {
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
      selection: selection ?? context.selection,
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

function requireDiscussable(node: InlineNode | undefined) {
  if (!node || !isDiscussableInlineNode(node)) {
    throw new Error('Expected a discussable inline node')
  }
  return node
}

function threadOn(node: InlineNode, id: string) {
  return requireDiscussable(node).discussions.find((item) => item.id === id)
}

function threadIds(context: EditorContext, id: string) {
  const block = nthInlineBlock(context, 0)
  return block.content.map((node) => threadOn(node, id)?.id)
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
    paragraph: {},
    quote: {},
    text: {},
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

describe('OperationsEngine.buildRemoveDiscussionOps', () => {
  const engine = makeEngine()

  test('missing id is a no-op', () => {
    const hello = createTextNode({
      discussions: [discussion('thread-1')],
      text: 'hello',
    })
    const { context } = contextWithContent([hello])

    expect(
      engine.buildRemoveDiscussionOps(context, {
        id: 'missing',
      }),
    ).toBeNull()
  })

  test('strips every anchor of the same id and leaves other discussions', () => {
    const other = discussion('thread-2', { resolved: true })
    const hello = createTextNode({
      discussions: [discussion('thread-1'), other],
      text: 'Hel',
    })
    const lo = createLinkNode({
      discussions: [discussion('thread-1')],
      text: 'lo',
      url: LINK_URL,
    })
    const { block, context } = contextWithContent([hello, lo])

    const intent = engine.buildRemoveDiscussionOps(context, {
      id: 'thread-1',
    })
    if (!intent) {
      throw new Error('Expected ops')
    }

    expect(intent.label).toBe('by-id')
    expect(intent.skipHistory).toBe(true)
    expect(intent.ops.map((op) => op.__type)).toEqual([
      'update_inline_node',
      'update_inline_node',
    ])

    const applied = applyOps(context, intent.ops)
    const { content } = getBlockWithInlineContent(applied.state, block.id)
    const [first, second] = content

    expect(threadOn(requireDiscussable(first), 'thread-1')).toBeUndefined()
    expect(threadOn(requireDiscussable(first), 'thread-2')).toEqual(other)
    expect(threadOn(requireDiscussable(second), 'thread-1')).toBeUndefined()
    expect(content).toHaveLength(2)
  })

  test('does not merge links or mentions after stripping', () => {
    const left = createLinkNode({
      discussions: [discussion('thread-1')],
      text: 'ab',
      url: LINK_URL,
    })
    const mention = createMentionNode({
      discussions: [discussion('thread-1')],
      entity: { data: { name: 'Jane' }, id: 'user-jane' },
    })
    const right = createLinkNode({
      discussions: [discussion('thread-1')],
      text: 'cd',
      url: LINK_URL,
    })
    const { block, context } = contextWithContent([left, mention, right])

    const intent = engine.buildRemoveDiscussionOps(context, {
      id: 'thread-1',
    })
    if (!intent) {
      throw new Error('Expected ops')
    }

    const applied = applyOps(context, intent.ops)
    const { content } = getBlockWithInlineContent(applied.state, block.id)

    expect(content.map((node) => node.__type)).toEqual([
      'link',
      'mention',
      'link',
    ])
    expect(content.map((node) => node.id)).toEqual([
      left.id,
      mention.id,
      right.id,
    ])
    expect(
      content.every(
        (node) => threadOn(requireDiscussable(node), 'thread-1') === undefined,
      ),
    ).toBe(true)
  })

  test('coalesces adjacent text nodes after a partial highlight is removed', () => {
    const hel = createTextNode({ text: 'Hel' })
    const loWo = createTextNode({
      discussions: [discussion('thread-1')],
      text: 'lo Wo',
    })
    const rld = createTextNode({ text: 'rld' })
    const { block, context } = contextWithContent([hel, loWo, rld])

    const intent = engine.buildRemoveDiscussionOps(context, {
      id: 'thread-1',
    })
    if (!intent) {
      throw new Error('Expected ops')
    }

    expect(intent.ops.map((op) => op.__type)).toEqual([
      'insert_text',
      'remove_inline_node',
      'remove_inline_node',
    ])

    const applied = applyOps(context, intent.ops)
    const { content } = getBlockWithInlineContent(applied.state, block.id)
    const [merged] = content
    if (!merged || !isTextNode(merged)) {
      throw new Error('Expected coalesced text node')
    }

    expect(content).toHaveLength(1)
    expect(merged.id).toBe(hel.id)
    expect(merged.text).toBe('Hello World')
    expect(merged.discussions).toEqual([])
  })

  test('clears selection when the caret sat on an absorbed node', () => {
    const hel = createTextNode({ text: 'Hel' })
    const loWo = createTextNode({
      discussions: [discussion('thread-1')],
      text: 'lo Wo',
    })
    const rld = createTextNode({ text: 'rld' })
    const { block, context } = contextWithContent([hel, loWo, rld])
    const withCaret: EditorContext = {
      ...context,
      selection: createCursor({
        blockId: block.id,
        nodeId: loWo.id,
        offset: 2,
      }),
    }

    const intent = engine.buildRemoveDiscussionOps(withCaret, {
      id: 'thread-1',
    })
    if (!intent) {
      throw new Error('Expected ops')
    }

    expect(intent.ops.at(-1)).toEqual(
      expect.objectContaining({
        __type: 'set_selection',
        next: null,
      }),
    )

    const applied = applyOps(withCaret, intent.ops)
    expect(applied.selection).toBeNull()
  })

  test('leaves the caret on a surviving node', () => {
    const hel = createTextNode({ text: 'Hel' })
    const loWo = createTextNode({
      discussions: [discussion('thread-1')],
      text: 'lo Wo',
    })
    const rld = createTextNode({ text: 'rld' })
    const { block, context } = contextWithContent([hel, loWo, rld])
    const caret = createCursor({
      blockId: block.id,
      nodeId: hel.id,
      offset: 2,
    })
    const withCaret: EditorContext = {
      ...context,
      selection: caret,
    }

    const intent = engine.buildRemoveDiscussionOps(withCaret, {
      id: 'thread-1',
    })
    if (!intent) {
      throw new Error('Expected ops')
    }

    expect(intent.ops.some((op) => op.__type === 'set_selection')).toBe(false)

    const applied = applyOps(withCaret, intent.ops)
    expect(applied.selection).toEqual(caret)
  })

  test('pushToHistory true records history', () => {
    const hello = createTextNode({
      discussions: [discussion('thread-1')],
      text: 'hello',
    })
    const { context } = contextWithContent([hello])

    const intent = engine.buildRemoveDiscussionOps(context, {
      id: 'thread-1',
      pushToHistory: true,
    })
    if (!intent) {
      throw new Error('Expected ops')
    }

    expect(intent.skipHistory).toBeUndefined()
  })
})

describe('TransactionPipeline removeDiscussion', () => {
  const CREATED_AT_ISO = '2026-11-23T00:00:00.000Z'

  function pipelineWithThread(opts?: { overlapping?: boolean }) {
    return makePipeline({
      initialContent: {
        blocks: [
          {
            content: [
              {
                discussions: opts?.overlapping
                  ? [
                      { createdAt: CREATED_AT_ISO, id: 'thread-1' },
                      {
                        createdAt: CREATED_AT_ISO,
                        id: 'thread-2',
                        resolved: true,
                      },
                    ]
                  : [{ createdAt: CREATED_AT_ISO, id: 'thread-1' }],
                text: 'Hel',
                type: 'text',
              },
              {
                discussions: [{ createdAt: CREATED_AT_ISO, id: 'thread-1' }],
                text: 'lo',
                type: 'text',
              },
            ],
            type: 'paragraph',
          },
        ],
      },
      markdown: false,
    })
  }

  test('missing id is a no-op', () => {
    const pipeline = pipelineWithThread()

    expect(pipeline.removeDiscussion({ id: 'missing' }, 'user')).toBe(false)
    expect(pipeline.canUndo()).toBe(false)
  })

  test('leaves other discussions on the same node', () => {
    const pipeline = pipelineWithThread({ overlapping: true })

    expect(pipeline.removeDiscussion({ id: 'thread-1' }, 'user')).toBe(true)

    const block = nthInlineBlock(pipeline.context, 0)
    expect(block.content).toHaveLength(2)
    expect(threadIds(pipeline.context, 'thread-1')).toEqual([
      undefined,
      undefined,
    ])
    expect(threadIds(pipeline.context, 'thread-2')).toEqual([
      'thread-2',
      undefined,
    ])
  })

  test('removes every anchor, coalesces, and undo redo restores them', () => {
    const pipeline = pipelineWithThread()
    const before = snapshot(pipeline.context)
    const first = nthInlineBlock(pipeline.context, 0)
    const [hel, lo] = first.content
    if (!hel || !lo) {
      throw new Error('Expected split text nodes')
    }

    expect(
      pipeline.removeDiscussion(
        { id: 'thread-1', pushToHistory: true },
        'user',
      ),
    ).toBe(true)

    const after = nthInlineBlock(pipeline.context, 0)
    const [merged] = after.content
    if (!merged || !isTextNode(merged)) {
      throw new Error('Expected coalesced text node')
    }

    expect(after.content).toHaveLength(1)
    expect(merged.id).toBe(hel.id)
    expect(merged.text).toBe('Hello')
    expect(threadIds(pipeline.context, 'thread-1')).toEqual([undefined])

    pipeline.undo()
    expect(snapshot(pipeline.context)).toEqual(before)
    expect(threadIds(pipeline.context, 'thread-1')).toEqual([
      'thread-1',
      'thread-1',
    ])

    pipeline.redo()
    expect(nthInlineBlock(pipeline.context, 0).content[0]?.id).toBe(hel.id)
    expect(threadIds(pipeline.context, 'thread-1')).toEqual([undefined])
  })

  test('does not undo by default', () => {
    const pipeline = pipelineWithThread()

    expect(pipeline.removeDiscussion({ id: 'thread-1' }, 'user')).toBe(true)
    expect(threadIds(pipeline.context, 'thread-1')).toEqual([undefined])
    expect(pipeline.canUndo()).toBe(false)

    pipeline.undo()
    expect(threadIds(pipeline.context, 'thread-1')).toEqual([undefined])
  })
})
