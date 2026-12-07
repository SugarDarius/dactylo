import { describe, expect, test } from 'vitest'

import { createParagraphBlock } from '../../src/internals/blocks'
import type { BlockWithInlineContent } from '../../src/internals/blocks'
import {
  getBlockWithInlineContent,
  putBlock,
} from '../../src/internals/document'
import { createEditorContext } from '../../src/internals/editor-context'
import type { EditorContext } from '../../src/internals/editor-context'
import { createLinkNode, isLinkNode } from '../../src/internals/inline-nodes'
import type { LinkNode } from '../../src/internals/inline-nodes'
import { buildSplitTextOp } from '../../src/internals/operations-builder'
import {
  applyOp,
  invertOp,
  validateOp,
} from '../../src/internals/operations-runtime'
import { makeInitialPosition } from '../../src/internals/position'
import type { Metadata } from '../../src/internals/types'

const LINK_URL = { href: 'https://example.com', title: 'Example' } as const

const LINK_METADATA: Metadata = { origin: 'link' }

const DISCUSSION = {
  createdAt: new Date('2026-11-23T00:00:00.000Z'),
  data: { pending: true },
  id: 'discussion-1',
  resolved: false,
  updatedAt: null,
}

function contextWithLink(
  text: string,
  metadata: Metadata = LINK_METADATA,
): {
  block: BlockWithInlineContent
  context: EditorContext
  node: LinkNode
} {
  const context = createEditorContext()
  const node = createLinkNode({
    metadata,
    text,
    url: LINK_URL,
  })
  const block = createParagraphBlock({
    content: [node],
    posKey: makeInitialPosition(),
  })

  return {
    block,
    context: {
      ...context,
      state: putBlock(context.state, block),
    },
    node,
  }
}

describe('buildSplitTextOp', () => {
  test('returns null for an empty or whole-node range', () => {
    const { block, node } = contextWithLink('Hello')

    expect(
      buildSplitTextOp(block, node, 2, 2, {
        metadata: node.metadata,
        discussions: [...node.discussions],
      }),
    ).toBeNull()
    expect(
      buildSplitTextOp(block, node, 0, node.text.length, {
        metadata: node.metadata,
        discussions: [...node.discussions],
      }),
    ).toBeNull()
  })

  test('interior split of a link keeps kind, url, and prefix id', () => {
    const { block, node } = contextWithLink('Hello World')
    const middleMetadata = { isolated: true }
    const op = buildSplitTextOp(block, node, 3, 8, {
      metadata: middleMetadata,
      discussions: [DISCUSSION],
    })

    if (!op) {
      throw new Error('Expected a three-way split')
    }

    expect(op.__type).toBe('split_text')
    expect(op.after).not.toBeNull()
    if (!op.after) {
      throw new Error('Expected a suffix')
    }

    expect(isLinkNode(op.middle)).toBe(true)
    expect(isLinkNode(op.after)).toBe(true)
    if (!isLinkNode(op.middle) || !isLinkNode(op.after)) {
      throw new Error('Expected link pieces')
    }

    expect(op.middle.text).toBe('lo Wo')
    expect(op.after.text).toBe('rld')
    expect(op.middle.url).toEqual(node.url)
    expect(op.after.url).toEqual(node.url)
    expect(op.middle.marks).toEqual(node.marks)
    expect(op.after.marks).toEqual(node.marks)
    expect(op.middle.metadata).toEqual(middleMetadata)
    expect(op.after.metadata).toEqual(node.metadata)
    expect(op.middle.discussions).toEqual([DISCUSSION])
    expect(op.after.discussions).toEqual(node.discussions)
    expect(op.middle.id).not.toBe(node.id)
    expect(op.after.id).not.toBe(node.id)
    expect(op.after.id).not.toBe(op.middle.id)
  })

  test('from === 0 on a link keeps the original id on middle', () => {
    const { block, node } = contextWithLink('Hello')
    const op = buildSplitTextOp(block, node, 0, 3, {
      metadata: { isolated: true },
      discussions: [...node.discussions],
    })

    if (!op || !op.after) {
      throw new Error('Expected a prefix split with suffix')
    }

    expect(op.middle.id).toBe(node.id)
    expect(op.middle.text).toBe('Hel')
    expect(op.after.id).not.toBe(node.id)
    expect(isLinkNode(op.middle)).toBe(true)
    expect(isLinkNode(op.after)).toBe(true)
    if (!isLinkNode(op.middle) || !isLinkNode(op.after)) {
      throw new Error('Expected link pieces')
    }
    expect(op.middle.url).toEqual(node.url)
    expect(op.after.url).toEqual(node.url)
    expect(op.after.text).toBe('lo')
  })

  test('to at the node end leaves after null', () => {
    const { block, node } = contextWithLink('Hello')
    const op = buildSplitTextOp(block, node, 2, node.text.length, {
      metadata: node.metadata,
      discussions: [...node.discussions],
    })

    if (!op) {
      throw new Error('Expected a suffix split')
    }

    expect(op.after).toBeNull()
    expect(op.middle.id).not.toBe(node.id)
    expect(op.middle.text).toBe('llo')
    expect(isLinkNode(op.middle)).toBe(true)
  })

  test('validate, apply, and invert restore the original link', () => {
    const { block, context, node } = contextWithLink('Hello World')
    const op = buildSplitTextOp(block, node, 3, 8, {
      metadata: { isolated: true },
      discussions: [DISCUSSION],
    })

    if (!op) {
      throw new Error('Expected a three-way split')
    }

    validateOp(context, op)

    const applied = applyOp(context, op)
    const appliedBlock = getBlockWithInlineContent(applied.state, block.id)
    expect(appliedBlock.content).toHaveLength(3)
    const [prefix, middle, suffix] = appliedBlock.content
    if (
      !prefix ||
      !middle ||
      !suffix ||
      !isLinkNode(prefix) ||
      !isLinkNode(middle) ||
      !isLinkNode(suffix)
    ) {
      throw new Error('Expected three link nodes')
    }

    expect(prefix.id).toBe(node.id)
    expect(prefix.text).toBe('Hel')
    expect(middle.text).toBe('lo Wo')
    expect(suffix.text).toBe('rld')
    expect(prefix.url).toEqual(node.url)
    expect(middle.url).toEqual(node.url)
    expect(suffix.url).toEqual(node.url)
    expect(prefix.metadata).toEqual(node.metadata)
    expect(middle.metadata).toEqual({ isolated: true })
    expect(suffix.metadata).toEqual(node.metadata)
    expect(prefix.discussions).toEqual(node.discussions)
    expect(middle.discussions).toEqual([DISCUSSION])
    expect(suffix.discussions).toEqual(node.discussions)

    const inverse = invertOp(context, op)
    const restored = applyOp(applied, inverse)
    expect(getBlockWithInlineContent(restored.state, block.id)).toBe(block)
  })
})
