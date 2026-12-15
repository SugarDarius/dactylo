import { describe, expect, test, vi } from 'vitest'

import {
  createParagraphBlock,
  createParagraphBlockAfter,
} from '../../src/internals/blocks'
import type { Block } from '../../src/internals/blocks'
import { collectDiscussions } from '../../src/internals/discussion'
import { createDocumentState, putBlocks } from '../../src/internals/document'
import { createInlineDiscussion } from '../../src/internals/inline-discussions'
import type { InlineDiscussion } from '../../src/internals/inline-discussions'
import {
  createLineBreakNode,
  createLinkNode,
  createMentionNode,
  createTextNode,
} from '../../src/internals/inline-nodes'
import type { InlineNode } from '../../src/internals/inline-nodes'
import { makeInitialPosition } from '../../src/internals/position'

const CREATED_AT = '2026-11-23T00:00:00.000Z'
const createdAt = new Date(CREATED_AT)

function discussion(
  id: string,
  opts: { resolved?: boolean } = {},
): InlineDiscussion {
  return createInlineDiscussion({
    createdAt,
    id,
    resolved: opts.resolved,
  })
}

function documentWith(...blocks: Block[]) {
  return putBlocks(createDocumentState(), blocks)
}

function paragraph(content: InlineNode[]) {
  return createParagraphBlock({
    content,
    posKey: makeInitialPosition(),
  })
}

