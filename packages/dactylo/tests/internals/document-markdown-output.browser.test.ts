import { describe, expect, test, vi } from 'vitest'

import type { BlockId } from '../../src/internals/blocks'
import {
  createBulletListItemBlock,
  createCheckboxListItemBlock,
  createDividerBlock,
  createHeadingBlock,
  createNumberedListItemBlock,
  createParagraphBlock,
  createQuoteBlock,
} from '../../src/internals/blocks'
import { createDocumentState, putBlocks } from '../../src/internals/document'
import {
  createDocumentMarkdownExportCache,
  serializeBlock,
  serializeDocumentToMarkdown,
  serializeInlineNode,
} from '../../src/internals/document-markdown-output'
import {
  createLineBreakNode,
  createLinkNode,
  createMentionNode,
  createTextNode,
} from '../../src/internals/inline-nodes'
import { createBaseMarks } from '../../src/internals/marks'
import { after, makeInitialPosition } from '../../src/internals/position'

function cache() {
  return createDocumentMarkdownExportCache()
}

function marks(overrides: Partial<ReturnType<typeof createBaseMarks>> = {}) {
  return {
    ...createBaseMarks(),
    ...overrides,
  }
}

function textNode(
  text = 'Hello',
  markOverrides: Partial<ReturnType<typeof createBaseMarks>> = {},
) {
  return createTextNode({
    marks: marks(markOverrides),
    text,
  })
}

describe('serializeInlineNode', () => {
  test('maps plain text and escapes inline punctuation', () => {
    expect(serializeInlineNode(textNode('Hello *world*'), cache())).toBe(
      'Hello \\*world\\*',
    )
  })

  test('wraps bold, italic, both, strikethrough, and code', () => {
    const exportCache = cache()

    expect(
      serializeInlineNode(textNode('a', { bold: true }), exportCache),
    ).toBe('**a**')
    expect(
      serializeInlineNode(textNode('a', { italic: true }), exportCache),
    ).toBe('*a*')
    expect(
      serializeInlineNode(
        textNode('a', { bold: true, italic: true }),
        exportCache,
      ),
    ).toBe('***a***')
    expect(
      serializeInlineNode(textNode('a', { strikethrough: true }), exportCache),
    ).toBe('~~a~~')
    expect(
      serializeInlineNode(textNode('a', { code: true }), exportCache),
    ).toBe('`a`')
  })

  test('code mark wins over emphasis', () => {
    expect(
      serializeInlineNode(
        textNode('a', { bold: true, code: true, italic: true }),
        cache(),
      ),
    ).toBe('`a`')
  })

  test('wraps code that contains backticks with a longer fence', () => {
    expect(
      serializeInlineNode(textNode('foo`bar', { code: true }), cache()),
    ).toBe('``foo`bar``')
  })

  test('emits HTML for underline, subscript, and superscript', () => {
    const exportCache = cache()

    expect(
      serializeInlineNode(textNode('a', { underline: true }), exportCache),
    ).toBe('<u>a</u>')
    expect(
      serializeInlineNode(textNode('2', { subscript: true }), exportCache),
    ).toBe('<sub>2</sub>')
    expect(
      serializeInlineNode(textNode('n', { superscript: true }), exportCache),
    ).toBe('<sup>n</sup>')
  })

  test('omits empty text runways including marked ones', () => {
    expect(serializeInlineNode(textNode('', { bold: true }), cache())).toBe('')
  })

  test('maps a link and a titled link', () => {
    const exportCache = cache()
    const link = createLinkNode({
      text: 'click',
      url: { href: 'https://example.com', title: '' },
    })
    const titled = createLinkNode({
      marks: marks({ italic: true }),
      text: 'click',
      url: { href: 'https://example.com', title: 'Example' },
    })

    expect(serializeInlineNode(link, exportCache)).toBe(
      `[click](${link.url.href})`,
    )
    expect(serializeInlineNode(titled, exportCache)).toBe(
      `[*click*](${titled.url.href} "Example")`,
    )
  })

  test('maps a line break to a CommonMark hard break', () => {
    expect(serializeInlineNode(createLineBreakNode(), cache())).toBe('\\\n')
  })

  test('unresolved mentions fall back to mentionCharacter plus entity id', () => {
    const mention = createMentionNode({
      entity: { data: { name: 'Jane' }, id: 'user-jane' },
    })

    expect(
      serializeInlineNode(mention, cache(), { mentionCharacter: '@' }),
    ).toBe('@user-jane')
    expect(
      serializeInlineNode(mention, cache(), { mentionCharacter: '#' }),
    ).toBe('\\#user-jane')
    expect(
      serializeInlineNode(mention, cache(), {
        mentionCharacter: '@',
        mentionsText: { 'user-jane': 'Jane' },
        reuseStructuralCache: false,
      }),
    ).toBe('Jane')
    expect(
      serializeInlineNode(mention, cache(), {
        mentionCharacter: '@',
        mentionsText: { 'user-jane': '**Jane**' },
        reuseStructuralCache: false,
      }),
    ).toBe('\\*\\*Jane\\*\\*')
  })

  test('reuses cached markdown for the same node identity', () => {
    const node = textNode('Hello')
    const exportCache = cache()
    const first = serializeInlineNode(node, exportCache)
    const second = serializeInlineNode(node, exportCache)

    expect(exportCache.nodes.get(node)).toBe(first)
    expect(second).toBe(exportCache.nodes.get(node))
  })
})

