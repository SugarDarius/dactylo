import { describe, expect, test } from 'vitest'

import {
  cloneInlineNode,
  createLineBreakNode,
  createLinkNode,
  createMentionNode,
  createTextNode,
  generateMentionUID,
  generateNodeId,
  isInlineContentEmpty,
  isInlineContentTextEmpty,
  isInlineContentWithoutVisibleText,
  isMentionNode,
} from '../../src/internals/inline-nodes'
import type { MentionNode } from '../../src/internals/inline-nodes'

function mention(): MentionNode {
  return {
    __type: 'mention',
    createdAt: new Date(),
    entity: { data: { email: 'john.doe@example.com' }, id: 'user' },
    id: generateNodeId(),
    metadata: {},
    discussions: [],
    uid: generateMentionUID(),
    updatedAt: null,
  }
}

function emptyLink() {
  return createLinkNode({
    text: '',
    url: { href: 'https://example.com', title: '' },
  })
}

describe('isInlineContentEmpty', () => {
  test('is true for empty text and empty link nodes', () => {
    expect(isInlineContentEmpty([createTextNode({ text: '' })])).toBe(true)
    expect(isInlineContentEmpty([emptyLink()])).toBe(true)
  })

  test('is false once any characters are inserted, including spaces', () => {
    expect(isInlineContentEmpty([createTextNode({ text: ' ' })])).toBe(false)
    expect(isInlineContentEmpty([createTextNode({ text: '  ' })])).toBe(false)
    expect(isInlineContentEmpty([createTextNode({ text: 'a' })])).toBe(false)
  })

  test('is false for structural inlines', () => {
    expect(isInlineContentEmpty([createLineBreakNode()])).toBe(false)
    expect(isInlineContentEmpty([mention()])).toBe(false)
  })
})

describe('isInlineContentWithoutVisibleText', () => {
  test('treats whitespace-only editable text as empty', () => {
    expect(
      isInlineContentWithoutVisibleText([createTextNode({ text: '' })]),
    ).toBe(true)
    expect(
      isInlineContentWithoutVisibleText([createTextNode({ text: ' ' })]),
    ).toBe(true)
    expect(
      isInlineContentWithoutVisibleText([createTextNode({ text: '  ' })]),
    ).toBe(true)
    expect(isInlineContentWithoutVisibleText([emptyLink()])).toBe(true)
  })

  test('is false for visible text and structural inlines', () => {
    expect(
      isInlineContentWithoutVisibleText([createTextNode({ text: 'a' })]),
    ).toBe(false)
    expect(isInlineContentWithoutVisibleText([createLineBreakNode()])).toBe(
      false,
    )
    expect(isInlineContentWithoutVisibleText([mention()])).toBe(false)
  })
})

describe('isInlineContentTextEmpty', () => {
  test('is false for spaces and true when every node has text length 0', () => {
    expect(isInlineContentTextEmpty([createTextNode({ text: ' ' })])).toBe(
      false,
    )
    expect(isInlineContentTextEmpty([createTextNode({ text: '  ' })])).toBe(
      false,
    )
    expect(isInlineContentTextEmpty([createTextNode({ text: 'a' })])).toBe(
      false,
    )
    expect(isInlineContentTextEmpty([createTextNode({ text: '' })])).toBe(true)
    expect(isInlineContentTextEmpty([emptyLink()])).toBe(true)
    expect(isInlineContentTextEmpty([createLineBreakNode()])).toBe(true)
    expect(isInlineContentTextEmpty([mention()])).toBe(true)
  })
})

describe('cloneInlineNode', () => {
  test('mints a new mention uid on clone', () => {
    const source = createMentionNode({
      entity: { data: { email: 'jane@example.com' }, id: 'user_1' },
    })
    const clone = cloneInlineNode(source)

    expect(isMentionNode(clone)).toBe(true)
    if (!isMentionNode(clone)) {
      return
    }

    expect(clone.id).not.toBe(source.id)
    expect(clone.uid).not.toBe(source.uid)
    expect(clone.uid).toMatch(/^mn_[A-Za-z0-9_-]{21}$/u)
    expect(clone.entity).toEqual(source.entity)
  })
})