describe('collectDiscussions', () => {
  test('returns empty when the document has no discussions', () => {
    const state = documentWith(
      paragraph([createTextNode({ text: 'Hello' }), createLineBreakNode()]),
    )

    expect(
      collectDiscussions(state, { mentionCharacter: '@', query: {} }),
    ).toEqual([])
  })

  test('groups one discussion across nodes and concatenates text in document order', () => {
    const hello = createTextNode({
      discussions: [discussion('thread-1')],
      text: 'Hel',
    })
    const world = createLinkNode({
      discussions: [discussion('thread-1')],
      text: 'lo',
      url: { href: 'https://example.com', title: '' },
    })
    const block = paragraph([hello, createLineBreakNode(), world])
    const state = documentWith(block)

    expect(
      collectDiscussions(state, { mentionCharacter: '@', query: {} }),
    ).toEqual([
      {
        anchors: [
          { blockId: block.id, nodeId: hello.id },
          { blockId: block.id, nodeId: world.id },
        ],
        createdAt: CREATED_AT,
        data: {},
        id: 'thread-1',
        resolved: false,
        text: 'Hello',
        updatedAt: null,
      },
    ])
  })

  test('returns unique discussions in order of first appearance', () => {
    const first = createTextNode({
      discussions: [discussion('thread-b'), discussion('thread-a')],
      text: 'ab',
    })
    const second = createTextNode({
      discussions: [discussion('thread-a')],
      text: 'c',
    })
    const block = paragraph([first, second])
    const state = documentWith(block)

    const collected = collectDiscussions(state, {
      mentionCharacter: '@',
      query: {},
    })

    expect(collected.map((item) => item.id)).toEqual(['thread-b', 'thread-a'])
    expect(collected[1]?.text).toBe('abc')
  })

  test('query.unresolved keeps only unresolved discussions', () => {
    const node = createTextNode({
      discussions: [
        discussion('open', { resolved: false }),
        discussion('done', { resolved: true }),
      ],
      text: 'note',
    })
    const state = documentWith(paragraph([node]))

    const unresolved = collectDiscussions(state, {
      mentionCharacter: '@',
      query: { unresolved: true },
    })
    const all = collectDiscussions(state, { mentionCharacter: '@', query: {} })

    expect(unresolved.map((item) => item.id)).toEqual(['open'])
    expect(all.map((item) => item.id)).toEqual(['open', 'done'])
  })

  test('unresolved mentions fall back to mentionCharacter plus entity id', () => {
    const mention = createMentionNode({
      discussions: [discussion('thread-1')],
      entity: { data: { name: 'Jane' }, id: 'user-jane' },
    })
    const after = createTextNode({
      discussions: [discussion('thread-1')],
      text: ' hello',
    })
    const state = documentWith(paragraph([mention, after]))

    expect(
      collectDiscussions(state, { mentionCharacter: '@', query: {} })[0]?.text,
    ).toBe('@user-jane hello')
    expect(
      collectDiscussions(state, { mentionCharacter: '#', query: {} })[0]?.text,
    ).toBe('#user-jane hello')
  })

  test('resolveMentionsText is called once with distinct entity ids', () => {
    const jane = createMentionNode({
      discussions: [discussion('thread-1')],
      entity: { data: { name: 'Jane' }, id: 'user-jane' },
    })
    const janeAgain = createMentionNode({
      discussions: [discussion('thread-1')],
      entity: { data: { name: 'Jane' }, id: 'user-jane' },
    })
    const bob = createMentionNode({
      discussions: [discussion('thread-1')],
      entity: { data: { name: 'Bob' }, id: 'user-bob' },
    })
    const state = documentWith(paragraph([jane, janeAgain, bob]))
    const resolveMentionsText = vi.fn((entityIds: readonly string[]) =>
      Object.fromEntries(entityIds.map((id) => [id, id.toUpperCase()])),
    )

    const [collected] = collectDiscussions(state, {
      mentionCharacter: '@',
      query: {},
      resolveMentionsText,
    })

    expect(resolveMentionsText).toHaveBeenCalledTimes(1)
    expect(resolveMentionsText).toHaveBeenCalledWith(['user-jane', 'user-bob'])
    expect(collected?.text).toBe('USER-JANEUSER-JANEUSER-BOB')
  })

  test('unresolved collect does not resolve mentions that only carry resolved discussions', () => {
    const resolvedMention = createMentionNode({
      discussions: [discussion('done', { resolved: true })],
      entity: { data: { name: 'Jane' }, id: 'user-jane' },
    })
    const open = createTextNode({
      discussions: [discussion('open')],
      text: 'open',
    })
    const state = documentWith(paragraph([resolvedMention, open]))
    const resolveMentionsText = vi.fn(() => ({ 'user-jane': 'Jane' }))

    const collected = collectDiscussions(state, {
      mentionCharacter: '@',
      query: { unresolved: true },
      resolveMentionsText,
    })

    expect(resolveMentionsText).not.toHaveBeenCalled()
    expect(collected.map((item) => item.id)).toEqual(['open'])
  })

  test('collects discussions across blocks in document order', () => {
    const firstNode = createTextNode({
      discussions: [discussion('thread-1')],
      text: 'one',
    })
    const firstBlock = paragraph([firstNode])
    const secondNode = createTextNode({
      discussions: [discussion('thread-2')],
      text: 'two',
    })
    const state = documentWith(
      firstBlock,
      createParagraphBlockAfter(firstBlock, [secondNode]),
    )

    expect(
      collectDiscussions(state, { mentionCharacter: '@', query: {} }).map(
        (item) => item.id,
      ),
    ).toEqual(['thread-1', 'thread-2'])
  })

  test('id keeps one discussion and skips the rest', () => {
    const open = createTextNode({
      discussions: [discussion('open')],
      text: 'open',
    })
    const done = createTextNode({
      discussions: [discussion('done', { resolved: true })],
      text: 'done',
    })
    const state = documentWith(paragraph([open, done]))

    const [collected] = collectDiscussions(state, {
      id: 'done',
      mentionCharacter: '@',
      query: {},
    })

    expect(
      collectDiscussions(state, {
        id: 'missing',
        mentionCharacter: '@',
        query: {},
      }),
    ).toEqual([])
    expect(collected?.id).toBe('done')
    expect(collected?.text).toBe('done')
  })

  test('id keeps one discussion when it shares a node with another', () => {
    const node = createTextNode({
      discussions: [discussion('thread-a'), discussion('thread-b')],
      text: 'shared',
    })
    const state = documentWith(paragraph([node]))

    const collected = collectDiscussions(state, {
      id: 'thread-b',
      mentionCharacter: '@',
      query: {},
    })

    expect(collected.map((item) => item.id)).toEqual(['thread-b'])
    expect(collected[0]?.text).toBe('shared')
  })

  test('id does not resolve mentions that only carry other discussions', () => {
    const other = createMentionNode({
      discussions: [discussion('other')],
      entity: { data: { name: 'Jane' }, id: 'user-jane' },
    })
    const target = createTextNode({
      discussions: [discussion('target')],
      text: 'hello',
    })
    const state = documentWith(paragraph([other, target]))
    const resolveMentionsText = vi.fn(() => ({ 'user-jane': 'Jane' }))

    const [collected] = collectDiscussions(state, {
      id: 'target',
      mentionCharacter: '@',
      query: {},
      resolveMentionsText,
    })

    expect(resolveMentionsText).not.toHaveBeenCalled()
    expect(collected?.text).toBe('hello')
  })
})