describe('serializeBlock', () => {
  const posKey = makeInitialPosition()

  test('maps heading, paragraph, quote, lists, checkbox, and divider', () => {
    const exportCache = cache()

    expect(
      serializeBlock(
        createHeadingBlock({
          content: [textNode('Title')],
          level: 2,
          posKey,
        }),
        exportCache,
      ),
    ).toBe('## Title')
    expect(
      serializeBlock(
        createParagraphBlock({ content: [textNode('Hello')], posKey }),
        exportCache,
      ),
    ).toBe('Hello')
    expect(
      serializeBlock(
        createQuoteBlock({ content: [textNode('Q')], posKey }),
        exportCache,
      ),
    ).toBe('> Q')
    expect(
      serializeBlock(
        createBulletListItemBlock({
          content: [textNode('Item')],
          posKey,
        }),
        exportCache,
      ),
    ).toBe('- Item')
    expect(
      serializeBlock(
        createNumberedListItemBlock({
          content: [textNode('Item')],
          markerNumbering: 'a.',
          posKey,
          variant: 'alpha',
        }),
        exportCache,
      ),
    ).toBe('a. Item')
    expect(
      serializeBlock(
        createCheckboxListItemBlock({
          checked: false,
          content: [textNode('Task')],
          posKey,
        }),
        exportCache,
      ),
    ).toBe('- [ ] Task')
    expect(
      serializeBlock(
        createCheckboxListItemBlock({
          checked: true,
          content: [textNode('Task')],
          posKey,
        }),
        exportCache,
      ),
    ).toBe('- [x] Task')
    expect(serializeBlock(createDividerBlock({ posKey }), exportCache)).toBe(
      '---',
    )
  })

  test('emits a marker-only heading when inline content is empty', () => {
    expect(
      serializeBlock(
        createHeadingBlock({ content: [textNode('')], level: 1, posKey }),
        cache(),
      ),
    ).toBe('#')
  })

  test('prefixes quote continuations and indents list continuations', () => {
    const exportCache = cache()
    const content = [textNode('a'), createLineBreakNode(), textNode('b')]

    expect(
      serializeBlock(createQuoteBlock({ content, posKey }), exportCache),
    ).toBe('> a\\\n> b')
    expect(
      serializeBlock(
        createBulletListItemBlock({ content, posKey }),
        exportCache,
      ),
    ).toBe('- a\\\n  b')
  })

  test('escapes a paragraph that would parse as a list', () => {
    expect(
      serializeBlock(
        createParagraphBlock({
          content: [textNode('- not a list')],
          posKey,
        }),
        cache(),
      ),
    ).toBe('\\- not a list')
  })

  test('reuses cached markdown for the same block identity', () => {
    const block = createParagraphBlock({
      content: [textNode()],
      posKey,
    })
    const exportCache = cache()
    const first = serializeBlock(block, exportCache)
    const second = serializeBlock(block, exportCache)

    expect(exportCache.blocks.get(block)).toBe(first)
    expect(second).toBe(exportCache.blocks.get(block))
  })
})

