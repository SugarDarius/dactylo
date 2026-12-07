import { describe, expect, test } from 'vitest'

import {
  createDividerBlock,
  createParagraphBlock,
  createParagraphBlockAfter,
} from '../../src/internals/blocks'
import { createDocumentState, putBlock } from '../../src/internals/document'
import {
  createDocumentJsonExportCache,
  serializeBlockToJson,
  serializeInlineNodeToJson,
} from '../../src/internals/document-json-output'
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

function cache() {
  return createDocumentJsonExportCache()
}

function mentionNode(id: string) {
  return createMentionNode({
    entity: { data: { name: id }, id },
    metadata: { bgColor: 'blue' },
  })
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
      ...serializeInlineNodeToJson(mentionC, exportCache),
      block: serializeBlockToJson(c, exportCache),
      index: 1,
      neighbors: { next: [], prev: [] },
    })
    expect(found).not.toHaveProperty('id')
    expect(found).not.toHaveProperty('__type')
    expect(found).not.toHaveProperty('posKey')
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
      serializeBlockToJson(b, exportCache),
    ])
    expect(found?.neighbors.next).toEqual([
      serializeBlockToJson(divider, exportCache),
    ])
    expect(found?.block).toEqual(serializeBlockToJson(c, exportCache))
  })

  test('includes two blocks on each side when neighbors is 2', () => {
    const { a, b, divider, e, mentionC, state } = mentionDocument()
    const exportCache = cache()
    const found = extractMention(state, mentionC.id, exportCache, {
      neighbors: 2,
    })

    expect(found?.neighbors.prev).toEqual([
      serializeBlockToJson(a, exportCache),
      serializeBlockToJson(b, exportCache),
    ])
    expect(found?.neighbors.next).toEqual([
      serializeBlockToJson(divider, exportCache),
      serializeBlockToJson(e, exportCache),
    ])
  })

  test('supports an asymmetric radius', () => {
    const { b, divider, e, mentionC, state } = mentionDocument()
    const exportCache = cache()
    const found = extractMention(state, mentionC.id, exportCache, {
      neighbors: { next: 2, prev: 1 },
    })

    expect(found?.neighbors.prev).toEqual([
      serializeBlockToJson(b, exportCache),
    ])
    expect(found?.neighbors.next).toEqual([
      serializeBlockToJson(divider, exportCache),
      serializeBlockToJson(e, exportCache),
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
      serializeBlockToJson(b, exportCache),
      serializeBlockToJson(c, exportCache),
    ])

    const last = extractMention(state, mentionE.id, exportCache, {
      neighbors: { prev: 2 },
    })
    expect(last?.neighbors.prev).toEqual([
      serializeBlockToJson(c, exportCache),
      serializeBlockToJson(divider, exportCache),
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
      serializeBlockToJson(divider, exportCache),
    ])
    expect(found?.type).toBe('mention')
  })

  test('reuses JSON objects from the given export cache', () => {
    const { b, c, divider, mentionC, state } = mentionDocument()
    const exportCache = cache()
    const blockJson = serializeBlockToJson(c, exportCache)
    const prevJson = serializeBlockToJson(b, exportCache)
    const nextJson = serializeBlockToJson(divider, exportCache)

    const found = extractMention(state, mentionC.id, exportCache, {
      neighbors: 1,
    })

    expect(found?.block).toBe(blockJson)
    expect(found?.neighbors.prev[0]).toBe(prevJson)
    expect(found?.neighbors.next[0]).toBe(nextJson)
  })
})
