import { describe, expect, test } from 'vitest'

import {
  isBulletListItemBlock,
  isCheckboxListItemBlock,
  isDividerBlock,
  isHeadingBlock,
  isNumberedListItemBlock,
  isParagraphBlock,
  isQuoteBlock,
} from '../../src/internals/blocks'
import { MARKDOWN_HARD_LINE_BREAK } from '../../src/internals/constants'
import {
  createBlockFromMarkdownInput,
  createInlineContentFromMarkdownInput,
  parseMarkdownStringToBlocksInput,
} from '../../src/internals/document-markdown-input'
import {
  isLineBreakNode,
  isLinkNode,
  isMentionNode,
  isTextNode,
} from '../../src/internals/inline-nodes'
import { isMarkEnabled } from '../../src/internals/marks'
import type { OperationsBuilderInitialMetadata } from '../../src/internals/operations-builder'
import { makeInitialPosition, makePosition } from '../../src/internals/position'

const INITIAL_METADATA: OperationsBuilderInitialMetadata = {
  bulletedList: { origin: 'init-bulleted' },
  checkboxList: { origin: 'init-checkbox' },
  divider: { origin: 'init-divider' },
  heading: { origin: 'init-heading' },
  lineBreak: { origin: 'init-line-break' },
  link: { origin: 'init-link' },
  mentions: { origin: 'init-mention' },
  numberedList: { origin: 'init-numbered' },
  paragraph: { origin: 'init-paragraph' },
  quote: { origin: 'init-quote' },
  text: { origin: 'init-text' },
}

const OPTS = { initialMetadata: INITIAL_METADATA }

function parseBlocks(markdown: string) {
  return parseMarkdownStringToBlocksInput(markdown)
}

function parseInlines(markdown: string) {
  return createInlineContentFromMarkdownInput(markdown, OPTS)
}

function coveringMarkdown() {
  return [
    '# Title',
    '',
    'Hello **bold** *italic* `code` ~~strike~~ <u>under</u> <sub>2</sub> <sup>n</sup> [click](https://example.com "Example") a\\',
    'b',
    '',
    '> quoted',
    '',
    '- item',
    '',
    '1. one',
    '',
    'a. alpha',
    '',
    'i. roman',
    '',
    '- [ ] todo',
    '',
    '- [x] done',
    '',
    '---',
  ].join('\n')
}

describe('parseMarkdownStringToBlocksInput', () => {
  test('empty markdown yields no blocks', () => {
    expect(parseBlocks('')).toEqual([])
    expect(parseBlocks('\n\n')).toEqual([])
  })

  test('maps every block type in the current model', () => {
    const blocks = parseBlocks(coveringMarkdown())

    expect(blocks.map((block) => block.type)).toEqual([
      'heading',
      'paragraph',
      'quote',
      'bullet_list_item',
      'numbered_list_item',
      'numbered_list_item',
      'numbered_list_item',
      'checkbox_list_item',
      'checkbox_list_item',
      'divider',
    ])

    expect(blocks[0]).toEqual({
      content: 'Title',
      level: 1,
      type: 'heading',
    })
    expect(blocks[2]).toEqual({ content: 'quoted', type: 'quote' })
    expect(blocks[3]).toEqual({ content: 'item', type: 'bullet_list_item' })
    expect(blocks[4]).toEqual({
      content: 'one',
      markerNumbering: '1.',
      type: 'numbered_list_item',
      variant: 'default',
    })
    expect(blocks[5]).toEqual({
      content: 'alpha',
      markerNumbering: 'a.',
      type: 'numbered_list_item',
      variant: 'alpha',
    })
    expect(blocks[6]).toEqual({
      content: 'roman',
      markerNumbering: 'i.',
      type: 'numbered_list_item',
      variant: 'roman',
    })
    expect(blocks[7]).toEqual({
      checked: false,
      content: 'todo',
      type: 'checkbox_list_item',
    })
    expect(blocks[8]).toEqual({
      checked: true,
      content: 'done',
      type: 'checkbox_list_item',
    })
    expect(blocks[9]).toEqual({ type: 'divider' })
  })

  test('parses ATX heading levels 1 through 6', () => {
    const markdown = [1, 2, 3, 4, 5, 6]
      .map((level) => `${'#'.repeat(level)} H${level}`)
      .join('\n\n')
    const blocks = parseBlocks(markdown)

    expect(
      blocks.map((block) =>
        block.type === 'heading' ? block.level : undefined,
      ),
    ).toEqual([1, 2, 3, 4, 5, 6])
  })

  test('parses an empty heading with no trailing space', () => {
    expect(parseBlocks('##')).toEqual([
      { content: '', level: 2, type: 'heading' },
    ])
  })

  test('keeps tight lists as sibling items', () => {
    expect(parseBlocks('- a\n- b')).toEqual([
      { content: 'a', type: 'bullet_list_item' },
      { content: 'b', type: 'bullet_list_item' },
    ])
  })

  test('keeps quote continuations and indented list continuations', () => {
    expect(parseBlocks('> a\\\n> b')).toEqual([
      { content: 'a\\\nb', type: 'quote' },
    ])
    expect(parseBlocks('- a\\\n  b')).toEqual([
      { content: 'a\\\nb', type: 'bullet_list_item' },
    ])
  })

  test('normalizes CRLF and soft breaks', () => {
    expect(parseBlocks('# A\r\n\r\nB')).toEqual([
      { content: 'A', level: 1, type: 'heading' },
      { content: 'B', type: 'paragraph' },
    ])
  })

  test('does not treat #foo as a heading', () => {
    expect(parseBlocks('#foo')).toEqual([
      { content: '#foo', type: 'paragraph' },
    ])
  })
})