describe('serializeDocumentToMarkdown', () => {
  test('empty paragraph document serializes to an empty string', () => {
    const state = putBlocks(createDocumentState(), [
      createParagraphBlock({
        content: [textNode('')],
        posKey: makeInitialPosition(),
      }),
    ])

    expect(
      serializeDocumentToMarkdown(state, cache(), { mentionCharacter: '@' }),
    ).toBe('')
  })

  test('joins tight lists with one newline and other blocks with a blank line', () => {
    const firstPos = makeInitialPosition()
    const state = putBlocks(createDocumentState(), [
      createParagraphBlock({
        content: [textNode('Hello')],
        posKey: firstPos,
      }),
      createBulletListItemBlock({
        content: [textNode('a')],
        posKey: after(firstPos),
      }),
      createBulletListItemBlock({
        content: [textNode('b')],
        posKey: after(after(firstPos)),
      }),
      createParagraphBlock({
        content: [textNode('World')],
        posKey: after(after(after(firstPos))),
      }),
    ])

    expect(
      serializeDocumentToMarkdown(state, cache(), { mentionCharacter: '@' }),
    ).toBe('Hello\n\n- a\n- b\n\nWorld')
  })

  test('walks blockOrderById and skips missing ids', () => {
    const firstPos = makeInitialPosition()
    const first = createParagraphBlock({
      content: [textNode('A')],
      posKey: firstPos,
    })
    const second = createParagraphBlock({
      content: [textNode('B')],
      posKey: after(firstPos),
    })
    const state = putBlocks(createDocumentState(), [first, second])
    const markdown = serializeDocumentToMarkdown(
      {
        ...state,
        blockOrderById: [...state.blockOrderById, 'bl_missing' as BlockId],
      },
      cache(),
      { mentionCharacter: '@' },
    )

    expect(markdown).toBe('A\n\nB')
  })

  test('caches nameless markdown on the export cache for the same DocumentState', () => {
    const state = putBlocks(createDocumentState(), [
      createParagraphBlock({
        content: [textNode()],
        posKey: makeInitialPosition(),
      }),
    ])
    const exportCache = cache()
    const first = serializeDocumentToMarkdown(state, exportCache, {
      mentionCharacter: '@',
    })
    const second = serializeDocumentToMarkdown(state, exportCache, {
      mentionCharacter: '@',
    })

    expect(first).toBe('Hello')
    expect(exportCache.state).toBe(state)
    expect(exportCache.markdown).toBe(first)
    expect(second).toBe(exportCache.markdown)
  })

  test('re-serializes after a sibling mutation and keeps the new document string', () => {
    const firstPos = makeInitialPosition()
    const first = createParagraphBlock({
      content: [textNode('A')],
      posKey: firstPos,
    })
    const second = createParagraphBlock({
      content: [textNode('B')],
      posKey: after(firstPos),
    })
    const exportCache = cache()
    const beforeState = putBlocks(createDocumentState(), [first, second])
    expect(
      serializeDocumentToMarkdown(beforeState, exportCache, {
        mentionCharacter: '@',
      }),
    ).toBe('A\n\nB')

    const mutatedFirst = {
      ...first,
      content: [textNode('A!')],
    }
    const afterState = putBlocks(createDocumentState(), [mutatedFirst, second])
    const afterMarkdown = serializeDocumentToMarkdown(afterState, exportCache, {
      mentionCharacter: '@',
    })

    expect(afterMarkdown).toBe('A!\n\nB')
    expect(exportCache.state).toBe(afterState)
    expect(exportCache.markdown).toBe(afterMarkdown)
  })

  test('unresolved mentions fall back to mentionCharacter plus entity id', () => {
    const mention = createMentionNode({
      entity: { data: { name: 'Jane' }, id: 'user-jane' },
    })
    const state = putBlocks(createDocumentState(), [
      createParagraphBlock({
        content: [textNode('Hello '), mention, textNode('!')],
        posKey: makeInitialPosition(),
      }),
    ])

    expect(
      serializeDocumentToMarkdown(state, cache(), { mentionCharacter: '@' }),
    ).toBe('Hello @user-jane!')
    expect(
      serializeDocumentToMarkdown(state, cache(), { mentionCharacter: '#' }),
    ).toBe('Hello \\#user-jane!')
    expect(
      serializeDocumentToMarkdown(state, cache(), {
        mentionCharacter: '@',
        resolveMentionsText: () => ({ 'user-jane': 'Jane' }),
      }),
    ).toBe('Hello Jane!')
  })

  test('resolveMentionsText is called once with distinct entity ids', () => {
    const jane = createMentionNode({
      entity: { data: { name: 'Jane' }, id: 'user-jane' },
    })
    const janeAgain = createMentionNode({
      entity: { data: { name: 'Jane' }, id: 'user-jane' },
    })
    const bob = createMentionNode({
      entity: { data: { name: 'Bob' }, id: 'user-bob' },
    })
    const state = putBlocks(createDocumentState(), [
      createParagraphBlock({
        content: [jane, janeAgain, bob],
        posKey: makeInitialPosition(),
      }),
    ])
    const resolveMentionsText = vi.fn((entityIds: readonly string[]) =>
      Object.fromEntries(entityIds.map((id) => [id, id.toUpperCase()])),
    )

    const markdown = serializeDocumentToMarkdown(state, cache(), {
      mentionCharacter: '@',
      resolveMentionsText,
    })

    expect(resolveMentionsText).toHaveBeenCalledTimes(1)
    expect(resolveMentionsText).toHaveBeenCalledWith(['user-jane', 'user-bob'])
    expect(markdown).toBe('USER-JANEUSER-JANEUSER-BOB')
  })

  test('does not call resolveMentionsText when the document has no mentions', () => {
    const state = putBlocks(createDocumentState(), [
      createParagraphBlock({
        content: [textNode('Hello')],
        posKey: makeInitialPosition(),
      }),
    ])
    const resolveMentionsText = vi.fn(() => ({}))

    expect(
      serializeDocumentToMarkdown(state, cache(), {
        mentionCharacter: '@',
        resolveMentionsText,
      }),
    ).toBe('Hello')
    expect(resolveMentionsText).not.toHaveBeenCalled()
  })

  test('named export does not poison the unresolved-mention document cache', () => {
    const mention = createMentionNode({
      entity: { data: { name: 'Jane' }, id: 'user-jane' },
    })
    const state = putBlocks(createDocumentState(), [
      createParagraphBlock({
        content: [textNode('Hello '), mention],
        posKey: makeInitialPosition(),
      }),
    ])
    const exportCache = cache()
    const unresolved = serializeDocumentToMarkdown(state, exportCache, {
      mentionCharacter: '@',
    })
    const named = serializeDocumentToMarkdown(state, exportCache, {
      mentionCharacter: '@',
      resolveMentionsText: () => ({ 'user-jane': 'Jane' }),
    })
    const unresolvedAgain = serializeDocumentToMarkdown(state, exportCache, {
      mentionCharacter: '@',
    })
    const renamed = serializeDocumentToMarkdown(state, exportCache, {
      mentionCharacter: '@',
      resolveMentionsText: () => ({ 'user-jane': 'Janet' }),
    })

    expect(unresolved).toBe('Hello @user-jane')
    expect(named).toBe('Hello Jane')
    expect(unresolvedAgain).toBe(unresolved)
    expect(exportCache.state).toBe(state)
    expect(exportCache.markdown).toBe(unresolved)
    expect(renamed).toBe('Hello Janet')
    expect(exportCache.markdown).toBe(unresolved)
  })
})
