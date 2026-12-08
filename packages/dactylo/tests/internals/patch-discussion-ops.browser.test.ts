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
  createTextNode,
  isDiscussableInlineNode,
} from '../../src/internals/inline-nodes'
import type { InlineNode } from '../../src/internals/inline-nodes'
import type { OperationsBuilderInitialMetadata } from '../../src/internals/operations-builder'
import { OperationsEngine } from '../../src/internals/operations-engine'
import { applyOp, validateOp } from '../../src/internals/operations-runtime'
import { makeInitialPosition } from '../../src/internals/position'
import { makePipeline, nthInlineBlock } from '../utils/pipeline'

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
  return block.content.map((node) => threadOn(node, id)?.resolved)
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

describe('OperationsEngine.buildPatchDiscussionOps', () => {
  const engine = makeEngine()

  test('missing id is a no-op', () => {
    const hello = createTextNode({
      discussions: [discussion('thread-1')],
      text: 'hello',
    })
    const { context } = contextWithContent([hello])

    expect(
      engine.buildPatchDiscussionOps(context, {
        id: 'missing',
        resolved: true,
      }),
    ).toBeNull()
  })

  test('unchanged resolved and data is a no-op', () => {
    const hello = createTextNode({
      discussions: [discussion('thread-1', { data: { pending: true } })],
      text: 'hello',
    })
    const { context } = contextWithContent([hello])

    expect(
      engine.buildPatchDiscussionOps(context, {
        data: { pending: true },
        id: 'thread-1',
        resolved: false,
      }),
    ).toBeNull()
  })

  test('patches every anchor of the same id and leaves other discussions', () => {
    const other = discussion('thread-2', { resolved: true })
    const hello = createTextNode({
      discussions: [discussion('thread-1', { data: { pending: true } }), other],
      text: 'Hel',
    })
    const lo = createLinkNode({
      discussions: [discussion('thread-1', { data: { pending: true } })],
      text: 'lo',
      url: LINK_URL,
    })
    const { block, context } = contextWithContent([hello, lo])

    const intent = engine.buildPatchDiscussionOps(context, {
      id: 'thread-1',
      resolved: true,
    })
    if (!intent) {
      throw new Error('Expected ops')
    }

    expect(intent.label).toBe('by-id')
    expect(intent.skipHistory).toBeUndefined()
    expect(intent.ops).toHaveLength(2)
    expect(intent.ops.map((op) => op.__type)).toEqual([
      'update_inline_node',
      'update_inline_node',
    ])

    const applied = applyOps(context, intent.ops)
    const { content } = getBlockWithInlineContent(applied.state, block.id)
    const [first, second] = content
    const patchedHello = threadOn(requireDiscussable(first), 'thread-1')
    const patchedLo = threadOn(requireDiscussable(second), 'thread-1')

    expect(patchedHello).toEqual({
      createdAt: CREATED_AT,
      data: { pending: true },
      id: 'thread-1',
      resolved: true,
      updatedAt: expect.any(Date),
    })
    expect(patchedLo).toEqual({
      createdAt: CREATED_AT,
      data: { pending: true },
      id: 'thread-1',
      resolved: true,
      updatedAt: expect.any(Date),
    })
    expect(threadOn(requireDiscussable(first), 'thread-2')).toEqual(other)
  })

  test('patches resolved only and data only', () => {
    const hello = createTextNode({
      discussions: [discussion('thread-1', { data: { pending: true } })],
      text: 'hello',
    })
    const { block, context } = contextWithContent([hello])

    const resolvedIntent = engine.buildPatchDiscussionOps(context, {
      id: 'thread-1',
      resolved: true,
    })
    if (!resolvedIntent) {
      throw new Error('Expected resolved ops')
    }

    const afterResolved = applyOps(context, resolvedIntent.ops)
    const { content: resolvedContent } = getBlockWithInlineContent(
      afterResolved.state,
      block.id,
    )
    const [resolvedNode] = resolvedContent
    expect(threadOn(requireDiscussable(resolvedNode), 'thread-1')).toEqual({
      createdAt: CREATED_AT,
      data: { pending: true },
      id: 'thread-1',
      resolved: true,
      updatedAt: expect.any(Date),
    })

    const dataIntent = engine.buildPatchDiscussionOps(afterResolved, {
      data: { pending: false },
      id: 'thread-1',
    })
    if (!dataIntent) {
      throw new Error('Expected data ops')
    }

    const afterData = applyOps(afterResolved, dataIntent.ops)
    const { content: dataContent } = getBlockWithInlineContent(
      afterData.state,
      block.id,
    )
    const [dataNode] = dataContent
    expect(threadOn(requireDiscussable(dataNode), 'thread-1')).toEqual({
      createdAt: CREATED_AT,
      data: { pending: false },
      id: 'thread-1',
      resolved: true,
      updatedAt: expect.any(Date),
    })
  })

  test('pushToHistory false skips history', () => {
    const hello = createTextNode({
      discussions: [discussion('thread-1')],
      text: 'hello',
    })
    const { context } = contextWithContent([hello])

    const intent = engine.buildPatchDiscussionOps(context, {
      id: 'thread-1',
      pushToHistory: false,
      resolved: true,
    })
    if (!intent) {
      throw new Error('Expected ops')
    }

    expect(intent.skipHistory).toBe(true)
  })
})

describe('TransactionPipeline patchDiscussion', () => {
  const CREATED_AT_ISO = '2026-11-23T00:00:00.000Z'

  function pipelineWithThread() {
    return makePipeline({
      initialContent: {
        blocks: [
          {
            content: [
              {
                discussions: [
                  { createdAt: CREATED_AT_ISO, id: 'thread-1' },
                  {
                    createdAt: CREATED_AT_ISO,
                    id: 'thread-2',
                    resolved: true,
                  },
                ],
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

    expect(
      pipeline.patchDiscussion({ id: 'missing', resolved: true }, 'user'),
    ).toBe(false)
    expect(pipeline.canUndo()).toBe(false)
  })

  test('patches every anchor and undo redo restores them', () => {
    const pipeline = pipelineWithThread()

    expect(
      pipeline.patchDiscussion({ id: 'thread-1', resolved: true }, 'user'),
    ).toBe(true)
    expect(threadIds(pipeline.context, 'thread-1')).toEqual([true, true])
    expect(threadIds(pipeline.context, 'thread-2')).toEqual([true, undefined])

    pipeline.undo()
    expect(threadIds(pipeline.context, 'thread-1')).toEqual([false, false])

    pipeline.redo()
    expect(threadIds(pipeline.context, 'thread-1')).toEqual([true, true])
  })

  test('pushToHistory false does not undo', () => {
    const pipeline = pipelineWithThread()

    expect(
      pipeline.patchDiscussion(
        { id: 'thread-1', pushToHistory: false, resolved: true },
        'user',
      ),
    ).toBe(true)
    expect(threadIds(pipeline.context, 'thread-1')).toEqual([true, true])
    expect(pipeline.canUndo()).toBe(false)

    pipeline.undo()
    expect(threadIds(pipeline.context, 'thread-1')).toEqual([true, true])
  })
})