describe('createInlineContentFromMarkdownInput', () => {
  test('maps every inline type and mark in the current model', () => {
    const nodes = parseInlines(
      '**bold** *italic* __alsoBold__ _alsoItalic_ `code` ~~strike~~ <u>under</u> <sub>2</sub> <sup>n</sup> [click](https://example.com "Example") a\\\nb',
    )

    const texts = nodes.filter(isTextNode)
    const byText = Object.fromEntries(texts.map((node) => [node.text, node]))

    expect(byText.bold && isMarkEnabled(byText.bold.marks, 'bold')).toBe(true)
    expect(byText.italic && isMarkEnabled(byText.italic.marks, 'italic')).toBe(
      true,
    )
    expect(
      byText.alsoBold && isMarkEnabled(byText.alsoBold.marks, 'bold'),
    ).toBe(true)
    expect(
      byText.alsoItalic && isMarkEnabled(byText.alsoItalic.marks, 'italic'),
    ).toBe(true)
    expect(byText.code && isMarkEnabled(byText.code.marks, 'code')).toBe(true)
    expect(
      byText.strike && isMarkEnabled(byText.strike.marks, 'strikethrough'),
    ).toBe(true)
    expect(byText.under && isMarkEnabled(byText.under.marks, 'underline')).toBe(
      true,
    )
    expect(byText['2'] && isMarkEnabled(byText['2'].marks, 'subscript')).toBe(
      true,
    )
    expect(byText.n && isMarkEnabled(byText.n.marks, 'superscript')).toBe(true)

    const link = nodes.find(isLinkNode)
    expect(link?.text).toBe('click')
    expect(link?.url.href).toBe('https://example.com/')
    expect(link?.url.title).toBe('Example')

    expect(nodes.some(isLineBreakNode)).toBe(true)
    expect(nodes.some(isMentionNode)).toBe(false)
  })

  test('parses combined bold+italic from *** and ___', () => {
    const [asterisk, , underscore] = parseInlines('***both*** ___both___')

    expect(
      asterisk &&
        isTextNode(asterisk) &&
        isMarkEnabled(asterisk.marks, 'bold') &&
        isMarkEnabled(asterisk.marks, 'italic') &&
        asterisk.text === 'both',
    ).toBe(true)
    expect(
      underscore &&
        isTextNode(underscore) &&
        isMarkEnabled(underscore.marks, 'bold') &&
        isMarkEnabled(underscore.marks, 'italic'),
    ).toBe(true)
  })

  test('maps a CommonMark hard line break', () => {
    const nodes = parseInlines(`a${MARKDOWN_HARD_LINE_BREAK}b`)
    expect(nodes.map((node) => node.__type)).toEqual([
      'text',
      'line_break',
      'text',
    ])
    expect(nodes[0] && isTextNode(nodes[0]) && nodes[0].text).toBe('a')
    expect(nodes[1] && isLineBreakNode(nodes[1])).toBe(true)
    expect(nodes[2] && isTextNode(nodes[2]) && nodes[2].text).toBe('b')
  })

  test('lets code win over other marks', () => {
    const [node] = parseInlines('`x`')
    expect(node && isTextNode(node) && isMarkEnabled(node.marks, 'code')).toBe(
      true,
    )
    expect(node && isTextNode(node) && isMarkEnabled(node.marks, 'bold')).toBe(
      false,
    )
  })

  test('does not treat intra-word underscores as emphasis', () => {
    const [node] = parseInlines('foo_bar_')
    expect(node && isTextNode(node) && node.text).toBe('foo_bar_')
    expect(
      node && isTextNode(node) && isMarkEnabled(node.marks, 'italic'),
    ).toBe(false)
  })

  test('maps [**click**](url) marks onto the link', () => {
    const [link] = parseInlines('[**click**](https://example.com)')
    expect(link && isLinkNode(link) && link.text).toBe('click')
    expect(link && isLinkNode(link) && isMarkEnabled(link.marks, 'bold')).toBe(
      true,
    )
  })

  test('keeps escaped punctuation as text', () => {
    const [node] = parseInlines('\\*not bold\\*')
    expect(node && isTextNode(node) && node.text).toBe('*not bold*')
  })

  test('inserts an empty text node when content is empty', () => {
    const [node] = parseInlines('')
    expect(node && isTextNode(node) && node.text).toBe('')
    expect(node?.metadata).toEqual({ origin: 'init-text' })
  })

  test('sanitizes blocked link schemes to an empty href', () => {
    const [link] = parseInlines('[x](javascript:alert(1))')
    expect(link && isLinkNode(link) && link.url.href).toBe('')
  })
})

