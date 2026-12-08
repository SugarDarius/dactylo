import { describe, expect, test } from 'vitest'

import {
  createDividerBlock,
  createParagraphBlock,
  createParagraphBlockAfter,
} from '../../src/internals/blocks'
import { createDocumentState, putBlock } from '../../src/internals/document'
import type {
  BlockJsonOutput,
  InlineNodeJsonOutput,
} from '../../src/internals/document-json-output'
import {
  createDocumentJsonExportCache,
  serializeBlockToJson,
  serializeInlineNodeToJson,
} from '../../src/internals/document-json-output'
import { createInlineDiscussion } from '../../src/internals/inline-discussions'
import {
  createMentionNode,
  createTextNode,
  generateNodeId,
  isTextNode,
} from '../../src/internals/inline-nodes'
import {
  extractMention,
  resolveMentionBlockNeighborsRadii,
} from '../../src/internals/mention'
import { after, makeInitialPosition } from '../../src/internals/position'
import { omit } from '../../src/internals/utils'

function cache() {
  return createDocumentJsonExportCache()
}

function mentionNode(id: string) {
  return createMentionNode({
    entity: { data: { name: id }, id },
    metadata: { bgColor: 'blue' },
  })
}

function omitInlineDiscussions(node: InlineNodeJsonOutput) {
  if (node.type === 'line_break') {
    return node
  }

  return omit(node, ['discussions'])
}

function omitBlockDiscussions(block: BlockJsonOutput) {
  if (block.type === 'divider') {
    return block
  }

  return {
    ...block,
    content: block.content.map(omitInlineDiscussions),
  }
}

function mentionExtractJson(
  node: ReturnType<typeof serializeInlineNodeToJson>,
) {
  if (node.type !== 'mention') {
    throw new Error('Expected mention JSON')
  }

  return omit(node, ['discussions'])
}

/**
 * A → mention in first paragraph
 * B → text
 * C → text, mention, text
 * divider
 * E → mention in last paragraph
 */
function mentionDocument() {
  const mentionA = mentionNode('a')
  const mentionC = mentionNode('c')
  const mentionE = mentionNode('e')

  const a = createParagraphBlock({
    content: [mentionA],
    posKey: makeInitialPosition(),
  })
  let state = putBlock(createDocumentState(), a)

  const b = createParagraphBlockAfter(a, [createTextNode({ text: 'B' })])
  state = putBlock(state, b)

  const c = createParagraphBlockAfter(b, [
    createTextNode({ text: 'hi ' }),
    mentionC,
    createTextNode({ text: ' there' }),
  ])
  state = putBlock(state, c)

  const divider = createDividerBlock({ posKey: after(c.posKey) })
  state = putBlock(state, divider)

  const e = createParagraphBlockAfter(divider, [mentionE])
  state = putBlock(state, e)

  return { a, b, c, divider, e, mentionA, mentionC, mentionE, state }
}

describe('resolveMentionBlockNeighborsRadii', () => {
  test('defaults and non-positive numbers are zero on both sides', () => {
    expect(resolveMentionBlockNeighborsRadii(undefined)).toEqual({
      next: 0,
      prev: 0,
    })
    expect(resolveMentionBlockNeighborsRadii(0)).toEqual({ next: 0, prev: 0 })
    expect(resolveMentionBlockNeighborsRadii(-3)).toEqual({ next: 0, prev: 0 })
    expect(resolveMentionBlockNeighborsRadii({})).toEqual({ next: 0, prev: 0 })
  })

  test('a number is a symmetric radius', () => {
    expect(resolveMentionBlockNeighborsRadii(2)).toEqual({ next: 2, prev: 2 })
  })

  test('an object sets each side independently and treats omitted keys as zero', () => {
    expect(resolveMentionBlockNeighborsRadii({ next: 2, prev: 1 })).toEqual({
      next: 2,
      prev: 1,
    })
    expect(resolveMentionBlockNeighborsRadii({ prev: 1 })).toEqual({
      next: 0,
      prev: 1,
    })
    expect(resolveMentionBlockNeighborsRadii({ next: 2 })).toEqual({
      next: 2,
      prev: 0,
    })
    expect(resolveMentionBlockNeighborsRadii({ next: 3, prev: -2 })).toEqual({
      next: 3,
      prev: 0,
    })
  })
})

describe('extractMention', () => {
  test('returns null when the node is missing or is not a mention', () => {
    const { b, state } = mentionDocument()
    const [text] = b.content
    if (!text || !isTextNode(text)) {
      throw new Error('Expected a text node')
    }

    expect(extractMention(state, generateNodeId(), cache())).toBeNull()
    expect(extractMention(state, text.id, cache())).toBeNull()
  })

  test('returns the mention JSON, owning block JSON, and content index', () => {
    const { c, mentionC, state } = mentionDocument()
    const exportCache = cache()
    const found = extractMention(state, mentionC.id, exportCache)

    expect(found).toEqual({
      ...mentionExtractJson(serializeInlineNodeToJson(mentionC, exportCache)),
      block: omitBlockDiscussions(serializeBlockToJson(c, exportCache)),
      index: 1,
      neighbors: { next: [], prev: [] },
    })
    expect(found).not.toHaveProperty('id')
    expect(found).not.toHaveProperty('__type')
    expect(found).not.toHaveProperty('posKey')
    expect(found).not.toHaveProperty('discussions')
    expect(found?.block).not.toHaveProperty('id')
    expect(found?.block).not.toHaveProperty('parentId')
    expect(found?.block).not.toHaveProperty('__type')
  })

  test('includes one block on each side when neighbors is 1', () => {
    const { b, c, divider, mentionC, state } = mentionDocument()
    const exportCache = cache()
    const found = extractMention(state, mentionC.id, exportCache, {
      neighbors: 1,
    })

    expect(found?.neighbors.prev).toEqual([
      omitBlockDiscussions(serializeBlockToJson(b, exportCache)),
    ])
    expect(found?.neighbors.next).toEqual([
      omitBlockDiscussions(serializeBlockToJson(divider, exportCache)),
    ])
    expect(found?.block).toEqual(
      omitBlockDiscussions(serializeBlockToJson(c, exportCache)),
    )
  })

  test('includes two blocks on each side when neighbors is 2', () => {
    const { a, b, divider, e, mentionC, state } = mentionDocument()
    const exportCache = cache()
    const found = extractMention(state, mentionC.id, exportCache, {
      neighbors: 2,
    })

    expect(found?.neighbors.prev).toEqual([
      omitBlockDiscussions(serializeBlockToJson(a, exportCache)),
      omitBlockDiscussions(serializeBlockToJson(b, exportCache)),
    ])
    expect(found?.neighbors.next).toEqual([
      omitBlockDiscussions(serializeBlockToJson(divider, exportCache)),
      omitBlockDiscussions(serializeBlockToJson(e, exportCache)),
    ])
  })

  test('supports an asymmetric radius', () => {
    const { b, divider, e, mentionC, state } = mentionDocument()
    const exportCache = cache()
    const found = extractMention(state, mentionC.id, exportCache, {
      neighbors: { next: 2, prev: 1 },
    })

    expect(found?.neighbors.prev).toEqual([
      omitBlockDiscussions(serializeBlockToJson(b, exportCache)),
    ])
    expect(found?.neighbors.next).toEqual([
      omitBlockDiscussions(serializeBlockToJson(divider, exportCache)),
      omitBlockDiscussions(serializeBlockToJson(e, exportCache)),
    ])
  })

  test('omitted object keys and a radius past the document edge yield fewer neighbors', () => {
    const { b, c, divider, mentionA, mentionE, state } = mentionDocument()
    const exportCache = cache()

    const first = extractMention(state, mentionA.id, exportCache, {
      neighbors: 2,
    })
    expect(first?.neighbors.prev).toEqual([])
    expect(first?.neighbors.next).toEqual([
      omitBlockDiscussions(serializeBlockToJson(b, exportCache)),
      omitBlockDiscussions(serializeBlockToJson(c, exportCache)),
    ])

    const last = extractMention(state, mentionE.id, exportCache, {
      neighbors: { prev: 2 },
    })
    expect(last?.neighbors.prev).toEqual([
      omitBlockDiscussions(serializeBlockToJson(c, exportCache)),
      omitBlockDiscussions(serializeBlockToJson(divider, exportCache)),
    ])
    expect(last?.neighbors.next).toEqual([])
  })

  test('skips divider blocks when locating the mention, but can return them as neighbors', () => {
    const { divider, mentionE, state } = mentionDocument()
    const exportCache = cache()
    const found = extractMention(state, mentionE.id, exportCache, {
      neighbors: 1,
    })

    expect(found?.neighbors.prev).toEqual([
      omitBlockDiscussions(serializeBlockToJson(divider, exportCache)),
    ])
    expect(found?.type).toBe('mention')
  })

  test('projects off the export cache without mutating cached JSON', () => {
    const { b, c, divider, mentionC, state } = mentionDocument()
    const exportCache = cache()
    const blockJson = serializeBlockToJson(c, exportCache)
    const prevJson = serializeBlockToJson(b, exportCache)
    const nextJson = serializeBlockToJson(divider, exportCache)

    const found = extractMention(state, mentionC.id, exportCache, {
      neighbors: 1,
    })

    expect(found?.block).toEqual(omitBlockDiscussions(blockJson))
    expect(found?.block).not.toBe(blockJson)
    expect(found?.neighbors.prev[0]).toEqual(omitBlockDiscussions(prevJson))
    expect(found?.neighbors.prev[0]).not.toBe(prevJson)
    expect(found?.neighbors.next[0]).toBe(nextJson)
  })

  test('omits discussions from the mention, owning block, and neighbors', () => {
    const discussion = createInlineDiscussion({ id: 'd1' })
    const mention = createMentionNode({
      discussions: [discussion],
      entity: { data: { name: 'c' }, id: 'c' },
      metadata: { bgColor: 'blue' },
    })
    const neighborText = createTextNode({
      discussions: [discussion],
      text: 'B',
    })

    const prev = createParagraphBlock({
      content: [neighborText],
      posKey: makeInitialPosition(),
    })
    let state = putBlock(createDocumentState(), prev)
    const owning = createParagraphBlockAfter(prev, [
      createTextNode({ text: 'hi ' }),
      mention,
    ])
    state = putBlock(state, owning)

    const exportCache = cache()
    const found = extractMention(state, mention.id, exportCache, {
      neighbors: 1,
    })

    expect(found).not.toHaveProperty('discussions')
    for (const node of found?.block.content ?? []) {
      expect(node).not.toHaveProperty('discussions')
    }
    const [prevNeighbor] = found?.neighbors.prev ?? []
    if (!prevNeighbor || prevNeighbor.type === 'divider') {
      throw new Error('Expected a paragraph neighbor')
    }
    for (const node of prevNeighbor.content) {
      expect(node).not.toHaveProperty('discussions')
    }

    const cachedMention = serializeInlineNodeToJson(mention, exportCache)
    expect(cachedMention).toMatchObject({
      discussions: [{ id: 'd1' }],
      type: 'mention',
    })
    const cachedPrev = serializeBlockToJson(prev, exportCache)
    if (cachedPrev.type === 'divider') {
      throw new Error('Expected a paragraph neighbor in the cache')
    }
    expect(cachedPrev.content[0]).toMatchObject({
      discussions: [{ id: 'd1' }],
      type: 'text',
    })
  })
})