describe('createBlockFromMarkdownInput', () => {
  test('builds a live block of every type from covering markdown', () => {
    const inputs = parseBlocks(coveringMarkdown())
    let posKey = makeInitialPosition()
    const blocks = inputs.map((input) => {
      const block = createBlockFromMarkdownInput(input, posKey, OPTS)
      posKey = makePosition(posKey)
      return block
    })

    expect(blocks.map((block) => block.__type)).toEqual([
      'heading',
      'paragraph',
      'quote',
      'bullet_list_item',
      'numbered_list_item',
      'numbered_list_item',
      'numbered_list_item',
      'checkbox_list_item',
      'checkbox_list_item',
      'divider',
    ])

    const [
      heading,
      paragraph,
      quote,
      bullet,
      numbered,
      alpha,
      roman,
      unchecked,
      checked,
      divider,
    ] = blocks

    expect(heading && isHeadingBlock(heading) && heading.level).toBe(1)
    expect(heading && isHeadingBlock(heading) && heading.metadata).toEqual({
      origin: 'init-heading',
    })
    expect(
      heading &&
        isHeadingBlock(heading) &&
        heading.content[0] &&
        isTextNode(heading.content[0]) &&
        heading.content[0].text,
    ).toBe('Title')

    expect(paragraph && isParagraphBlock(paragraph)).toBe(true)
    expect(
      paragraph &&
        isParagraphBlock(paragraph) &&
        paragraph.content.some(
          (node) =>
            node && isTextNode(node) && isMarkEnabled(node.marks, 'bold'),
        ),
    ).toBe(true)
    expect(
      paragraph &&
        isParagraphBlock(paragraph) &&
        paragraph.content.some(isLinkNode),
    ).toBe(true)
    expect(
      paragraph &&
        isParagraphBlock(paragraph) &&
        paragraph.content.some(isLineBreakNode),
    ).toBe(true)
    expect(
      paragraph &&
        isParagraphBlock(paragraph) &&
        paragraph.content.some(isMentionNode),
    ).toBe(false)

    expect(quote && isQuoteBlock(quote) && quote.metadata).toEqual({
      origin: 'init-quote',
    })
    expect(bullet && isBulletListItemBlock(bullet)).toBe(true)
    expect(
      numbered &&
        isNumberedListItemBlock(numbered) &&
        numbered.variant === 'default',
    ).toBe(true)
    expect(
      alpha && isNumberedListItemBlock(alpha) && alpha.variant === 'alpha',
    ).toBe(true)
    expect(
      roman && isNumberedListItemBlock(roman) && roman.variant === 'roman',
    ).toBe(true)
    expect(
      unchecked &&
        isCheckboxListItemBlock(unchecked) &&
        unchecked.checked === false,
    ).toBe(true)
    expect(
      checked && isCheckboxListItemBlock(checked) && checked.checked === true,
    ).toBe(true)
    expect(divider && isDividerBlock(divider) && divider.metadata).toEqual({
      origin: 'init-divider',
    })
  })
})
